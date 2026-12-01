import {
  EVIDENCE_VERSION,
  FEATURE_MAX_AFTER_CLOSE_MS,
  type EvidenceBook,
  type EvidenceSummary,
  type MarketFeatures,
  type TradeEvidence,
} from "../../shared/lensEvidence";
import { LIVE_QUOTE_MAX_AGE_MS } from "../../shared/lensLimits";
import {
  completedCandles,
  isRegularMarketWindow,
  type BrokerCandle,
  type Candle,
  type Instrument,
  type MarketSnapshot,
  type Quote,
} from "../../shared/lensMarket";
import type { Signal, StrategyId } from "../../shared/lensStrategy";

const positive = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;
const shareCount = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** Same SMA seed and recurrence as the deterministic EMA trading rule. */
function ema(bars: readonly Candle[], period: number): number | null {
  if (bars.length < period) return null;
  let value = mean(bars.slice(0, period).map(bar => bar.close));
  for (const { close } of bars.slice(period))
    value += (close - value) * (2 / (period + 1));
  return value;
}

/** High–low range is separate from Wilder ATR and used only for allocation. */
export function meanRangeBps(bars: readonly Candle[]): number | null {
  if (bars.length < 10) return null;
  const value = mean(
    bars.slice(-10).map(bar => ((bar.high - bar.low) / bar.close) * 10_000)
  );
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function currentCandleTail(bars: readonly BrokerCandle[], now: number) {
  const completed = completedCandles(bars, now);
  let start = completed.length ? completed.length - 1 : 0;
  while (start > 0 && completed[start].ts - completed[start - 1].ts === 60_000)
    start--;
  const tail = completed.slice(start);
  const latest = tail.at(-1);
  const validUntil = latest
    ? latest.ts + 60_000 + FEATURE_MAX_AFTER_CLOSE_MS
    : null;
  return {
    completed,
    tail,
    current: validUntil !== null && now < validUntil ? tail : [],
    validUntil: validUntil !== null && now < validUntil ? validUntil : null,
  };
}

/** Server-calculated features use only a contiguous stream-qualified completed tail. */
export function computeFeatures(
  bars: readonly BrokerCandle[]
): MarketFeatures | null {
  const latest = bars.at(-1);
  if (!latest || latest.confirmedAt === null) return null;
  const period = 14;
  let gain = 0;
  let loss = 0;
  let tr = 0;
  for (let i = 1; i < bars.length; i++) {
    const { close, high, low } = bars[i];
    const prev = bars[i - 1].close;
    const candidates = [
      Math.max(0, close - prev),
      Math.max(0, prev - close),
      Math.max(high - low, Math.abs(high - prev), Math.abs(low - prev)),
    ];
    [gain, loss, tr] = [gain, loss, tr].map((value, j) =>
      i <= period
        ? value + candidates[j] / period
        : (value * (period - 1) + candidates[j]) / period
    );
  }
  const atr14 = bars.length > period ? tr : null;
  const rsi14 =
    bars.length <= period || gain + loss === 0
      ? null
      : (100 * gain) / (gain + loss);
  const latestVolume = shareCount(latest.volume) ? latest.volume : null;
  const priorVolume = bars.slice(-21, -1).map(bar => bar.volume);
  const baseVolume =
    priorVolume.length === 20 && priorVolume.every(shareCount)
      ? mean(priorVolume)
      : null;
  return {
    sampleBars: bars.length,
    closeAt: latest.ts + 60_000,
    confirmedAt: latest.confirmedAt,
    close: latest.close,
    ema9: ema(bars, 9),
    ema21: ema(bars, 21),
    rsi14,
    atr14,
    atrBps: atr14 === null ? null : (atr14 / latest.close) * 10_000,
    latestVolume,
    relativeVolume20:
      latestVolume !== null && positive(baseVolume)
        ? latestVolume / baseVolume
        : null,
    meanRangeBps10: meanRangeBps(bars),
  };
}

export function freshTrade(
  symbol: string,
  quote: Quote | undefined,
  now: number
): TradeEvidence | null {
  if (
    quote?.symbol !== symbol ||
    quote.state !== "live" ||
    !positive(quote.price)
  )
    return null;
  const { exchangeAt, providerAt, receivedAt } = quote;
  if (
    exchangeAt === null ||
    providerAt === null ||
    receivedAt === null ||
    exchangeAt > providerAt ||
    providerAt > receivedAt ||
    ![exchangeAt, providerAt, receivedAt].every(
      at =>
        Number.isSafeInteger(at) &&
        at > 0 &&
        at <= now &&
        now - at < LIVE_QUOTE_MAX_AGE_MS
    )
  )
    return null;
  return {
    lastTradeAt: exchangeAt,
    packetAt: providerAt,
    receiptAt: receivedAt,
    // Clock deltas, not measured wire/venue latency or a trade-specific receipt.
    providerToReceiptMs: receivedAt - providerAt,
    tradeToReceiptMs: receivedAt - exchangeAt,
  };
}

function visibleBook(quote: Quote): EvidenceBook | null {
  const { depth } = quote;
  if (!depth.length || depth.length > 5) return null;
  let bidShares = 0;
  let askShares = 0;
  let previousBid = Infinity;
  let previousAsk = 0;
  for (const { bid, ask, bidQty, askQty } of depth) {
    if (
      !positive(bid) ||
      !positive(ask) ||
      bid > ask ||
      bid > previousBid ||
      ask < previousAsk ||
      !shareCount(bidQty) ||
      !shareCount(askQty) ||
      !bidQty ||
      !askQty
    )
      return null;
    bidShares += bidQty;
    askShares += askQty;
    previousBid = bid;
    previousAsk = ask;
  }
  if (!Number.isSafeInteger(bidShares + askShares)) return null;
  const { bid, ask } = depth[0];
  const midpoint = bid! + (ask! - bid!) / 2;
  return {
    levels: depth.map(level => ({ ...level })),
    midpoint,
    spreadBps: ((ask! - bid!) / midpoint) * 10_000,
    imbalancePct: (100 * (bidShares - askShares)) / (bidShares + askShares),
    bidShares,
    askShares,
  };
}

export function buildEvidence(
  snapshot: MarketSnapshot,
  instrument: Instrument | undefined,
  signals: Record<StrategyId, Signal>,
  bars: readonly BrokerCandle[]
): EvidenceSummary {
  const equity = instrument?.kind === "equity";
  const q = snapshot.quotes.find(row => row.symbol === instrument?.symbol);
  const trade =
    instrument &&
    snapshot.symbol === instrument.symbol &&
    snapshot.state === "live" &&
    isRegularMarketWindow(instrument, snapshot.serverAt)
      ? freshTrade(instrument.symbol, q, snapshot.serverAt)
      : null;
  const cumulativeVolume =
    trade && equity && shareCount(q?.volume) ? q.volume : null;
  const features = trade && equity ? computeFeatures(bars) : null;
  const book = trade && equity ? visibleBook(q!) : null;
  const indicatorSet = Boolean(
    features &&
      features.ema9 !== null &&
      features.ema21 !== null &&
      features.rsi14 !== null &&
      features.atr14 !== null
  );
  const qualifiedInputs = [
    trade !== null,
    cumulativeVolume !== null,
    book !== null,
    features !== null,
    indicatorSet,
    features?.relativeVolume20 != null,
  ].filter(Boolean).length;
  return {
    version: EVIDENCE_VERSION,
    symbol: snapshot.symbol,
    currency: equity ? "INR" : null,
    venue: "NSE",
    state: snapshot.state === "live" && !trade ? "stale" : snapshot.state,
    source: snapshot.source,
    detail: snapshot.detail,
    validUntil: trade ? trade.lastTradeAt + LIVE_QUOTE_MAX_AGE_MS : null,
    price: trade ? q!.price : null,
    cumulativeVolume,
    trade,
    features,
    book,
    signals: trade && equity ? signals : null,
    qualifiedInputs,
    applicableInputs: equity ? 6 : instrument ? 1 : 0,
    calibratedProbability: null,
  };
}
