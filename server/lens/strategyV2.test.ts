import { describe, expect, it } from "vitest";
import type { Candle } from "../../shared/lensMarket";
import {
  classifyRegimeV2,
  evaluateSignal,
  evaluateSignalV2,
  seededEmaV2,
  STRATEGY_RULESET_VERSION,
  STRATEGY_RULESET_VERSION_V2,
  type SignalContextV2,
} from "../../shared/lensStrategy";

const bars = (last = 110): Candle[] =>
  Array.from({ length: 25 }, (_, i) => ({
    ts: 1_800_000_000_000 + i * 60_000,
    open: i === 24 ? last : 100,
    high: i === 24 ? last : 100,
    low: i === 24 ? last : 100,
    close: i === 24 ? last : 100,
    volume: 100,
  }));
const context = (): SignalContextV2 => ({
  marketCurrent: true,
  epochQualified: true,
  relativeVolume20: 1,
  book: { spreadBps: 34.99, bidShares: 10, askShares: 10 },
  regime: {
    state: "trend",
    niftyEma9: 101,
    niftyEma21: 100,
    separationBps: 100,
    niftyCloseAt: 100,
    niftyConfirmedAt: 101,
    vix: 15,
    vixTradeAt: 102,
    reason: "fixture",
  },
  fiveMinuteContext: {
    state: "bullish",
    sampleBars: 21,
    closeAt: 100,
    expectedCloseAt: 100,
    ema9: 101,
    ema21: 100,
  },
});

describe("additive nse-rules/2", () => {
  it("keeps v1 identity and outcomes separate", () => {
    expect(STRATEGY_RULESET_VERSION).toBe("nse-rules/1");
    expect(STRATEGY_RULESET_VERSION_V2).toBe("nse-rules/2");
    expect(evaluateSignal(bars(), "breakout").status).toBe("enter");
    const c = context();
    c.regime.state = "unknown";
    expect(evaluateSignalV2(bars(), "breakout", c).status).toBe("wait");
    expect(evaluateSignal(bars(), "breakout").status).toBe("enter");
  });
  it("uses SMA-seeded EMA and documented regime thresholds", () => {
    expect(seededEmaV2([1, 2, 3, 4, 5, 6, 7, 8, 9], 9)).toBe(5);
    expect(seededEmaV2([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 9)).toBe(6);
    const input = {
      niftyEma9: 100.2,
      niftyEma21: 100,
      niftyCloseAt: 100,
      niftyConfirmedAt: 101,
      vix: 20,
      vixTradeAt: 102,
    };
    expect(classifyRegimeV2(input).state).toBe("trend");
    expect(classifyRegimeV2({ ...input, niftyEma9: 100 }).state).toBe("range");
    expect(classifyRegimeV2({ ...input, vix: 20.01 }).state).toBe("high-vol");
    expect(classifyRegimeV2({ ...input, niftyEma21: null }).state).toBe(
      "unknown"
    );
  });
  it.each(["unknown", "high-vol", "range"] as const)(
    "blocks trend/breakout in %s",
    state => {
      const c = context();
      c.regime.state = state;
      expect(evaluateSignalV2(bars(), "breakout", c).status).toBe("wait");
    }
  );
  it("allows reversion only in range", () => {
    const c = context();
    expect(evaluateSignalV2(bars(80), "reversion", c).status).toBe("wait");
    c.regime.state = "range";
    expect(evaluateSignalV2(bars(80), "reversion", c).status).toBe("enter");
  });
  it.each([null, 0, 0.99, NaN])(
    "blocks missing or sub-one relative volume %s",
    value => {
      const c = context();
      c.relativeVolume20 = value;
      expect(evaluateSignalV2(bars(), "breakout", c).rule).toBe(
        "Relative-volume entry gate"
      );
    }
  );
  it("requires usable book and one whole share under 10% participation", () => {
    const c = context();
    for (const book of [
      null,
      { spreadBps: 0, bidShares: 10, askShares: 10 },
      { spreadBps: 35, bidShares: 10, askShares: 10 },
      { spreadBps: 35.01, bidShares: 10, askShares: 10 },
      { spreadBps: 1, bidShares: 0, askShares: 10 },
      { spreadBps: 1, bidShares: 10, askShares: 9 },
    ]) {
      c.book = book;
      expect(evaluateSignalV2(bars(), "breakout", c).rule).toBe(
        "Displayed-book entry gate"
      );
    }
    c.book = { spreadBps: 34.99, bidShares: 10, askShares: 10 };
    expect(evaluateSignalV2(bars(), "breakout", c).status).toBe("enter");
  });
  it("warms before sufficient closed 5m context, blocks bearish but permits neutral", () => {
    const c = context();
    c.fiveMinuteContext.sampleBars = 20;
    expect(evaluateSignalV2(bars(), "breakout", c).status).toBe("warming");
    c.fiveMinuteContext.sampleBars = 21;
    c.fiveMinuteContext.state = "bearish";
    expect(evaluateSignalV2(bars(), "breakout", c).status).toBe("wait");
    c.fiveMinuteContext.state = "neutral";
    c.fiveMinuteContext.ema9 = 100;
    expect(evaluateSignalV2(bars(), "breakout", c).status).toBe("enter");
  });
  it("risk-reducing exits ignore entry-only context, but never stale market evidence", () => {
    const c = context();
    c.regime.state = "unknown";
    c.relativeVolume20 = null;
    c.book = null;
    c.fiveMinuteContext.state = "warming";
    expect(evaluateSignalV2(bars(80), "breakout", c).status).toBe("exit");
    c.marketCurrent = false;
    expect(evaluateSignalV2(bars(80), "breakout", c).status).toBe("warming");
    c.marketCurrent = true;
    c.epochQualified = false;
    expect(evaluateSignalV2(bars(80), "breakout", c).status).toBe("warming");
  });
});
