import { describe, expect, it } from "vitest";
import {
  INSTRUMENTS,
  type BrokerCandle,
  type MarketSnapshot,
  type Quote,
} from "../../shared/lensMarket";
import type { Signal } from "../../shared/lensStrategy";
import {
  buildEvidence,
  computeFeatures,
  currentCandleTail,
  freshTrade,
} from "./evidence";

const start = Date.parse("2026-12-01T04:30:00Z");
const now = start + 21 * 60_000 + 900;
const symbol = "RELIANCE";
const instrument = INSTRUMENTS.find(i => i.symbol === symbol)!;
const bar = (i: number, close = 100 + i): BrokerCandle => ({
  ts: start + i * 60_000,
  open: close,
  high: close + 1,
  low: close - 1,
  close,
  volume: i === 20 ? 220 : 100,
  confirmedAt: start + (i + 1) * 60_000 + 100,
});
const series = (n: number) => Array.from({ length: n }, (_, i) => bar(i));
const q: Quote = {
  symbol,
  state: "live",
  price: 121,
  previousClose: null,
  exchangeAt: now - 100,
  providerAt: now - 80,
  receivedAt: now - 50,
  volume: 8_900,
  depth: [{ bid: 120, ask: 122, bidQty: 300, askQty: 100 }],
  spreadBps: 165,
};
const market = (quote: Quote): MarketSnapshot => ({
  serverAt: now,
  symbol: quote.symbol,
  state: quote.state,
  source: "test-only",
  detail: "test-only",
  session: "test-only",
  quotes: [quote],
  bars: [],
  eligibleBars: [],
});
const signal: Signal = {
  strategy: "trend",
  asOf: now - 900,
  status: "wait",
  rule: "test",
  reason: "test",
};
const signals = { trend: signal, breakout: signal, reversion: signal };

describe("statistical evidence from the active candle tail", () => {
  it("computes SMA-seeded EMA, Wilder RSI/ATR and volume versus the prior 20 bars", () => {
    const values = computeFeatures(series(21));
    expect(values).toMatchObject({
      sampleBars: 21,
      closeAt: now - 900,
      confirmedAt: now - 800,
      close: 120,
      ema9: 116,
      ema21: 110,
      rsi14: 100,
      latestVolume: 220,
      relativeVolume20: 2.2,
    });
    expect(values?.atr14).toBeCloseTo(2);
    expect(values?.atrBps).toBeCloseTo(10_000 / 60);
  });
  it("keeps metrics null before warm-up, for a flat RSI, or when volume is unknown", () => {
    expect(computeFeatures([])).toBeNull();
    expect(computeFeatures(series(8))).toMatchObject({
      ema9: null,
      ema21: null,
      rsi14: null,
      atr14: null,
      relativeVolume20: null,
    });
    const flat = Array.from({ length: 21 }, (_, i) => ({
      ...bar(i, 100),
      volume: i === 0 ? null : 100,
    }));
    expect(computeFeatures(flat)).toMatchObject({
      rsi14: null,
      relativeVolume20: null,
    });
    expect(
      computeFeatures(
        Array.from({ length: 21 }, (_, i) => ({
          ...bar(i, 100),
          volume: i === 20 ? 100 : 0,
        }))
      )?.relativeVolume20
    ).toBeNull();
  });
  it("breaks at gaps, excludes provisional candles, and expires exactly at its deadline", () => {
    const gapped = [
      bar(17),
      bar(19),
      bar(20),
      { ...bar(21), confirmedAt: null },
    ];
    const result = currentCandleTail(gapped, now);
    expect(result.current.map(x => x.ts)).toEqual([bar(19).ts, bar(20).ts]);
    expect(result.validUntil).toBe(now - 900 + 120_000);
    expect(currentCandleTail(gapped, result.validUntil!).current).toEqual([]);
  });
  it("records observable depth only and never returns a predictive probability", () => {
    const result = buildEvidence(market(q), instrument, signals, series(21));
    expect(result).toMatchObject({
      qualifiedInputs: 6,
      applicableInputs: 6,
      calibratedProbability: null,
      price: 121,
      trade: { providerToReceiptMs: 30, tradeToReceiptMs: 50 },
      book: { midpoint: 121, bidShares: 300, askShares: 100, imbalancePct: 50 },
    });
    expect(
      buildEvidence(
        market({ ...q, volume: null }),
        instrument,
        signals,
        series(21)
      ).qualifiedInputs
    ).toBe(5);
    const support = INSTRUMENTS[0];
    const index = market({ ...q, symbol: support.symbol });
    expect(buildEvidence(index, support, signals, series(21))).toMatchObject({
      qualifiedInputs: 1,
      applicableInputs: 1,
      book: null,
      cumulativeVolume: null,
      features: null,
      signals: null,
    });
  });
  it("preserves fresh price, provider volume and studies without a displayed book", () => {
    const quote = { ...q, depth: [], spreadBps: null };
    expect(
      buildEvidence(market(quote), instrument, signals, series(21))
    ).toMatchObject({
      state: "live",
      price: q.price,
      trade: { lastTradeAt: q.exchangeAt },
      cumulativeVolume: q.volume,
      book: null,
      features: { close: 120, latestVolume: 220 },
      signals,
      qualifiedInputs: 5,
      applicableInputs: 6,
      calibratedProbability: null,
    });
  });
  it("fails closed for impossible or exactly expired quote clocks", () => {
    for (const quote of [
      { ...q, exchangeAt: now - 15_000 },
      { ...q, providerAt: now + 1 },
      { ...q, receivedAt: q.providerAt! - 1 },
      { ...q, exchangeAt: q.providerAt! + 1 },
      { ...q, price: null },
    ]) {
      expect(freshTrade(symbol, quote, now)).toBeNull();
      expect(
        buildEvidence(market(quote), instrument, signals, series(21))
      ).toMatchObject({
        price: null,
        trade: null,
        features: null,
        book: null,
        signals: null,
        validUntil: null,
        qualifiedInputs: 0,
      });
    }
  });
});
