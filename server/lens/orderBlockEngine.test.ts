import { describe, expect, it } from "vitest";
import {
  buildTapeFlowProfile,
  classifyBuildup,
  compareOrderBlockCandidates,
  computeOBDistance,
  computeSetupScore,
  detectOrderBlocks,
  evaluateConfluence,
  evaluateOrderFlowAlerts,
  getNseMarketStatus,
  isSocketSilent,
  locateActionableOB,
  runCausalOrderBlockBacktest,
  scoreAndRankUniverse,
  scoreOBQuality,
  tradeAgeSec,
  type CandleTuple,
} from "./orderBlockEngine";
import { getFnoUniverse } from "./orderBlockService";

function makeBullishImpulseSession(startTs = 1766720700): CandleTuple[] {
  // 25 5-minute candles with a clear down base candle at index 10 followed by strong bullish impulse
  const bars: CandleTuple[] = [];
  let price = 1000;
  for (let i = 0; i < 25; i++) {
    const t = startTs + i * 300;
    if (i < 10) {
      const o = price;
      const c = price + (i % 2 === 0 ? 1 : -0.8);
      bars.push([t, o, Math.max(o, c) + 1.5, Math.min(o, c) - 1.5, c, 12000]);
      price = c;
    } else if (i === 10) {
      // Base down candle (Order Block candidate)
      bars.push([t, 1003, 1004, 999, 1000, 28000]);
      price = 1000;
    } else if (i === 11) {
      // Strong impulse breaking prior 7-candle high by > 1.8x avg range
      bars.push([t, 1000, 1014, 999.8, 1013, 65000]);
      price = 1013;
    } else if (i === 12) {
      bars.push([t, 1013, 1018, 1011, 1016, 42000]);
      price = 1016;
    } else if (i === 16) {
      // Clean pullback retesting top of OB (1004) without closing below 999
      bars.push([t, 1007, 1008, 1003.2, 1006, 30000]);
      price = 1006;
    } else if (i > 16) {
      // Continuation toward 1.5R / 2R target
      const o = price;
      const c = price + 2.4;
      bars.push([t, o, c + 1, o - 0.5, c, 24000]);
      price = c;
    } else {
      const o = price;
      const c = price - 2;
      bars.push([t, o, o + 0.8, c - 0.8, c, 18000]);
      price = c;
    }
  }
  return bars;
}

describe("orderBlockEngine (tredye-noti integration)", () => {
  it("loads the bundled 220-stock NSE F&O sector directory", () => {
    const uni = getFnoUniverse();
    expect(uni.total).toBeGreaterThanOrEqual(200);
    expect(uni.sectors).toContain("Bank");
    expect(uni.sectors).toContain("IT");
    expect(uni.entries.some(e => e.symbol === "RELIANCE")).toBe(true);
  });

  it("detects causal Bullish Order Blocks with trailing ATR and computes distance", () => {
    const bars = makeBullishImpulseSession();
    const obs = detectOrderBlocks(bars);
    expect(obs.length).toBeGreaterThan(0);
    const bull = obs.find(o => o.bull);
    expect(bull).toBeDefined();
    expect(bull!.bot).toBe(999);
    expect(bull!.top).toBe(1004);
    expect(bull!.str).toBeGreaterThanOrEqual(1.8);
    expect(bull!.invalidated).toBe(false);
    expect(computeOBDistance(1002, bull!)).toBe(0);
    expect(computeOBDistance(1014, bull!)).toBeGreaterThan(0.9);
  });

  it("applies backtested OB_RULES quality penalties for staleness, extreme impulse, VWAP & post-14:30", () => {
    const lateIstMs = Date.UTC(2026, 11, 28, 9, 15, 0); // 14:45 IST
    const scored = scoreOBQuality(
      { top: 1010, bot: 1000, str: 8.5, bull: true },
      { atr: 8, ageBars: 65, ltp: 1005, vwap: 1020, nowMs: lateIstMs }
    );
    expect(scored.notes).toContain("stale");
    expect(scored.notes).toContain("extreme impulse");
    expect(scored.notes).toContain("against VWAP");
    expect(scored.notes).toContain("after 14:30");
    expect(scored.quality).toBe(10); // 100 - 25 - 35 - 15 - 15 = 10
  });

  it("builds Volume-at-Price profile with POC, 70% Value Area, VWAP, CVD and Buy%", () => {
    const bars = makeBullishImpulseSession();
    const prof = buildTapeFlowProfile(bars, { bins: 20 });
    expect(prof).not.toBeNull();
    expect(prof!.bins).toHaveLength(20);
    expect(prof!.bins.filter((b: { isPoc: boolean }) => b.isPoc)).toHaveLength(1);
    expect(prof!.vah).toBeGreaterThanOrEqual(prof!.poc);
    expect(prof!.val).toBeLessThanOrEqual(prof!.poc);
    expect(prof!.vwap).toBeGreaterThan(990);
    expect(prof!.cvd).toBeGreaterThan(0);
    expect(prof!.buyPct!).toBeGreaterThan(50);
  });

  it("evaluates 5-signal confluence with neutral bands and ranks universe by P90 strength & setup score", () => {
    const flatConf = evaluateConfluence({
      symbol: "FLAT",
      ltp: 1000,
      chg_pct: 0,
      vwap: 1000.1, // within 0.03% neutral band
      poc: 999.9,
      buy_pct: 50.4, // within 1pt neutral band
      cvd: 5,
      volume: 100000, // 5 <= 100 neutral band
      imb: 1.5, // within ±2% neutral band (values <=1 normalize as fractions)
    });
    expect(flatConf.side).toBe("FLAT");
    expect(flatConf.neutral).toBeGreaterThanOrEqual(4);

    const { bySymbol, sectors } = scoreAndRankUniverse([
      {
        symbol: "RELIANCE",
        sector: "Oil & gas",
        ltp: 1320,
        chg_pct: 2.8,
        vwap: 1300,
        poc: 1305,
        buy_pct: 68,
        cvd: 450000,
        volume: 1200000,
        imb: 24,
      },
      {
        symbol: "INFY",
        sector: "IT",
        ltp: 1480,
        chg_pct: -2.1,
        vwap: 1505,
        poc: 1500,
        buy_pct: 31,
        cvd: -320000,
        volume: 950000,
        imb: -22,
      },
    ]);

    expect(bySymbol.RELIANCE.side).toBe("BULL");
    expect(bySymbol.RELIANCE.agree).toBe(5);
    expect(bySymbol.RELIANCE.strengthScore).toBeGreaterThan(80);
    expect(bySymbol.INFY.side).toBe("BEAR");
    expect(bySymbol.INFY.agree).toBe(5);
    expect(sectors.length).toBe(2);
  });

  it("classifies 4-quadrant OI buildup and downgrades post-14:30 IN_ZONE alerts", () => {
    expect(classifyBuildup(1.5, 4.2)).toBe("LONG BUILD-UP");
    expect(classifyBuildup(-1.5, 4.2)).toBe("SHORT BUILD-UP");
    expect(classifyBuildup(1.5, -3.1)).toBe("SHORT COVERING");
    expect(classifyBuildup(-1.5, -3.1)).toBe("LONG UNWINDING");

    const bars = makeBullishImpulseSession();
    const lateIstMs = Date.UTC(2026, 11, 28, 9, 20, 0); // 14:50 IST
    const obLoc = locateActionableOB({
      ltp: 1002,
      candles: bars,
      flowSide: "BULL",
      vwap: 1001,
      poc: 1000,
      nowMs: lateIstMs,
    });
    expect(obLoc.primaryOB?.status).toBe("IN_ZONE");
    expect(obLoc.referencePlan?.invalidation).toBeLessThan(999);

    const mockCand = {
      symbol: "RELIANCE",
      yahooSymbol: "RELIANCE.NS",
      name: "Reliance Industries",
      sector: "Oil & gas",
      currency: "INR",
      ltp: 1002,
      previousClose: 990,
      chgPct: 1.21,
      vwap: 1001,
      poc: 1000,
      vah: 1015,
      val: 998,
      cvd: 100000,
      buyPct: 64,
      volume: 400000,
      rupeeFlowCr: 10.02,
      atr: obLoc.atr,
      buildup: "LONG BUILD-UP" as const,
      buildupSource: "PRICE_CVD_INFERRED" as const,
      flow: {
        symbol: "RELIANCE",
        side: "BULL" as const,
        bull: 5,
        bear: 0,
        neutral: 0,
        n: 5,
        agree: 5,
        score: 5,
        strengthScore: 88,
        rupeeFlowCr: 10.02,
        imb: null,
        checks: [],
        rank: 1,
        chgRank: 1,
        tag: "BULLISH #1",
      },
      setupScore: 80,
      primaryOB: obLoc.primaryOB,
      bestBullOB: obLoc.bestBullOB,
      bestBearOB: obLoc.bestBearOB,
      allOBs: obLoc.allOBs,
      referencePlan: obLoc.referencePlan,
      profileBins: [],
      eventRisk: false,
      surge10Pct: false,
      sessionDate: "2026-12-28",
      barCount: bars.length,
    };
    expect(computeSetupScore(mockCand, true)).toBeGreaterThan(60);
    expect(compareOrderBlockCandidates(mockCand, mockCand, true, "SETUP_SCORE")).toBe(0);

    const alerts = evaluateOrderFlowAlerts([mockCand], { nowMs: lateIstMs });
    expect(alerts[0].type).toBe("IN_ZONE");
    // Downgraded from HIGH -> MEDIUM due to post-14:30 caution note
    expect(alerts[0].priority).toBe("MEDIUM");
    expect(alerts[0].cautionNotes).toContain("after 14:30");
  });

  it("runs causal Order-Block retest backtest with conservative fills and control comparison", () => {
    const bars = makeBullishImpulseSession();
    const bt = runCausalOrderBlockBacktest({
      symbol: "RELIANCE",
      yahooSymbol: "RELIANCE.NS",
      sessions: [{ date: "2026-12-28", bars }],
      zoneKind: "wick",
      stopKind: "atr50",
      costPct: 0.05,
    });
    expect(bt.totalTrades).toBeGreaterThanOrEqual(1);
    expect(bt.summary.grossR15).not.toBeNull();
    expect(bt.summary.netR15!).toBeLessThanOrEqual(bt.summary.grossR15!);
  });

  it("evaluates NSE IST market status, 2026 holidays, and silent-socket feed health", () => {
    const republicDay = getNseMarketStatus(new Date("2026-01-26T06:00:00.000Z")); // 11:30 IST
    expect(republicDay.phase).toBe("HOLIDAY");
    expect(republicDay.open).toBe(false);

    const liveSession = getNseMarketStatus(new Date("2026-12-28T05:30:00.000Z")); // Mon 11:00 IST
    expect(liveSession.phase).toBe("LIVE");
    expect(liveSession.open).toBe(true);

    const nowMs = Date.parse("2026-12-28T05:30:00.000Z");
    expect(tradeAgeSec(nowMs - 180_000, nowMs, true)).toBe(180);
    expect(
      isSocketSilent({
        marketOpen: true,
        connected: true,
        nowMs,
        openedMs: nowMs - 60_000,
        activeStocks: 2,
        subscribed: 218,
      })
    ).toBe(true);
  });
});
