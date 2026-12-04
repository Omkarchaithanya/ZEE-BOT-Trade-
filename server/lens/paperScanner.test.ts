import { describe, expect, it } from "vitest";
import { AGENT_UNIVERSE, agentSessionDeadline } from "../../shared/lensAgent";
import type { BrokerCandle, Quote } from "../../shared/lensMarket";
import { STRATEGY_RULESET_VERSION_V2 } from "../../shared/lensStrategy";
import { TRADER_BOOK_VERSION } from "../../shared/traderPlaybook";
import {
  createAgentState,
  scanAgent,
  type AgentObservation,
} from "./agentEngine";
import { scanPaperV2, type PaperScanInput } from "./paperScanner";

const start = Date.parse("2026-12-03T09:15:00+05:30");
const now = start + 110 * 60_000 + 5_000;
function fixture(symbol: string, count = 110): PaperScanInput {
  const eligibleBars: BrokerCandle[] = Array.from({ length: count }, (_, i) => {
    const close =
      symbol === "NIFTY" ? 20_000 + i * 10 : i === count - 1 ? 104 : 100;
    return {
      ts: start + (110 - count + i) * 60_000,
      open: close,
      high: close,
      low: close,
      close,
      volume: symbol === "NIFTY" ? null : i === count - 1 ? 200 : 100,
      confirmedAt: start + (111 - count + i) * 60_000 + 500,
    };
  });
  const q: Quote = {
    symbol,
    state: "live",
    price: symbol === "INDIA VIX" ? 15 : eligibleBars.at(-1)!.close,
    previousClose: null,
    exchangeAt: now - 1_000,
    providerAt: now - 500,
    receivedAt: now - 100,
    volume: 100_000,
    depth: [{ bid: 103.99, ask: 104.01, bidQty: 100, askQty: 100 }],
    spreadBps: 2,
  };
  const b = eligibleBars.at(-1)!;
  return {
    quote: q,
    eligibleBars,
    streamEpoch: `1:${start}`,
    completedBar: {
      startAt: b.ts,
      availableAt: now - 200,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
    },
  };
}
function inputs() {
  const data = new Map<string, PaperScanInput>();
  for (const symbol of [
    ...AGENT_UNIVERSE.map(i => i.symbol),
    "NIFTY",
    "INDIA VIX",
  ])
    data.set(symbol, fixture(symbol));
  return data;
}
const scan = (data = inputs()) => scanPaperV2(data, now).get("RELIANCE")!;

describe("pure paper v2 scanner", () => {
  it("carries all eight scanner rows into the hypothetical tape and only fills the qualified breakout", () => {
    const run = {
      id: "fixture-v2",
      runtimeId: "fixture-process",
      startedAt: now - 120_000,
      heartbeatAt: now - 1_000,
      expiresAt: agentSessionDeadline(now, STRATEGY_RULESET_VERSION_V2),
      strategy: "breakout" as const,
      inputMode: "market-only" as const,
      ruleset:
        STRATEGY_RULESET_VERSION_V2 as typeof STRATEGY_RULESET_VERSION_V2,
    };
    const evidence = inputs();
    for (const { symbol } of AGENT_UNIVERSE)
      if (symbol !== "RELIANCE") evidence.get(symbol)!.quote!.depth = [];
    const tape = () => {
      const observations = new Map<string, AgentObservation>(
        [...scanPaperV2(evidence, now)].map(([symbol, row]) => [
          symbol,
          {
            quote: row.quote,
            signal: row.signals.breakout,
            ruleStates: row.ruleStates,
            traderEvidence: row.traderEvidence.breakout,
            meanRangeBps: row.features?.meanRangeBps10 ?? null,
            confirmedAt: row.confirmedAt,
            regime: row.regime.state,
            fiveMinuteContext: row.fiveMinuteContext.state,
          },
        ])
      );
      return scanAgent(
        {
          ...createAgentState(now),
          run,
          bookSession: {
            id: run.id,
            startedAt: run.startedAt,
            expiresAt: run.expiresAt,
            pausedAt: null,
          },
        },
        observations,
        now
      );
    };
    const result = tape();
    expect(result.journal).toHaveLength(8);
    expect(
      result.journal.filter(row => row.action === "buy").map(row => row.symbol)
    ).toEqual(["RELIANCE"]);
    expect(result.book.positions.RELIANCE.quantity).toBeGreaterThan(0);
    expect(
      result.journal.find(row => row.symbol === "RELIANCE")?.ruleStates
    ).toEqual({
      trend: "enter",
      breakout: "enter",
      reversion: "wait",
    });
    expect(result.journal.find(row => row.symbol === "RELIANCE")).toMatchObject(
      {
        action: "buy",
        fee: expect.any(Number),
        playbook: {
          version: TRADER_BOOK_VERSION,
          feeNote: "modeled-cash-delivery",
          firstBlocker: null,
          checks: {
            sessionWindow: "pass",
            niftyRegime: "pass",
            indiaVix: "pass",
            ruleStates: "pass",
            relativeVolume: "pass",
            displayedBook: "pass",
            fiveMinute: "pass",
          },
        },
      }
    );
    expect(result.journal.find(row => row.symbol === "TCS")).toMatchObject({
      action: "hold",
      quantity: null,
      fillPrice: null,
      fee: null,
      playbook: {
        checks: { displayedBook: "block" },
        spreadBps: null,
        firstBlocker: "displayedBook",
        feeNote: "no-fill",
      },
    });
    expect(result.book.positions.TCS).toBeUndefined();
    evidence.delete("INDIA VIX");
    const vixMissing = tape();
    expect(
      vixMissing.journal.every(
        row => row.action !== "buy" && row.fillPrice === null
      )
    ).toBe(true);
    expect(
      vixMissing.journal.find(row => row.symbol === "RELIANCE")?.playbook
    ).toMatchObject({
      checks: { indiaVix: "unknown" },
      firstBlocker: "indiaVix",
      vix: null,
    });
  });

  it("derives the original-rule premise on qualified exits and blocked entries, never stale history", () => {
    const current = scan();
    expect(current.traderEvidence.breakout.premise).toEqual({
      at: Math.floor(now / 60_000) * 60_000,
      close: 104,
      invalidationPrice: 100,
    });
    expect(current.signals.reversion.status).toBe("exit");
    expect(
      current.traderEvidence.reversion.premise?.invalidationPrice
    ).toBeCloseTo(100.2);
    const blocked = inputs();
    blocked.delete("INDIA VIX");
    expect(scan(blocked).traderEvidence.breakout.premise).toEqual(
      current.traderEvidence.breakout.premise
    );
    blocked.get("RELIANCE")!.completedBar = null;
    expect(scan(blocked).traderEvidence.breakout.premise).toBeUndefined();
  });

  it("always returns exactly eight equities and deterministic non-mutating fixture results", () => {
    expect([...scanPaperV2(new Map(), now).keys()]).toEqual(
      AGENT_UNIVERSE.map(i => i.symbol)
    );
    for (const row of scanPaperV2(new Map(), now).values())
      expect(row.signals.breakout.status).toBe("warming");
    const data = inputs(),
      before = JSON.stringify([...data]);
    const a = scanPaperV2(data, now),
      b = scanPaperV2(data, now);
    expect(a).toEqual(b);
    expect(JSON.stringify([...data])).toBe(before);
    expect(a.get("RELIANCE")!.signals.breakout.status).toBe("enter");
    expect(a.get("RELIANCE")!.features?.closeAt).toBe(
      Math.floor(now / 60_000) * 60_000
    );
    expect(a.get("RELIANCE")!.confirmedAt).toBe(
      a.get("RELIANCE")!.features?.confirmedAt
    );
  });
  it.each(["NIFTY", "INDIA VIX"])(
    "missing or stale %s yields unknown and no entry",
    symbol => {
      const data = inputs();
      data.delete(symbol);
      expect(scan(data).regime.state).toBe("unknown");
      expect(scan(data).signals.breakout.status).toBe("wait");
      const stale = fixture(symbol);
      stale.quote!.exchangeAt = now - 15_000;
      data.set(symbol, stale);
      expect(scan(data).regime.state).toBe("unknown");
    }
  );
  it("VIX needs ordered fresh trade clocks, not candles, depth or candle provenance", () => {
    const data = inputs(),
      vix = data.get("INDIA VIX")!;
    vix.eligibleBars = [];
    vix.streamEpoch = null;
    vix.completedBar = null;
    vix.quote!.depth = [];
    expect(scan(data).regime.state).toBe("trend");
    vix.quote!.providerAt = vix.quote!.exchangeAt! - 1;
    expect(scan(data).regime.state).toBe("unknown");
  });
  it("high VIX blocks entries", () => {
    const data = inputs();
    data.get("INDIA VIX")!.quote!.price = 21;
    expect(scan(data).regime.state).toBe("high-vol");
    expect(scan(data).signals.breakout.status).toBe("wait");
  });
  it("rejects missing latest Nifty, missing epoch and pre-epoch buffer", () => {
    for (const mutate of [
      (p: PaperScanInput) => {
        p.eligibleBars = p.eligibleBars.slice(0, -1);
      },
      (p: PaperScanInput) => {
        p.streamEpoch = null;
      },
      (p: PaperScanInput) => {
        p.streamEpoch = `2:${start + 60_000}`;
      },
    ]) {
      const data = inputs();
      mutate(data.get("NIFTY")!);
      expect(scan(data).regime.state).toBe("unknown");
    }
  });
  it("gaps reset contiguous context and require rewarming", () => {
    const data = inputs(),
      input = data.get("RELIANCE")!;
    input.eligibleBars = input.eligibleBars.filter((_, i) => i !== 75);
    const row = scan(data);
    expect(row.features?.sampleBars).toBe(34);
    expect(row.fiveMinuteContext.sampleBars).toBeLessThan(21);
    expect(row.signals.breakout.status).toBe("warming");
  });
  it("rejects incompatible order, duplicate and cross-session buffers", () => {
    for (const mutate of [
      (p: PaperScanInput) => {
        p.eligibleBars = [...p.eligibleBars].reverse();
      },
      (p: PaperScanInput) => {
        p.eligibleBars = [p.eligibleBars[0], ...p.eligibleBars];
      },
      (p: PaperScanInput) => {
        p.eligibleBars = [
          { ...p.eligibleBars[0], ts: start - 86_400_000 },
          ...p.eligibleBars.slice(1),
        ];
      },
      (p: PaperScanInput) => {
        p.eligibleBars = p.eligibleBars.slice(0, -1);
      },
    ]) {
      const data = inputs();
      mutate(data.get("RELIANCE")!);
      expect(scan(data).signals.breakout.status).toBe("warming");
      expect(scan(data).features).toBeNull();
    }
  });
  it("requires equity completed availability and confirmation to match quote clocks and contents", () => {
    for (const mutate of [
      (p: PaperScanInput) => {
        p.completedBar = null;
      },
      (p: PaperScanInput) => {
        p.completedBar!.availableAt = now;
      },
      (p: PaperScanInput) => {
        p.completedBar!.close += 1;
      },
      (p: PaperScanInput) => {
        p.quote!.providerAt = p.eligibleBars.at(-1)!.confirmedAt! - 1;
        p.quote!.exchangeAt = p.quote!.providerAt;
      },
      (p: PaperScanInput) => {
        p.quote!.exchangeAt = Math.floor(now / 60_000) * 60_000 - 1;
      },
    ]) {
      const data = inputs();
      mutate(data.get("RELIANCE")!);
      expect(scan(data).marketCurrent).toBe(false);
    }
  });
  it("does not use a forming minute or incomplete five-minute bucket", () => {
    const data = inputs(),
      p = data.get("RELIANCE")!;
    p.eligibleBars = [
      ...p.eligibleBars,
      {
        ...p.eligibleBars.at(-1)!,
        ts: Math.floor(now / 60_000) * 60_000,
        confirmedAt: null,
      },
    ];
    expect(scan(data).signals.breakout.status).toBe("warming");
    const short = inputs();
    short.set("RELIANCE", fixture("RELIANCE", 100));
    expect(scan(short).fiveMinuteContext.state).toBe("warming");
    expect(scan(short).signals.breakout.status).toBe("warming");
  });
  it("gates relative volume and failed displayed book requiring both derived and advertised spread", () => {
    const data = inputs(),
      p = data.get("RELIANCE")!;
    expect(scan(data).signals.breakout.status).toBe("enter");
    p.eligibleBars = p.eligibleBars.map((b, i) =>
      i === 109 ? { ...b, volume: 50 } : b
    );
    p.completedBar!.volume = 50;
    expect(scan(data).signals.breakout.rule).toBe("Relative-volume entry gate");
    p.eligibleBars = p.eligibleBars.map((b, i) =>
      i === 109 ? { ...b, volume: 200 } : b
    );
    p.completedBar!.volume = 200;
    for (const depth of [
      [],
      [{ bid: 103, ask: 105, bidQty: 100, askQty: 100 }],
      [{ bid: 104, ask: 104, bidQty: 100, askQty: 9 }],
      [{ bid: 104, ask: 104, bidQty: 0, askQty: 100 }],
    ]) {
      p.quote!.depth = depth;
      expect(scan(data).signals.breakout.rule).toBe(
        "Displayed-book entry gate"
      );
    }
  });
  it("risk-reducing exits survive missing VIX and failed entry volume/book", () => {
    const data = inputs(),
      p = data.get("RELIANCE")!;
    const last = p.eligibleBars.at(-1)!;
    p.eligibleBars = [
      ...p.eligibleBars.slice(0, -1),
      { ...last, open: 80, high: 80, low: 80, close: 80, volume: null },
    ];
    Object.assign(p.completedBar!, {
      open: 80,
      high: 80,
      low: 80,
      close: 80,
      volume: null,
    });
    p.quote!.depth = [];
    data.delete("INDIA VIX");
    expect(scan(data).signals.breakout.status).toBe("exit");
    p.quote!.state = "stale";
    expect(scan(data).signals.breakout.status).toBe("warming");
  });
  it("uses top ask quantity, not accumulated depth, and requires the advertised spread too", () => {
    const data = inputs(),
      p = data.get("RELIANCE")!;
    p.quote!.depth = [
      { bid: 103.99, ask: 104.01, bidQty: 100, askQty: 9 },
      { bid: 103.98, ask: 104.02, bidQty: 100, askQty: 1000 },
    ];
    expect(scan(data).book?.askShares).toBe(1009);
    expect(scan(data).signals.breakout.rule).toBe("Displayed-book entry gate");
    p.quote!.depth[0].askQty = 10;
    expect(scan(data).signals.breakout.status).toBe("enter");
    for (const spread of [null, 0, 35, 999]) {
      p.quote!.spreadBps = spread;
      expect(scan(data).signals.breakout.rule).toBe(
        "Displayed-book entry gate"
      );
    }
  });
  it("derives bearish 5m context from prices and blocks an otherwise valid 1m breakout", () => {
    const data = inputs(),
      p = data.get("RELIANCE")!;
    p.eligibleBars = p.eligibleBars.map((b, i) => {
      const close = i < 89 ? 200 - i : i === 109 ? 104 : 100;
      return { ...b, open: close, high: close, low: close, close };
    });
    const row = scan(data);
    expect(row.fiveMinuteContext.state).toBe("bearish");
    expect(row.signals.breakout.rule).toBe("Contradictory five-minute context");
  });
  it("uses the latest expected closed 5m bucket between five-minute boundaries", () => {
    const data = inputs(),
      at = now + 2 * 60_000;
    for (const [symbol, p] of data) {
      p.eligibleBars = [
        ...p.eligibleBars,
        ...[110, 111].map(i => ({
          ts: start + i * 60_000,
          open: 104,
          high: 104,
          low: 104,
          close: 104,
          volume: symbol === "NIFTY" ? null : 100,
          confirmedAt: start + (i + 1) * 60_000 + 500,
        })),
      ];
      p.quote = {
        ...p.quote!,
        exchangeAt: at - 1000,
        providerAt: at - 500,
        receivedAt: at - 100,
      };
      const last = p.eligibleBars.at(-1)!;
      p.completedBar = {
        startAt: last.ts,
        availableAt: at - 200,
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close,
        volume: last.volume,
      };
    }
    const row = scanPaperV2(data, at).get("RELIANCE")!;
    expect(row.fiveMinuteContext.closeAt).toBe(start + 110 * 60_000);
    expect(row.fiveMinuteContext.closeAt).toBe(
      row.fiveMinuteContext.expectedCloseAt
    );
    expect(row.fiveMinuteContext.state).toBe("bullish");
    expect(row.features?.closeAt).toBe(start + 112 * 60_000);
  });
});

describe("paper cockpit three-rule entry audit", () => {
  it("distinguishes eligible entry, ordinary wait and ineligible regime without changing signals", () => {
    const row = scan();
    expect(row.ruleStates).toEqual({
      trend: "enter",
      breakout: "enter",
      reversion: "wait",
    });
    // Reversion has a risk-reducing mean exit, which reads wait in the entry audit.
    expect(row.signals.reversion.status).toBe("exit");
    const data = inputs();
    data.delete("INDIA VIX");
    expect(scan(data).ruleStates).toMatchObject({
      trend: "blocked",
      breakout: "blocked",
      reversion: "wait",
    });
    expect(scan(data).signals.breakout.status).toBe("wait");
    data.get("RELIANCE")!.quote!.state = "stale";
    expect(scan(data).ruleStates).toEqual({
      trend: "warming",
      breakout: "warming",
      reversion: "warming",
    });
  });
  it("shows a valid no-cross as wait, entry gates as blocked and context warmup as warming", () => {
    const data = inputs(),
      p = data.get("RELIANCE")!;
    p.eligibleBars = p.eligibleBars.map(b => ({
      ...b,
      open: 100,
      high: 100,
      low: 100,
      close: 100,
    }));
    Object.assign(p.completedBar!, {
      open: 100,
      high: 100,
      low: 100,
      close: 100,
    });
    expect(scan(data).ruleStates.trend).toBe("wait");
    p.quote!.depth = [];
    expect(scan(data).ruleStates.trend).toBe("blocked");
    const short = inputs();
    short.set("RELIANCE", fixture("RELIANCE", 100));
    expect(scan(short).ruleStates.breakout).toBe("warming");
  });
});
