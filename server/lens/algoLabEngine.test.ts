import { describe, expect, it } from "vitest";
import type { OhlcvBar } from "../../shared/financialResearch";
import {
  ALGO_PRESETS,
  compareAlgos,
  diagnoseAndImproveAlgo,
  runAlgoBacktest,
  runMonteCarloSimulation,
} from "./algoLabEngine";
import {
  parseExternalTraderAlgo,
  parseTraderAlgoHeuristic,
} from "./algoLabService";

function makeSyntheticBars(count = 260): OhlcvBar[] {
  const bars: OhlcvBar[] = [];
  const start = Date.UTC(2025, 0, 1, 9, 15);
  let price = 1000;
  for (let i = 0; i < count; i++) {
    // Alternating multi-week trends and pullbacks to generate realistic signals
    const cycle = Math.sin(i / 14) * 14 + Math.cos(i / 29) * 10;
    const drift = i < 180 ? 1.4 : -0.6;
    const open = price;
    const close = Math.max(200, open + drift + cycle * 0.25);
    const high = Math.max(open, close) + 8 + Math.abs(Math.sin(i)) * 6;
    const low = Math.min(open, close) - 7 - Math.abs(Math.cos(i)) * 5;
    const volume = Math.round(1_200_000 * (1 + 0.6 * Math.abs(Math.sin(i / 5))));
    const at = start + i * 86_400_000;
    bars.push({
      at,
      date: new Date(at).toISOString().slice(0, 10),
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume,
    });
    price = close;
  }
  return bars;
}

describe("algoLabEngine — Algo & Strategy Testing Lab", () => {
  const bars = makeSyntheticBars(260);

  it("exposes 8 curated battle-tested trader strategy presets including tredye-noti Order Block", () => {
    expect(ALGO_PRESETS.length).toBe(8);
    expect(ALGO_PRESETS.some(p => p.id === "preset-orderblock-retest")).toBe(true);
    expect(ALGO_PRESETS.some(p => p.id === "preset-supertrend-adx")).toBe(true);
  });

  it("runs zero-lookahead causal backtest with India NSE costs, walk-forward, Monte Carlo, and sensitivity sweep", () => {
    const preset = ALGO_PRESETS[0]; // EMA 9/21 + RSI
    const res = runAlgoBacktest({
      bars,
      symbol: "RELIANCE.NS",
      displayName: "Reliance Industries",
      currency: "INR",
      interval: "1d",
      range: "1y",
      strategy: preset,
      risk: {
        initialCapital: 1_000_000,
        costModel: "INDIA_NSE_INTRADAY",
        slippageBps: 3,
      },
    });

    expect(res.barsCount).toBe(260);
    expect(res.metrics.totalTrades).toBeGreaterThan(0);
    expect(res.metrics.totalCostsPaid).toBeGreaterThan(0);
    expect(res.equityCurve.length).toBeGreaterThan(10);
    expect(res.walkForward.splitPct).toBe(70);
    expect(res.monteCarlo.runs).toBe(250);
    expect(res.sensitivity.cells.length).toBe(16);
    expect(res.sensitivity.stabilityScore).toBeGreaterThanOrEqual(0);
    // Strict causal invariant: exitAt >= entryAt for every trade
    for (const t of res.trades) {
      expect(t.exitAt).toBeGreaterThanOrEqual(t.entryAt);
    }
  });

  it("produces deterministic Monte Carlo percentiles for identical trade sequences", () => {
    const sim = runAlgoBacktest({
      bars,
      symbol: "TCS.NS",
      displayName: "TCS",
      currency: "INR",
      interval: "1d",
      range: "1y",
      strategy: ALGO_PRESETS[1],
    });
    const mcA = runMonteCarloSimulation(sim.trades, 1_000_000, 250);
    const mcB = runMonteCarloSimulation(sim.trades, 1_000_000, 250);
    expect(mcA.p50FinalEquity).toBe(mcB.p50FinalEquity);
    expect(mcA.p5FinalEquity).toBeLessThanOrEqual(mcA.p50FinalEquity);
    expect(mcA.p50FinalEquity).toBeLessThanOrEqual(mcA.p95FinalEquity);
  });

  it("compares multiple traders' algos head-to-head with ranked leaderboard and aligned equity overlay", () => {
    const arena = compareAlgos({
      bars,
      symbol: "INFY.NS",
      displayName: "Infosys",
      currency: "INR",
      interval: "1d",
      range: "1y",
      strategies: [ALGO_PRESETS[0], ALGO_PRESETS[1], ALGO_PRESETS[4]],
    });
    expect(arena.entries.length).toBe(3);
    expect(arena.entries[0].rank).toBe(1);
    expect(arena.entries[0].compositeScore).toBeGreaterThanOrEqual(
      arena.entries[1].compositeScore
    );
    expect(arena.equityOverlay.length).toBeGreaterThan(10);
    expect(arena.winnerSummary).toContain("#1");
  });

  it("diagnoses strategy weaknesses and backtests 4 concrete improved variants", () => {
    const report = diagnoseAndImproveAlgo({
      bars,
      symbol: "HDFCBANK.NS",
      interval: "1d",
      range: "1y",
      strategy: ALGO_PRESETS[0],
    });
    expect(report.findings.length).toBeGreaterThan(0);
    expect(report.variants.length).toBe(4);
    for (const v of report.variants) {
      expect(typeof v.deltaSharpe).toBe("number");
      expect(typeof v.deltaReturnPct).toBe("number");
    }
  });

  it("parses another trader's plain-English / Pine-like strategy and raw JSON into valid AlgoStrategySpec", async () => {
    const h = parseTraderAlgoHeuristic(
      "Buy when EMA(9) crosses above EMA(21) and RSI(14) > 55 and ADX > 20. Stop loss 1.5% and target 3R with trailing stop.",
      "Rohan Trader"
    );
    expect(h.strategy.author).toBe("Rohan Trader");
    expect(h.strategy.longEntry?.conditions.length).toBeGreaterThanOrEqual(3);
    expect(h.risk.stopLossType).toBe("PERCENT");
    expect(h.risk.stopLossValue).toBe(1.5);
    expect(h.risk.trailingStopAtr).toBe(2);

    const jsonSpec = JSON.stringify(ALGO_PRESETS[3]);
    const parsedJson = await parseExternalTraderAlgo({ rawText: jsonSpec });
    expect(parsedJson.parseMode).toBe("JSON");
    expect(parsedJson.strategy.name).toBe(ALGO_PRESETS[3].name);
  });
});
