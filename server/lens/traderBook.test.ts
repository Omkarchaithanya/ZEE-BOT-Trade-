import { describe, expect, it } from "vitest";
import { AGENT_UNIVERSE, agentSessionDeadline } from "../../shared/lensAgent";
import type { BrokerCandle, Quote } from "../../shared/lensMarket";
import { STRATEGY_RULESET_VERSION_V2 } from "../../shared/lensStrategy";
import {
  PAPER_TRADER_BOOK_VERSION,
  TRADER_WORKFLOW_STEPS,
  traderJournalRows,
} from "../../shared/traderPlaybook";
import {
  createAgentState,
  scanAgent,
  type AgentObservation,
} from "./agentEngine";
import { remainingPaperLossRoomPaise, sharesWithinPaperBudget } from "./paper";
import { scanPaperV2, type PaperScanInput } from "./paperScanner";
import { traderCostPerShare } from "./traderBook";
import { sizeTraderEntry } from "./traderSizing";

const start = Date.parse("2026-12-03T09:15:00+05:30");
const now = start + 110 * 60_000 + 5_000;
function inputs() {
  return new Map(
    [...AGENT_UNIVERSE.map(i => i.symbol), "NIFTY", "INDIA VIX"].map(symbol => {
      const eligibleBars: BrokerCandle[] = Array.from(
        { length: 110 },
        (_, i) => {
          const close =
            symbol === "NIFTY" ? 20_000 + i * 10 : i === 109 ? 104 : 100;
          return {
            ts: start + i * 60_000,
            open: close,
            high: close,
            low: close,
            close,
            volume: symbol === "NIFTY" ? null : i === 109 ? 200 : 100,
            confirmedAt: start + (i + 1) * 60_000 + 500,
          };
        }
      );
      const last = eligibleBars.at(-1)!;
      const quote: Quote = {
        symbol,
        state: "live",
        price: symbol === "INDIA VIX" ? 15 : last.close,
        previousClose: null,
        exchangeAt: now - 1000,
        providerAt: now - 500,
        receivedAt: now - 100,
        volume: 100_000,
        depth: [{ bid: 103.99, ask: 104.01, bidQty: 100, askQty: 100 }],
        spreadBps: 2,
      };
      return [
        symbol,
        {
          quote,
          eligibleBars,
          streamEpoch: `1:${start}`,
          completedBar: {
            startAt: last.ts,
            availableAt: now - 200,
            open: last.open,
            high: last.high,
            low: last.low,
            close: last.close,
            volume: last.volume,
          },
        } satisfies PaperScanInput,
      ] as const;
    })
  );
}
function state(
  entrySymbol = "RELIANCE",
  strategy: "breakout" | "reversion" = "breakout"
) {
  const run = {
    id: "workflow-fixture",
    runtimeId: "process",
    startedAt: now - 120_000,
    heartbeatAt: now - 1000,
    expiresAt: agentSessionDeadline(now, STRATEGY_RULESET_VERSION_V2),
    strategy,
    inputMode: "market-only" as const,
    ruleset: STRATEGY_RULESET_VERSION_V2 as typeof STRATEGY_RULESET_VERSION_V2,
  };
  return {
    ...createAgentState(now),
    run,
    bookSession: {
      id: run.id,
      startedAt: run.startedAt,
      expiresAt: run.expiresAt,
      pausedAt: null,
      entrySymbol,
    },
  };
}
function observe(data: ReadonlyMap<string, PaperScanInput>, at = now) {
  return new Map<string, AgentObservation>(
    [...scanPaperV2(data, at)].map(([symbol, row]) => [
      symbol,
      {
        quote: row.quote,
        signal: row.signals.breakout,
        ruleStates: row.ruleStates,
        traderEvidence: row.traderEvidence.breakout,
        confirmedAt: row.confirmedAt,
        meanRangeBps: row.features?.meanRangeBps10 ?? null,
        regime: row.regime.state,
        fiveMinuteContext: row.fiveMinuteContext.state,
      },
    ])
  );
}
function advance(data: Map<string, PaperScanInput>, at: number, close = 96) {
  for (const [symbol, p] of data) {
    const price = symbol === "RELIANCE" ? close : p.eligibleBars.at(-1)!.close;
    const bar: BrokerCandle = {
      ts: Math.floor(at / 60_000) * 60_000 - 60_000,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: symbol === "RELIANCE" ? null : 100,
      confirmedAt: Math.floor(at / 60_000) * 60_000 + 500,
    };
    p.eligibleBars = [...p.eligibleBars, bar];
    Object.assign(p.quote!, {
      exchangeAt: at - 1000,
      providerAt: at - 500,
      receivedAt: at - 100,
    });
    p.completedBar = {
      startAt: bar.ts,
      availableAt: at - 200,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: bar.volume,
    };
  }
}
const selected = (result: ReturnType<typeof scanAgent>) =>
  result.decisions.find(r => r.symbol === "RELIANCE")!;

describe("paper-book/2 scanner-to-worker contract", () => {
  it("fills only the frozen equity when all eight genuinely signal; saves original level and old capped quantity", () => {
    const data = inputs();
    expect(
      [...scanPaperV2(data, now).values()].every(
        r => r.signals.breakout.status === "enter"
      )
    ).toBe(true);
    const result = scanAgent(state(), observe(data), now);
    const row = selected(result);
    expect(row).toMatchObject({
      action: "buy",
      quantity: 10,
      playbook: {
        version: PAPER_TRADER_BOOK_VERSION,
        workflow: {
          invalidationPrice: 100,
          costPerShare: expect.any(Number),
          entryBlocker: null,
          sizing: {
            budgetPaise: 200_000,
            distancePaise: 400,
            costPerSharePaise: expect.any(Number),
            shares: 10,
          },
        },
      },
    });
    expect(Object.keys(row.playbook!.workflow!.steps)).toEqual(
      Object.keys(TRADER_WORKFLOW_STEPS)
    );
    expect(
      Object.values(row.playbook!.workflow!.steps).every(
        s => s.status === "pass"
      )
    ).toBe(true);
    expect(result.entryInvalidations?.RELIANCE).toEqual({
      price: 100,
      at: Math.floor(now / 60_000) * 60_000,
      rule: "breakout",
    });
    expect(result.journal).toHaveLength(8);
    expect(traderJournalRows(result.journal, result.run!.id)).toHaveLength(8);
    for (const row of result.journal.filter(r => r.symbol !== "RELIANCE")) {
      expect(row.action).toBe("hold");
      expect(row.playbook?.firstBlocker).toBe("scan");
      expect(row.playbook?.workflow?.steps.scan.reason).toContain("RELIANCE");
      expect(row.playbook?.workflow?.entryBlocker).toBeNull();
      expect(row.fillPrice).toBeNull();
    }
  });
  it.each(["missing book", "missing VIX", "high vol", "5m warming"])(
    "withholds entry for %s",
    kind => {
      const data = inputs();
      if (kind === "missing book") data.get("RELIANCE")!.quote!.depth = [];
      if (kind === "missing VIX") data.delete("INDIA VIX");
      if (kind === "high vol") data.get("INDIA VIX")!.quote!.price = 21;
      if (kind === "5m warming")
        data.get("RELIANCE")!.eligibleBars = data
          .get("RELIANCE")!
          .eligibleBars.slice(-100);
      const row = selected(scanAgent(state(), observe(data), now));
      expect(row.action).not.toBe("buy");
      expect(row.fillPrice).toBeNull();
      expect(row.playbook?.workflow?.entryBlocker).toBe(
        kind === "missing book" || kind === "5m warming" ? "setup" : "context"
      );
    }
  );
  it.each([null, 104, 105, NaN])(
    "unknown invalidation %s cannot fill even with a genuine qualified enter",
    invalidationPrice => {
      const observations = observe(inputs());
      expect(observations.get("RELIANCE")!.signal.status).toBe("enter");
      observations.get("RELIANCE")!.traderEvidence!.premise!.invalidationPrice =
        invalidationPrice;
      const row = selected(scanAgent(state(), observations, now));
      expect(row.action).toBe("blocked");
      expect(row.playbook?.workflow?.steps.invalidation.status).toBe("unknown");
      expect(row.playbook?.workflow?.entryBlocker).toBe("invalidation");
      expect(row.fillPrice).toBeNull();
    }
  );
  it("a failed cost estimate cannot enter and does not change old sizing", () => {
    expect(
      traderCostPerShare(104, 100, Date.parse("2024-09-30T10:00:00+05:30"))
    ).toBeNull();
    expect(traderCostPerShare(104, 100, now)).toBeGreaterThan(0);
    expect(traderCostPerShare(Infinity, 100, now)).toBeNull();
  });
  it.each(["v2", "saved stop"])(
    "%s exit is independent of context, filing, volume, and analyst entry vetoes",
    kind => {
      const data = inputs();
      const held = scanAgent(state(), observe(data), now);
      expect(selected(held).action).toBe("buy");
      if (kind === "saved stop") {
        const p = data.get("RELIANCE")!;
        p.eligibleBars = p.eligibleBars.map((b, i) =>
          i >= 100 ? { ...b, low: 90 } : b
        );
      }
      const at = now + 60_000;
      advance(data, at);
      data.delete("INDIA VIX");
      const observations = observe(data, at);
      expect(observations.get("RELIANCE")!.signal.status).toBe(
        kind === "v2" ? "exit" : "wait"
      );
      const result = scanAgent(
        { ...held, run: { ...held.run!, heartbeatAt: at - 1000 } },
        observations,
        at
      );
      const row = selected(result);
      expect(row.action).toBe("sell");
      if (kind === "saved stop")
        expect(row.rule).toBe("Saved completed-close invalidation exit");
      expect(row.playbook?.workflow?.steps.context.status).toBe("unknown");
      expect(row.playbook?.workflow?.entryBlocker).toBeNull();
      expect(row.playbook?.workflow?.journalInvalidation).toEqual({
        price: 100,
        basis: "original-filled-entry",
      });
      expect(row.playbook?.cashCost).toMatchObject({
        afterReview: true,
        dpCharged: true,
      });
      expect(result.book.positions.RELIANCE).toBeUndefined();
      expect(result.entryInvalidations?.RELIANCE).toBeUndefined();
    }
  );
  it("does not use a new candidate level to explain pre-upgrade inventory", () => {
    const armed = state();
    armed.book.positions.RELIANCE = { quantity: 1, costBasisPaise: 10401 };
    const row = selected(scanAgent(armed, observe(inputs()), now));
    expect(row.playbook?.workflow?.journalInvalidation).toBeNull();
    expect(row.playbook?.workflow?.steps.watch).toMatchObject({
      status: "pass",
      reason: expect.stringContaining("Pre-upgrade inventory"),
    });
    expect(row.playbook?.cashCost).toBeUndefined();
    expect(row.playbook?.workflow?.entryBlocker).toBeNull();
  });
  it("saved stops are not tick exits and stale retained closes do not trigger", () => {
    const data = inputs();
    const held = scanAgent(state(), observe(data), now);
    const at = now + 60_000;
    advance(data, at, 104);
    data.get("RELIANCE")!.quote!.depth = [
      { bid: 95.99, ask: 96.01, bidQty: 100, askQty: 100 },
    ];
    const result = scanAgent(
      { ...held, run: { ...held.run!, heartbeatAt: at - 1000 } },
      observe(data, at),
      at
    );
    expect(selected(result).action).not.toBe("sell");
    expect(result.entryInvalidations?.RELIANCE?.price).toBe(100);
    data.get("RELIANCE")!.completedBar!.close = 96;
    const stale = scanAgent(
      { ...held, run: { ...held.run!, heartbeatAt: at - 1000 } },
      observe(data, at),
      at
    );
    expect(selected(stale).action).not.toBe("sell");
  });
  it("eligible saved-stop reductions retry missing books on new eligible bids without moving the original level", () => {
    const data = inputs();
    const held = scanAgent(state(), observe(data), now);
    const at = now + 60_000;
    advance(data, at);
    data.get("RELIANCE")!.quote!.depth = [];
    const blocked = scanAgent(
      { ...held, run: { ...held.run!, heartbeatAt: at - 1000 } },
      observe(data, at),
      at
    );
    expect(selected(blocked).action).toBe("blocked");
    expect(blocked.pendingExits.RELIANCE).toBe(at);
    expect(selected(blocked).playbook?.workflow?.steps.watch).toMatchObject({
      status: "unknown",
      reason: expect.stringContaining("mark withheld"),
    });
    expect(blocked.entryInvalidations?.RELIANCE?.price).toBe(100);
    const later = at + 60_000;
    advance(data, later, 104);
    data.get("RELIANCE")!.quote!.depth = [
      { bid: 103.99, ask: 104.01, bidQty: 100, askQty: 100 },
    ];
    const retried = scanAgent(
      { ...blocked, run: { ...blocked.run!, heartbeatAt: later - 1000 } },
      observe(data, later),
      later
    );
    expect(selected(retried).action).toBe("sell");
    expect(selected(retried).rule).toBe("Pending exit");
  });
  it("a cost that cannot be represented in safe paise blocks the genuine enter", () => {
    const observations = observe(inputs());
    observations.get("RELIANCE")!.traderEvidence!.premise!.close =
      Number.MAX_SAFE_INTEGER;
    const row = selected(scanAgent(state(), observations, now));
    expect(row.action).toBe("blocked");
    expect(row.playbook?.workflow?.steps.invalidation.status).toBe("pass");
    expect(row.playbook?.workflow?.steps.cost.status).toBe("block");
    expect(row.playbook?.workflow?.entryBlocker).toBe("cost");
  });
  it("held nonselected equity still reduces through its saved stop", () => {
    const data = inputs();
    const held = scanAgent(state(), observe(data), now);
    held.bookSession!.entrySymbol = "TCS";
    const at = now + 60_000;
    advance(data, at);
    const result = scanAgent(
      { ...held, run: { ...held.run!, heartbeatAt: at - 1000 } },
      observe(data, at),
      at
    );
    expect(selected(result).action).toBe("sell");
    expect(selected(result).playbook?.workflow?.steps.scan.status).toBe(
      "block"
    );
    expect(selected(result).playbook?.workflow?.entryBlocker).toBeNull();
  });
  it("new reversion workflow requires a closed noncontradictory five-minute context without changing the v2 rule", () => {
    const data = inputs();
    const nifty = data.get("NIFTY")!;
    nifty.eligibleBars = nifty.eligibleBars.map(b => ({
      ...b,
      open: 20000,
      high: 20000,
      low: 20000,
      close: 20000,
    }));
    Object.assign(nifty.completedBar!, {
      open: 20000,
      high: 20000,
      low: 20000,
      close: 20000,
    });
    const p = data.get("RELIANCE")!;
    p.eligibleBars = p.eligibleBars
      .slice(-100)
      .map((b, i) =>
        i === 99
          ? { ...b, open: 80, high: 80, low: 80, close: 80 }
          : { ...b, open: 100, high: 100, low: 100, close: 100 }
      );
    Object.assign(p.completedBar!, { open: 80, high: 80, low: 80, close: 80 });
    const scanner = scanPaperV2(data, now).get("RELIANCE")!;
    expect(scanner.signals.reversion.status).toBe("enter");
    expect(scanner.traderEvidence.reversion.checks.fiveMinute).toBe("pass");
    const observations = observe(data);
    observations.set("RELIANCE", {
      ...observations.get("RELIANCE")!,
      signal: scanner.signals.reversion,
      traderEvidence: scanner.traderEvidence.reversion,
    });
    const original = state("RELIANCE", "reversion");
    const row = selected(scanAgent(original, observations, now));
    expect(row.action).not.toBe("buy");
    expect(row.playbook?.workflow?.steps.setup.status).toBe("unknown");
    expect(row.playbook?.workflow?.entryBlocker).toBe("setup");
  });
});

describe("server-side stop sizing", () => {
  it.each([
    [20_000, 1, "buy"],
    [14_000, 0, "hold"],
  ] as const)(
    "sizes a genuine wide breakout stop with %d paise of day room",
    (room, shares, action) => {
      const data = inputs();
      const equity = data.get("RELIANCE")!;
      equity.eligibleBars[105] = { ...equity.eligibleBars[105], low: 5 };
      const observed = observe(data);
      expect(observed.get("RELIANCE")?.signal.status).toBe("enter");
      const armed = state();
      armed.book.dayBaselinePaise = 10_000_000;
      armed.book.cashPaise = 9_800_000 + room;
      const result = scanAgent(armed, observed, now);
      const row = selected(result);
      expect(row.action).toBe(action);
      expect(row.playbook?.workflow?.invalidationPrice).toBe(5);
      expect(row.playbook?.workflow?.sizing).toMatchObject({
        budgetPaise: room,
        distancePaise: 9_900,
        shares,
      });
      expect(
        result.journal.find(r => r.symbol === row.symbol)?.playbook?.workflow
          ?.sizing
      ).toEqual(row.playbook?.workflow?.sizing);
      expect(row.quantity).toBe(shares || null);
      if (!shares) {
        expect(row.reason).toBe("size below one share");
        expect(row.playbook?.workflow?.steps.action.reason).toBe(
          "Wait: size below one share"
        );
        expect(row.playbook?.workflow?.journalInvalidation).toEqual({
          price: 5,
          basis: "candidate",
        });
        expect(row.playbook?.cashCost).toBeUndefined();
        expect(row.fillPrice).toBeNull();
        expect(result.book.positions).toEqual({});
      }
    }
  );

  it("a tight stop cannot exceed the old fee-inclusive notional ceiling", () => {
    const data = inputs();
    const equity = data.get("RELIANCE")!;
    equity.eligibleBars = equity.eligibleBars.map((bar, i) =>
      i >= 90 && i < 109
        ? { ...bar, open: 103.75, low: 103.75, high: 103.75, close: 103.75 }
        : bar
    );
    equity.quote!.depth[0].askQty = 10_000;
    const observed = observe(data);
    expect(observed.get("RELIANCE")?.signal.status).toBe("enter");
    const armed = state();
    armed.book.cashPaise = 100_000_000;
    const row = selected(scanAgent(armed, observed, now));
    const oldCeiling = sharesWithinPaperBudget(10_000, 104.01, now);
    expect(row.action).toBe("buy");
    expect(row.quantity).toBe(oldCeiling);
    const sized = row.playbook!.workflow!.sizing!;
    expect(sized).toMatchObject({
      budgetPaise: 1_000_000,
      distancePaise: 25,
      shares: oldCeiling,
    });
    expect(
      sized.budgetPaise / (sized.distancePaise + sized.costPerSharePaise)
    ).toBeGreaterThan(oldCeiling + 1);
    expect(sized.costPerSharePaise).toBe(
      Math.round(row.playbook!.workflow!.costPerShare! * 100)
    );
    expect(traderCostPerShare(104, 103.75, now, 104.01)).toBeGreaterThan(
      traderCostPerShare(104, 103.75, now)!
    );
  });

  it("withholds stop sizing and new exposure if a held symbol has no executable mark", () => {
    const data = inputs();
    data.delete("TCS");
    const armed = state();
    const held = { quantity: 1, costBasisPaise: 10_400 };
    armed.book.positions.TCS = held;
    const result = scanAgent(armed, observe(data), now);
    expect(selected(result).action).toBe("blocked");
    expect(selected(result).playbook?.workflow?.sizing).toBeUndefined();
    expect(result.book.positions).toEqual({ TCS: held });
  });

  it("floors the share after upward fractional-paise distance and rejects invalid inputs", () => {
    const args = {
      capPaise: 7001,
      dailyRoomPaise: 7000,
      close: 104,
      invalidation: 103.995,
      costPerShare: 70,
      depthShares: 5,
      notionalShares: 5,
    };
    expect(sizeTraderEntry(args)).toEqual({
      budgetPaise: 7000,
      distancePaise: 1,
      costPerSharePaise: 7000,
      shares: 0,
    });
    expect(sizeTraderEntry({ ...args, dailyRoomPaise: 15_000 })?.shares).toBe(
      1
    );
    expect(sizeTraderEntry({ ...args, dailyRoomPaise: NaN })).toBeNull();
    expect(sizeTraderEntry({ ...args, invalidation: 104 })).toBeNull();
  });

  it("uses the exact day-latch floor and does not restore a latched budget", () => {
    const book = { ...state().book, dayBaselinePaise: 10_000_001 };
    expect(remainingPaperLossRoomPaise(book, 9_800_001)).toBe(1);
    expect(remainingPaperLossRoomPaise(book, 9_800_000)).toBe(0);
    expect(remainingPaperLossRoomPaise(book, null)).toBeNull();
    expect(
      remainingPaperLossRoomPaise({ ...book, dayLocked: true }, 10_100_000)
    ).toBe(0);
  });
});
