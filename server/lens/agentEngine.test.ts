import { describe, expect, it } from "vitest";
import {
  AGENT_LIMITS,
  agentSessionDeadline,
  isAgentSessionCurrent,
} from "../../shared/lensAgent";
import {
  DISCLOSURE_GUARD_VERSION,
  DISCLOSURE_LIMITS,
  type AgentInputMode,
  type DisclosureSnapshot,
  type IssuerDisclosure,
} from "../../shared/lensDisclosures";
import type { Quote } from "../../shared/lensMarket";
import type { Signal } from "../../shared/lensStrategy";
import {
  createAgentState,
  meanRangeBps,
  scanAgent,
  type AgentObservation,
} from "./agentEngine";
import { summarizeExecution } from "./executionAudit";

const at = Date.parse("2026-11-30T04:31:04.000Z"); // Monday 10:01:04 IST
const bar = at - 4_000;
const symbol = "RELIANCE";
const stamp = (now: number) => Math.floor(now / 60_000) * 60_000;
function state(now = at, inputMode: AgentInputMode = "market-only") {
  const day = createAgentState(now);
  day.revision = 1;
  day.run = {
    id: "paper-only-fixture",
    strategy: "trend",
    inputMode,
    startedAt: now - 62_000,
    expiresAt: now + 15 * 60_000,
    heartbeatAt: now,
    runtimeId: "test",
  };
  return day;
}
function observation(
  symbol = "RELIANCE",
  now = at,
  status: Signal["status"] = "enter",
  args: Partial<Quote> = {},
  range: number | null = 50
): AgentObservation {
  return {
    quote: {
      symbol,
      state: "live",
      price: 100,
      previousClose: 99,
      exchangeAt: now - 50,
      providerAt: now - 40,
      receivedAt: now - 20,
      volume: 250_000,
      depth: [{ bid: 100, ask: 100.1, bidQty: 1_000, askQty: 1_000 }],
      spreadBps: 10,
      ...args,
    },
    signal: {
      strategy: "trend",
      status,
      rule: "Fixture rule",
      reason: "Completed-bar test input.",
      asOf: stamp(now),
    },
    meanRangeBps: range,
    confirmedAt: stamp(now),
  };
}
function snapshot(...values: AgentObservation[]) {
  return new Map(values.map(value => [value.quote!.symbol, value]));
}

function filing(
  publishedAt = at - 60_000,
  args: Partial<IssuerDisclosure> = {}
): IssuerDisclosure {
  return {
    id: "filing-fixture",
    revisionId: "revision-fixture",
    originalUrl: "https://nsearchives.nseindia.com/corporate/test-only.pdf",
    symbol,
    publishedAt,
    publishedDateRaw: new Date(publishedAt).toISOString(),
    firstSeenAt: at - 250,
    revisionFirstSeenAt: at - 250,
    ...args,
  };
}

function disclosures(
  fetchedAt = at - 250,
  items: IssuerDisclosure[] = []
): DisclosureSnapshot {
  return {
    status: "available",
    detail: "Test provider response",
    attemptedAt: fetchedAt - 500,
    fetchedAt,
    nextReadAt: fetchedAt + DISCLOSURE_LIMITS.readMs,
    validUntil: fetchedAt + DISCLOSURE_LIMITS.validMs,
    items,
  };
}

describe("filing guard is a point-in-time veto, never a strategy", () => {
  const guarded = () => state(at, "guarded");

  it("requires the frozen input policy and never infers market-only from a missing disclosure source", () => {
    const legacy = state();
    delete legacy.run!.inputMode;
    const guard = scanAgent(guarded(), snapshot(observation()), at);
    const explicit = scanAgent(state(), snapshot(observation()), at);
    expect(
      scanAgent(legacy, snapshot(observation()), at).journal[0]
    ).toMatchObject({ stage: "filings", action: "blocked" });
    expect(guard.journal[0]).toMatchObject({
      stage: "filings",
      action: "blocked",
      fillPrice: null,
      disclosureGuard: {
        status: "source-not-current",
        sourceStatus: "not-configured",
      },
    });
    expect(guard.journal[0].execution).toBeUndefined();
    expect(summarizeExecution(guard.journal).auditedAttempts).toBe(0);
    expect(explicit.journal[0]).toMatchObject({
      action: "buy",
      inputMode: "market-only",
      disclosureGuard: { status: "market-only" },
    });
  });

  it.each([
    "awaiting-read",
    "checking",
    "incomplete",
    "rate-limited",
    "unavailable",
    "stale",
  ] as const)(
    "closes guarded buys on an %s response even if there are no items",
    status => {
      const result = scanAgent(guarded(), snapshot(observation()), at, {
        ...disclosures(),
        status,
      });
      expect(result.journal[0]).toMatchObject({
        action: "blocked",
        disclosureGuard: { sourceStatus: status },
      });
      expect(result.book.positions).toEqual({});
    }
  );

  it("allows only a market-qualified candidate with a complete response and no matching recent filing", () => {
    for (const source of [
      disclosures(),
      disclosures(at - 250, [filing(at - 1000, { symbol: "TCS" })]),
    ]) {
      const obs = snapshot(observation());
      const first = scanAgent(guarded(), obs, at, source);
      expect(first.journal[0]).toMatchObject({
        action: "buy",
        disclosureGuard: {
          version: DISCLOSURE_GUARD_VERSION,
          status: "no-recent-filing-in-response",
          evaluatedAt: at,
        },
      });
      expect(first).toEqual(scanAgent(guarded(), obs, at, source));
      for (const withheld of [
        snapshot(observation(symbol, at, "wait")),
        new Map(),
        snapshot(observation(symbol, at, "enter", { state: "stale" })),
      ]) {
        expect(scanAgent(guarded(), withheld, at, source).journal).toEqual([]);
      }
    }
    expect(
      scanAgent(
        guarded(),
        snapshot(observation()),
        at,
        disclosures(at - 250, [filing(at - DISCLOSURE_LIMITS.holdMs)])
      ).journal[0].action
    ).toBe("buy"); // exactly at the end of the filing interval
  });

  it("withholds if receipt is future, expired or suggests data unavailable at the decision", () => {
    for (const source of [
      disclosures(at + 1),
      disclosures(at - DISCLOSURE_LIMITS.validMs),
      disclosures(at - 250, [
        filing(at - 500, { revisionFirstSeenAt: at + 1 }),
      ]),
      disclosures(at - 250, [filing(at + 1)]),
    ]) {
      const result = scanAgent(guarded(), snapshot(observation()), at, source);
      expect(result.journal[0]).toMatchObject({
        action: "blocked",
        disclosureGuard: { status: "source-not-current" },
      });
      expect(result.book.positions).toEqual({});
    }
  });

  it("vetoes the symbol's new candidate using publication time, saves lineage and does not retry the same bar", () => {
    const release = filing();
    const result = scanAgent(
      guarded(),
      snapshot(observation()),
      at,
      disclosures(at - 250, [release])
    );
    expect(result.journal[0]).toMatchObject({
      action: "blocked",
      stage: "filings",
      side: "buy",
      quoteReceivedAt: at - 20,
      disclosureGuard: {
        status: "recent-filing",
        evaluatedAt: at,
        fetchedAt: at - 250,
        filingId: release.id,
        revisionId: release.revisionId,
        publishedAt: release.publishedAt,
        revisionFirstSeenAt: release.revisionFirstSeenAt,
        holdUntil: release.publishedAt + DISCLOSURE_LIMITS.holdMs,
      },
    });
    expect(JSON.stringify(result.journal)).not.toContain("test-only.pdf");
    expect(result.lastBarAt[symbol]).toBe(bar);
    const next = scanAgent(
      result,
      snapshot(observation(symbol, at + 2_000)),
      at + 2_000,
      disclosures(at + 2_000)
    );
    expect(next.journal).toEqual(result.journal);
    expect(next.book.positions).toEqual({});
  });

  it.each(["incomplete", "recent-filing"] as const)(
    "preserves a fresh-bid risk exit with %s context",
    status => {
      const opened = scanAgent(
        guarded(),
        snapshot(observation()),
        at,
        disclosures()
      );
      const next = at + 60_000;
      opened.run!.heartbeatAt = next - 3_000;
      const source =
        status === "incomplete"
          ? { ...disclosures(next), status }
          : disclosures(next, [filing()]);
      const loss = observation(symbol, next, "unavailable", {
        price: 97,
        depth: [{ bid: 97, ask: 97.1, bidQty: 1_000, askQty: 1_000 }],
      });
      const result = scanAgent(opened, snapshot(loss), next, source);
      expect(result.journal[0]).toMatchObject({
        action: "sell",
        rule: "Observed reference-loss exit",
        barAt: null,
        inputMode: "guarded",
      });
      expect(result.journal[0].disclosureGuard).toBeUndefined();
      expect(result.book.positions).toEqual({});
    }
  );
});

describe("bounded autonomous paper session", () => {
  it("opens a modeled long, applies fees/slippage, and consumes one bar exactly once", () => {
    const original = state();
    const first = scanAgent(original, snapshot(observation()), at);
    expect(first.journal).toHaveLength(1);
    expect(first.journal[0]).toMatchObject({
      symbol,
      action: "buy",
      side: "buy",
      quantity: 49,
      barAt: bar,
      quoteAt: at - 50,
      providerAt: at - 40,
      fillPrice: 100.16,
      fee: 7.37,
      execution: {
        outcome: "filled",
        requestedShares: 49,
        filledShares: 49,
        unfilledShares: 0,
        referencePrice: 100.1,
        estimatedSlippageBps: 5,
        providerToReceiptMs: 20,
        receiptToDecisionMs: 20,
        referenceStop: expect.any(Number),
        referenceTakeProfit: expect.any(Number),
      },
    });
    expect(first.portfolioStrategy).toBe("trend");
    expect(first.book.positions[symbol]?.quantity).toBe(49);
    expect(original.book.positions).toEqual({});
    const followup = scanAgent(
      first,
      snapshot(observation(symbol, at + 2_000)),
      at + 2_000
    );
    expect(followup.book.positions).toEqual(first.book.positions);
    expect(followup.counts).toEqual({ buys: 1, sells: 0, blocked: 0 });
    expect(followup.journal).toEqual(first.journal);
  });

  it("cuts allocation in half at the stated ten-bar range threshold", () => {
    const low = scanAgent(
      state(),
      snapshot(observation(symbol, at, "enter", {}, 99.9)),
      at
    );
    const high = scanAgent(
      state(),
      snapshot(observation(symbol, at, "enter", {}, AGENT_LIMITS.highRangeBps)),
      at
    );
    expect(low.journal[0].quantity).toBe(49);
    expect(high.journal[0].quantity).toBe(24);
    const candle = {
      ts: 0,
      open: 100,
      high: 101,
      low: 99,
      close: 100,
      volume: 100,
    };
    expect(meanRangeBps(Array(9).fill(candle))).toBeNull();
    expect(meanRangeBps(Array(10).fill(candle))).toBe(200);
  });

  it.each([
    ["future", { providerAt: at + 1 }],
    ["stale", { exchangeAt: at - 15_000 }],
    ["disconnected", { state: "disconnected" }],
    ["reconnection snapshot", { state: "connecting" }],
    ["not in market", { state: "closed" }],
    ["not yet post-close", { exchangeAt: bar - 1 }],
  ] as const)(
    "abstains on a %s quote without consuming a potential candle",
    (_label, args) => {
      const result = scanAgent(
        state(),
        snapshot(observation(symbol, at, "enter", args)),
        at
      );
      expect(result.journal).toEqual([]);
      expect(result.lastBarAt).toEqual({});
      expect(result.decisions.find(d => d.symbol === symbol)?.action).toBe(
        "abstain"
      );
    }
  );

  it("rejects pre-arm, future, stale or mislabeled candle timestamps", () => {
    for (const start of [bar, bar - 10_000]) {
      for (const asOf of [bar - 180_000, bar + 60_000, bar - 1, null]) {
        const original = state();
        original.run!.startedAt = start;
        const obs = observation();
        obs.signal.asOf = asOf;
        expect(scanAgent(original, snapshot(obs), at).journal).toEqual([]);
      }
    }
    const original = state();
    original.run!.startedAt = bar;
    expect(scanAgent(original, snapshot(observation()), at).journal).toEqual(
      []
    );
  });

  it("journals a crossed-book block without retrying the same bar when the book reopens", () => {
    const crossed = observation(symbol, at, "enter", {
      depth: [{ bid: 101, ask: 100, bidQty: 1000, askQty: 1000 }],
    });
    const first = scanAgent(state(), snapshot(crossed), at);
    expect(first.journal[0]).toMatchObject({
      action: "blocked",
      side: "buy",
      risk: "Crossed or locked book",
      fillPrice: null,
    });
    const second = scanAgent(
      first,
      snapshot(observation(symbol, at + 2_000)),
      at + 2_000
    );
    expect(second.counts).toEqual({ buys: 0, sells: 0, blocked: 1 });
  });

  it("prefers a held exit to new entries and never shorts or pyramids", () => {
    const initial = scanAgent(state(), snapshot(observation()), at);
    const next = at + 60_000;
    initial.run!.heartbeatAt = next - 3_000;
    const holding = scanAgent(
      initial,
      snapshot(observation(symbol, next)),
      next
    );
    expect(holding.book.positions[symbol]?.quantity).toBe(49);
    expect(holding.decisions.find(d => d.symbol === symbol)).toMatchObject({
      action: "hold",
      reason: expect.stringContaining("does not add"),
    });
    holding.run!.heartbeatAt = next + 57_000;
    const exit = scanAgent(
      holding,
      snapshot(
        ...[
          observation(symbol, next + 60_000, "exit"),
          observation("TCS", next + 60_000, "enter"),
          observation("INFY", next + 60_000, "exit"),
        ]
      ),
      next + 60_000
    );
    expect(
      exit.journal
        .slice(0, 2)
        .reverse()
        .map(d => [d.symbol, d.action])
    ).toEqual([
      [symbol, "sell"],
      ["TCS", "buy"],
    ]);
    expect(exit.book.positions[symbol]).toBeUndefined();
    expect(exit.book.positions.INFY).toBeUndefined();
    expect(exit.book.positions.TCS).toBeDefined();
  });

  it("uses displayed size for a partial exit and blocks unrelated entry until held risk resolves", () => {
    const initial = scanAgent(state(), snapshot(observation()), at);
    const next = at + 60_000;
    initial.run!.heartbeatAt = next - 3_000;
    const reduce = observation(symbol, next, "exit", {
      depth: [{ bid: 100, ask: 100.1, bidQty: 100, askQty: 100 }],
    });
    const first = scanAgent(
      initial,
      snapshot(reduce, observation("TCS", next)),
      next
    );
    expect(first.book.positions[symbol]?.quantity).toBe(39);
    expect(first.journal.slice(0, 2)).toMatchObject([
      {
        symbol: "TCS",
        action: "blocked",
        risk: expect.stringContaining("exit is still pending"),
      },
      {
        symbol,
        action: "sell",
        quantity: 10,
        execution: {
          outcome: "sliced",
          requestedShares: 49,
          filledShares: 10,
          unfilledShares: 39,
        },
      },
    ]);
    const last = next + 60_000;
    first.run!.heartbeatAt = last - 3_000;
    const closed = scanAgent(
      first,
      snapshot(observation(symbol, last, "wait")),
      last
    );
    expect(closed.book.positions[symbol]).toBeUndefined();
    expect(closed.pendingExits).toEqual({});
    expect(closed.portfolioStrategy).toBeNull();
    expect(closed.journal[0]).toMatchObject({
      action: "sell",
      rule: "Pending exit",
    });
  });

  it("prioritizes a daily loss lock and records measured loss exits as observed, not guaranteed stops", () => {
    const initial = scanAgent(state(), snapshot(observation()), at);
    const next = at + 60_000;
    initial.run!.heartbeatAt = next - 3_000;
    const reference = observation(symbol, next, "wait", {
      depth: [{ bid: 97, ask: 97.1, bidQty: 1000, askQty: 1000 }],
    });
    expect(
      scanAgent(initial, snapshot(reference), next).journal[0]
    ).toMatchObject({
      action: "sell",
      rule: "Observed reference-loss exit",
      reason: expect.stringContaining("not a resting stop"),
    });
    initial.book.dayLocked = true;
    const locked = scanAgent(
      initial,
      snapshot(reference, observation("TCS", next)),
      next
    );
    expect(locked.journal.slice(0, 2)).toMatchObject([
      { action: "blocked", risk: expect.stringContaining("Daily loss") },
      { action: "sell", rule: "Observed day-loss exit" },
    ]);
  });

  it("observes a +4% target without a new candle, but caps attempts per minute and packet", () => {
    const opened = scanAgent(state(), snapshot(observation()), at);
    const next = Date.parse("2026-11-30T04:32:58.000Z");
    opened.run!.heartbeatAt = next - 3_000;
    const target = observation(symbol, next, "unavailable", {
      price: 106,
      depth: [{ bid: 106, ask: 106.1, bidQty: 100, askQty: 100 }],
    });
    target.signal.asOf = null;
    target.confirmedAt = null;
    const sliced = scanAgent(opened, snapshot(target), next);
    expect(sliced.journal[0]).toMatchObject({
      rule: "Observed reference-target exit",
      action: "sell",
      barAt: null,
      execution: { outcome: "sliced", filledShares: 10, unfilledShares: 39 },
    });
    const freshWithinMinute = observation(symbol, next + 1_000, "unavailable");
    const sameMinute = scanAgent(
      sliced,
      snapshot(freshWithinMinute),
      next + 1_000
    );
    expect(sameMinute.journal).toHaveLength(sliced.journal.length);
    const samePacket = scanAgent(sameMinute, snapshot(target), next + 4_000);
    expect(samePacket.journal).toHaveLength(sliced.journal.length);
    const again = observation(symbol, next + 5_000, "unavailable", {
      depth: [{ bid: 101, ask: 101.1, bidQty: 1000, askQty: 1000 }],
    });
    const closed = scanAgent(samePacket, snapshot(again), next + 5_000);
    expect(closed.journal[0]).toMatchObject({
      rule: "Pending exit",
      execution: { outcome: "filled", filledShares: 39 },
    });
    expect(closed.book.positions[symbol]).toBeUndefined();
    expect(summarizeExecution(closed.journal)).toMatchObject({
      auditedAttempts: 3,
      modeledFull: 2,
      modeledSliced: 1,
      rejected: 0,
      receiptToDecisionP95Ms: 20,
    });
    expect(summarizeExecution([])).toMatchObject({
      auditedAttempts: 0,
      totalEstimatedFees: null,
      receiptToDecisionP95Ms: null,
    });
  });

  it("requires the published bar confirmation clock before a strategy entry", () => {
    for (const confirmedAt of [null, bar - 1, at + 10]) {
      const tick = { ...observation(), confirmedAt };
      const result = scanAgent(state(), snapshot(tick), at);
      expect(result.journal).toEqual([]);
      expect(result.lastBarAt).toEqual({});
      expect(result.decisions.find(d => d.symbol === symbol)?.rule).toBe(
        "Post-close book required"
      );
    }
  });

  it("never runs a paused, expired, or late-heartbeat lease; caps an afternoon session at 15:15 IST", () => {
    const original = state();
    original.paused = true;
    expect(scanAgent(original, snapshot(observation()), at)).toBe(original);
    original.paused = false;
    expect(
      scanAgent(
        original,
        snapshot(observation()),
        at + AGENT_LIMITS.heartbeatGapMs
      )
    ).toBe(original);
    const cutoff = Date.parse("2026-11-30T09:45:00.000Z");
    expect(agentSessionDeadline(cutoff - 60_000)).toBe(cutoff);
    expect(
      isAgentSessionCurrent(
        { ...original.run!, expiresAt: cutoff, heartbeatAt: cutoff - 1 },
        cutoff
      )
    ).toBe(false);
  });
});
