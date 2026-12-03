import { expect, it } from "vitest";
import type { AgentLedgerState } from "../../drizzle/schema";
import { AGENT_UNIVERSE, agentSessionDeadline } from "../../shared/lensAgent";
import type { PaperAnalystReceipt } from "../../shared/lensAnalyst";
import type { Quote } from "../../shared/lensMarket";
import { STRATEGY_RULESET_VERSION_V2 } from "../../shared/lensStrategy";
import { cashChargeEstimate } from "./cashCosts";
import {
  createAgentState,
  scanAgent,
  settleAgentAnalystAudit,
  type AgentObservation,
} from "./agentEngine";
import {
  DATED_PAPER_DELIVERY,
  evaluatePaperOrder,
  evaluatePaperOverview,
  modelUnitPricePaise,
} from "./paper";

// All prices/clocks below are fixture-only and are never served by the app.
const close = Date.parse("2026-12-02T06:45:00Z");
const now = close + 2_000;
const makeQuote = (at: number, bid = 100): Quote => ({
  symbol: "RELIANCE",
  state: "live",
  price: bid,
  previousClose: null,
  exchangeAt: at - 100,
  providerAt: at - 60,
  receivedAt: at - 30,
  volume: 100,
  depth: [{ bid, ask: bid + 0.1, bidQty: 1000, askQty: 1000 }],
  spreadBps: 10,
});
function inputs(
  at: number,
  state: AgentObservation["signal"]["status"] = "enter",
  q = makeQuote(at),
  barAt = Math.floor(at / 60_000) * 60_000
) {
  return new Map<string, AgentObservation>([
    [
      "RELIANCE",
      {
        quote: q,
        signal: {
          strategy: "breakout",
          status: state,
          rule: "Fixture",
          reason: "Fixture",
          asOf: barAt,
        },
        confirmedAt: barAt + 50,
        meanRangeBps: 40,
        regime: "trend",
        fiveMinuteContext: "bullish",
      },
    ],
  ]);
}
function ledger(
  at = now
): AgentLedgerState & { run: NonNullable<AgentLedgerState["run"]> } {
  return {
    ...createAgentState(at),
    run: {
      id: "paper-fixture",
      runtimeId: "fixture",
      strategy: "breakout" as const,
      inputMode: "market-only" as const,
      ruleset: STRATEGY_RULESET_VERSION_V2,
      startedAt: close - 60_000,
      heartbeatAt: at - 1_000,
      expiresAt: agentSessionDeadline(at, STRATEGY_RULESET_VERSION_V2),
    },
  };
}

function review(
  status: PaperAnalystReceipt["status"],
  completedAt = close
): PaperAnalystReceipt {
  return {
    status,
    completedAt,
    proposal:
      status === "agrees" || status === "disagrees"
        ? {
            stance: "long",
            preferredRule: "breakout",
            abstain: false,
            reason: "The selected rule supports a long review.",
            citations: ["ruleStatus"],
          }
        : null,
  };
}

function observed(
  at: number,
  analyst: PaperAnalystReceipt,
  rule: AgentObservation["signal"]["status"] = "enter",
  quote = makeQuote(at)
) {
  const map = inputs(at, rule, quote);
  map.get("RELIANCE")!.analyst = analyst;
  return map;
}

it.each([
  "disagrees",
  "abstained",
  "invalid",
  "timeout",
  "error",
  "not-reviewed",
] as const)(
  "does not let a configured %s review commit an otherwise permitted virtual buy",
  status => {
    const initial = ledger();
    const result = scanAgent(initial, observed(now, review(status)), now);
    const row = result.journal.find(r => r.symbol === "RELIANCE")!;
    expect(row).toMatchObject({
      ruleStatus: "enter",
      action: "abstain",
      stage: "analyst",
      analyst: { status, completedAt: close },
      fillPrice: null,
      quantity: null,
    });
    expect(row.execution).toBeUndefined();
    expect(result.book.cashPaise).toBe(initial.book.cashPaise);
    expect(result.book.positions).toEqual({});
    expect(result.lastBarAt.RELIANCE).toBe(close);
    const later = now + 2_000;
    expect(
      scanAgent(result, observed(later, review("agrees")), later).counts.buys
    ).toBe(0);
  }
);

it("records an attempted long on wait without creating an entry, and still surfaces a deterministic risk veto when the model agrees", () => {
  const blockedByRule = scanAgent(
    ledger(),
    observed(now, review("disagrees"), "wait"),
    now
  );
  expect(
    blockedByRule.journal.find(r => r.symbol === "RELIANCE")
  ).toMatchObject({
    ruleStatus: "wait",
    action: "hold",
    analyst: { status: "disagrees", proposal: { stance: "long" } },
    fillPrice: null,
  });
  const initial = ledger();
  initial.book.dayLocked = true;
  const blockedByRisk = scanAgent(
    initial,
    observed(now, review("agrees")),
    now
  );
  expect(
    blockedByRisk.journal.find(r => r.symbol === "RELIANCE")
  ).toMatchObject({
    ruleStatus: "enter",
    action: "blocked",
    stage: "risk",
    analyst: { status: "agrees" },
    fillPrice: null,
  });
});

it("leaves a pending review unconsumed, rechecks on the next same-minute scan, and does not use a stale or mismatched agreement", () => {
  const pending = scanAgent(ledger(), observed(now, review("pending")), now);
  expect(pending.lastBarAt.RELIANCE).toBeUndefined();
  expect(pending.counts.buys).toBe(0);
  const at = now + 4_000;
  const allowed = scanAgent(pending, observed(at, review("agrees")), at);
  expect(allowed.journal.find(r => r.symbol === "RELIANCE")).toMatchObject({
    action: "buy",
    ruleStatus: "enter",
    analyst: { status: "agrees" },
  });
  expect(
    scanAgent(pending, observed(at, review("agrees", close - 60_000)), at)
      .counts.buys
  ).toBe(0);
  const stale = observed(at, review("agrees"), "enter", makeQuote(at - 20_000));
  expect(scanAgent(pending, stale, at).counts.buys).toBe(0);
  const wrongRule = review("agrees");
  wrongRule.proposal!.preferredRule = "reversion";
  expect(scanAgent(pending, observed(at, wrongRule), at).counts.buys).toBe(0);
});

it("can audit a late proposal without retroactively changing the saved paper action", () => {
  const pending = scanAgent(ledger(), observed(now, review("pending")), now);
  const receipted = settleAgentAnalystAudit(
    pending,
    pending.run!.id,
    new Map([["RELIANCE", review("agrees")]])
  );
  const stale = scanAgent(receipted, new Map(), now + 4_000);
  expect(stale.journal.find(r => r.symbol === "RELIANCE")).toMatchObject({
    action: "abstain",
    fillPrice: null,
    analyst: { status: "agrees" },
    at: now,
  });
  expect(stale.book.positions).toEqual({});
  expect(stale.lastBarAt.RELIANCE).toBeUndefined();
});

it("records exactly one row for each of the eight equities per observed minute and preserves a dated fill over a later wait", () => {
  const first = scanAgent(ledger(), new Map(), now);
  expect(first.journal).toHaveLength(8);
  expect(first.journal.map(row => row.symbol).sort()).toEqual(
    AGENT_UNIVERSE.map(i => i.symbol).sort()
  );
  expect(
    first.journal.every(
      row => row.action === "abstain" && row.reason.length > 0
    )
  ).toBe(true);
  const at = now + 1000;
  const filled = scanAgent(first, inputs(at), at);
  const row = filled.journal.find(r => r.symbol === "RELIANCE")!;
  expect(row).toMatchObject({
    action: "buy",
    ruleset: STRATEGY_RULESET_VERSION_V2,
    execution: { ruleset: STRATEGY_RULESET_VERSION_V2 },
    minuteAt: close,
  });
  const amount = modelUnitPricePaise("buy", 100.1) * row.quantity!;
  expect(row.fee).toBe(
    cashChargeEstimate(amount, "buy", "delivery", at)!.totalPaise / 100
  );
  expect(amount).toBeLessThan(500_000);
  expect(Number.isSafeInteger(row.quantity)).toBe(true);
  expect(
    scanAgent(filled, new Map(), at + 4000).journal.find(
      r => r.symbol === "RELIANCE"
    )
  ).toEqual(row);
});

it("abstains on stale quotes, unknown regime, missing book, a pre-Start bucket or a replayed minute", () => {
  const thin = makeQuote(now);
  thin.depth = [];
  const startInsideBucket = ledger();
  startInsideBucket.run.startedAt += 1;
  for (const next of [
    scanAgent(ledger(), inputs(now, "enter", makeQuote(now - 20_000)), now),
    scanAgent(ledger(), inputs(now, "wait"), now),
    scanAgent(ledger(), inputs(now, "enter", thin), now),
    scanAgent(startInsideBucket, inputs(now), now),
    scanAgent(
      ledger(),
      inputs(now, "enter", makeQuote(now), close - 60_000),
      now
    ),
  ]) {
    expect(next.counts.buys).toBe(0);
    expect(next.journal).toHaveLength(8);
    expect(
      next.journal.find(r => r.symbol === "RELIANCE")?.fillPrice
    ).toBeNull();
  }
});

it("model-free risk exits remain independent of regime or the unavailable filing guard", () => {
  const initial = ledger();
  const bought = scanAgent(initial, inputs(now), now);
  const at = now + 60_000;
  const held = {
    ...bought,
    run: {
      ...bought.run!,
      inputMode: "guarded" as const,
      heartbeatAt: at - 4_000,
    },
  };
  const q = makeQuote(at, 94);
  const observations = inputs(at, "wait", q);
  observations.get("RELIANCE")!.regime = "unknown";
  observations.get("RELIANCE")!.analyst = review("pending", close + 60_000);
  const sold = scanAgent(held, observations, at);
  expect(sold.journal.find(r => r.symbol === "RELIANCE")).toMatchObject({
    action: "sell",
    regime: "unknown",
    stage: "simulation",
  });
  expect(sold.book.positions.RELIANCE).toBeUndefined();
  expect(sold.book.deliveryDpCharged).toEqual(["RELIANCE"]);
});

it("executes a deterministic virtual exit even if the model proposes long", () => {
  const bought = scanAgent(ledger(), inputs(now), now);
  const at = now + 60_000;
  const held = { ...bought, run: { ...bought.run!, heartbeatAt: at - 1_000 } };
  const sold = scanAgent(
    held,
    observed(at, review("disagrees", close + 60_000), "exit"),
    at
  );
  expect(sold.journal.find(r => r.symbol === "RELIANCE")).toMatchObject({
    ruleStatus: "exit",
    action: "sell",
    analyst: { status: "disagrees", proposal: { stance: "long" } },
  });
  expect(sold.book.positions.RELIANCE).toBeUndefined();
});

it("nets estimated sell charges on open P&L and charges delivery DP only once per symbol and IST day", () => {
  const ts = now;
  const quote = makeQuote(ts);
  const market = () => quote;
  const one = (
    original: ReturnType<typeof ledger>["book"],
    side: "buy" | "sell",
    at = ts,
    q = market
  ) =>
    evaluatePaperOrder(
      original,
      { symbol: "RELIANCE", side, quantity: 2, requestId: "fixture" },
      q,
      at,
      undefined,
      undefined,
      DATED_PAPER_DELIVERY
    );
  const start = ledger().book;
  const a = {
    symbol: "RELIANCE",
    side: "buy" as const,
    quantity: 4,
    requestId: "fixture",
  };
  const bought = evaluatePaperOrder(
    start,
    a,
    market,
    ts,
    undefined,
    undefined,
    DATED_PAPER_DELIVERY
  );
  expect(bought.event.outcome).toBe("filled");
  const current = evaluatePaperOverview(
    bought.state,
    market,
    ts,
    [],
    DATED_PAPER_DELIVERY
  ).overview;
  const legacy = evaluatePaperOverview(bought.state, market, ts).overview;
  expect(current.unrealized!).toBeLessThan(legacy.unrealized!);
  const sold1 = one(bought.state, "sell");
  const sold2 = one(sold1.state, "sell");
  expect(sold1.event.outcome).toBe("filled");
  expect(sold2.event.outcome).toBe("filled");
  const n = (modelUnitPricePaise("sell", 100) * a.quantity) / 2;
  expect(sold1.event.fee).toBe(
    cashChargeEstimate(n, "sell", "delivery", ts, true)!.totalPaise / 100
  );
  expect(sold2.event.fee).toBe(
    cashChargeEstimate(n, "sell", "delivery", ts, false)!.totalPaise / 100
  );
  const next = ts + 86_400_000;
  const nextDay = one(sold1.state, "sell", next, () => makeQuote(next));
  expect(nextDay.event.fee).toBe(sold1.event.fee);
});

it("saves finite fee-adjusted equity only on successful real-paper fills with count-based sequence", () => {
  const initial = ledger(),
    map = inputs(now);
  map.get("RELIANCE")!.ruleStates = {
    trend: "wait",
    breakout: "enter",
    reversion: "blocked",
  };
  // Existing historical counters must not be reconstructed as curve samples.
  initial.counts.buys = 3;
  initial.counts.sells = 2;
  const bought = scanAgent(initial, map, now);
  const row = bought.journal.find(r => r.symbol === "RELIANCE")!;
  const valuation = evaluatePaperOverview(
    bought.book,
    symbol => map.get(symbol)?.quote,
    now,
    [],
    DATED_PAPER_DELIVERY
  ).overview;
  expect(row.ruleStates).toEqual(map.get("RELIANCE")!.ruleStates);
  expect(row.equityAfterFill).toEqual({
    sequence: 6,
    equity: valuation.equity,
  });
  expect(row.equityAfterFill!.equity).toBeLessThan(
    initial.book.cashPaise / 100
  );
  const later = now + 60_000;
  const next = {
    ...bought,
    run: { ...bought.run!, heartbeatAt: later - 1_000 },
  };
  const sellMap = inputs(later, "exit");
  const sold = scanAgent(next, sellMap, later);
  expect(
    sold.journal.find(r => r.symbol === "RELIANCE")?.equityAfterFill
  ).toEqual({
    sequence: 7,
    equity: evaluatePaperOverview(
      sold.book,
      symbol => sellMap.get(symbol)?.quote,
      later,
      [],
      DATED_PAPER_DELIVERY
    ).overview.equity,
  });
  for (const result of [
    scanAgent(ledger(), inputs(now, "wait"), now),
    scanAgent(ledger(), new Map(), now),
  ])
    expect(result.journal.every(r => r.equityAfterFill === undefined)).toBe(
      true
    );
  const blocked = ledger();
  blocked.book.dayLocked = true;
  expect(
    scanAgent(blocked, map, now).journal.every(
      r => r.equityAfterFill === undefined
    )
  ).toBe(true);
  const shadow = scanAgent(ledger(), map, now, undefined, {
    turnoverPaise: 0,
    dpCharged: [],
    working: false,
    reducingRisk: false,
  });
  expect(
    shadow.decisions.every(
      r => r.ruleStates === undefined && r.equityAfterFill === undefined
    )
  ).toBe(true);
  const legacy = ledger();
  delete legacy.run.ruleset;
  expect(
    scanAgent(legacy, map, now).decisions.every(
      r => r.ruleStates === undefined && r.equityAfterFill === undefined
    )
  ).toBe(true);
});

it("does not save or reconstruct fill equity when any current holding lacks a qualified mark", () => {
  const bought = scanAgent(ledger(), inputs(now), now);
  const at = now + 60_000;
  const held = { ...bought, run: { ...bought.run!, heartbeatAt: at - 1_000 } };
  held.book.positions.TCS = { ...held.book.positions.RELIANCE };
  const result = scanAgent(held, inputs(at, "exit"), at);
  const sold = result.journal.find(r => r.symbol === "RELIANCE")!;
  expect(sold.action).toBe("sell");
  expect(sold.equityAfterFill).toBeUndefined();
  expect(result.book.positions.TCS).toBeDefined();
});
