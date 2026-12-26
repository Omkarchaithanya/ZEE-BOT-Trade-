import { describe, expect, it } from "vitest";
import type { OhlcvBar } from "../../shared/financialResearch";
import {
  buildChartOverlaySeries,
  computeAtrSeries,
  computeBollingerSeries,
  computeEmaSeries,
  computeMacdSeries,
  computeQuantTechnicals,
  computeRsiSeries,
  computeSmaSeries,
  computeVwapSeries,
} from "./quantMetrics";

function makeTrendBars(count: number, startPrice = 100, step = 1): OhlcvBar[] {
  const baseAt = Date.UTC(2025, 0, 1);
  return Array.from({ length: count }, (_, i) => {
    const close = startPrice + i * step;
    return {
      at: baseAt + i * 86_400_000,
      date: new Date(baseAt + i * 86_400_000).toISOString().slice(0, 10),
      open: close - 0.5,
      high: close + 2,
      low: close - 2,
      close,
      volume: 1_000_000 + i * 10_000,
    };
  });
}

describe("quantMetrics deterministic engine", () => {
  it("computes exact SMA and EMA values", () => {
    const vals = [10, 11, 12, 13, 14];
    expect(computeSmaSeries(vals, 3)).toEqual([null, null, 11, 12, 13]);
    const ema = computeEmaSeries(vals, 3);
    expect(ema[0]).toBeNull();
    expect(ema[1]).toBeNull();
    expect(ema[2]).toBeCloseTo(11, 6);
    expect(ema[3]).toBeCloseTo(12, 6);
    expect(ema[4]).toBeCloseTo(13, 6);
  });

  it("computes Wilder RSI approaching 100 on monotonic uptrend and 0 on downtrend", () => {
    const up = Array.from({ length: 30 }, (_, i) => 100 + i * 2);
    const down = Array.from({ length: 30 }, (_, i) => 200 - i * 2);
    const rsiUp = computeRsiSeries(up, 14);
    const rsiDown = computeRsiSeries(down, 14);
    expect(rsiUp[29]).toBeCloseTo(100, 4);
    expect(rsiDown[29]).toBeCloseTo(0, 4);
  });

  it("computes MACD, Bollinger Bands, ATR, and VWAP cleanly on 220 bars", () => {
    const bars = makeTrendBars(220, 1000, 2);
    const closes = bars.map(b => b.close);
    const macd = computeMacdSeries(closes);
    const bb = computeBollingerSeries(closes, 20, 2);
    const atr = computeAtrSeries(bars, 14);
    const vwap = computeVwapSeries(bars);

    expect(macd.line[219]).toBeGreaterThan(0);
    expect(bb.upper[219]!).toBeGreaterThan(bb.middle[219]!);
    expect(bb.middle[219]!).toBeGreaterThan(bb.lower[219]!);
    expect(atr[219]).toBeCloseTo(4, 1);
    expect(vwap[219]).toBeGreaterThan(1000);
  });

  it("computes bullish composite bias on sustained uptrend and bearish on downtrend", () => {
    const upBars = makeTrendBars(220, 1000, 1.5);
    const downBars = makeTrendBars(220, 2000, -1.5);

    const upTech = computeQuantTechnicals(upBars);
    const downTech = computeQuantTechnicals(downBars);

    expect(upTech.bias).toBe("bullish");
    expect(upTech.biasScore).toBeGreaterThanOrEqual(40);
    expect(upTech.ema200).not.toBeNull();
    expect(upTech.trendAlignment).toBe("bullish");
    expect(upTech.pivots.resistance1!).toBeGreaterThan(upTech.pivots.support1!);

    expect(downTech.bias).toBe("bearish");
    expect(downTech.biasScore).toBeLessThanOrEqual(-40);
    expect(downTech.maxDrawdownPct!).toBeLessThan(-10);
  });

  it("builds overlay series aligned 1:1 with input bars", () => {
    const bars = makeTrendBars(60, 500, 1);
    const overlays = buildChartOverlaySeries(bars);
    expect(overlays).toHaveLength(60);
    expect(overlays[59].ema9).not.toBeNull();
    expect(overlays[59].ema50).not.toBeNull();
    expect(overlays[59].ema200).toBeNull();
    expect(overlays[59].bbUpper).not.toBeNull();
  });

  it("handles empty bars safely without NaN", () => {
    const res = computeQuantTechnicals([], { livePrice: 1250, previousClose: 1200 });
    expect(res.lastPrice).toBe(1250);
    expect(res.change).toBe(50);
    expect(res.bias).toBe("neutral");
    expect(res.barCount).toBe(0);
  });
});
