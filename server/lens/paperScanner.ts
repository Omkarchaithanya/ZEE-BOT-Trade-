import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import { aggregateClosedCandles } from "../../shared/lensCandles";
import type { EvidenceBook, MarketFeatures } from "../../shared/lensEvidence";
import { LIVE_QUOTE_MAX_AGE_MS } from "../../shared/lensLimits";
import type { PaperRuleStates } from "../../shared/lensPaperCockpit";
import {
  INSTRUMENTS,
  isRegularMarketWindow,
  istDate,
  type BrokerCandle,
  type Quote,
} from "../../shared/lensMarket";
import {
  classifyRegimeV2,
  evaluateSignalV2Audit,
  seededEmaV2,
  STRATEGIES,
  type FiveMinuteContextV2,
  type RegimeContextV2,
  type Signal,
  type StrategyId,
} from "../../shared/lensStrategy";
import type { TraderScanEvidence } from "../../shared/traderPlaybook";
import { computeFeatures, freshTrade } from "./evidence";

export type PaperCompletedBar = {
  startAt: number;
  availableAt: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
};
/** Caller must supply analysis-only active-epoch buffers, never chart/replay history. */
export type PaperScanInput = {
  quote?: Quote;
  eligibleBars: readonly BrokerCandle[];
  streamEpoch: string | null;
  epochStartedAt?: number;
  completedBar?: PaperCompletedBar | null;
};
export type PaperScanRow = {
  quote: Quote | undefined;
  signals: Record<StrategyId, Signal>;
  ruleStates: PaperRuleStates;
  traderEvidence: Record<StrategyId, TraderScanEvidence>;
  regime: RegimeContextV2;
  fiveMinuteContext: FiveMinuteContextV2;
  streamEpoch: string | null;
  features: MarketFeatures | null;
  confirmedAt: number | null;
  completedBar: PaperCompletedBar | null;
  book: EvidenceBook | null;
  expectedCloseAt: number;
  marketCurrent: boolean;
  epochQualified: boolean;
};
const MINUTE = 60_000;
const positive = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;
const shares = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** Same displayed-book validation as evidence.ts; quote.spreadBps is not trusted. */
function qualifiedBook(q: Quote | undefined): EvidenceBook | null {
  if (
    !q ||
    !q.depth.length ||
    q.depth.length > 5 ||
    !positive(q.spreadBps) ||
    q.spreadBps >= 35
  )
    return null;
  let bidShares = 0,
    askShares = 0,
    previousBid = Infinity,
    previousAsk = 0;
  for (const level of q.depth) {
    const { bid, ask, bidQty, askQty } = level;
    if (
      !positive(bid) ||
      !positive(ask) ||
      bid > ask ||
      bid > previousBid ||
      ask < previousAsk ||
      !shares(bidQty) ||
      !bidQty ||
      !shares(askQty) ||
      !askQty
    )
      return null;
    bidShares += bidQty;
    askShares += askQty;
    previousBid = bid;
    previousAsk = ask;
  }
  if (!Number.isSafeInteger(bidShares + askShares)) return null;
  const bid = q.depth[0].bid!,
    ask = q.depth[0].ask!;
  if (
    bid >= ask ||
    !Number.isSafeInteger(Math.ceil(ask * 100)) ||
    Math.floor(bid * 100) <= 0
  )
    return null;
  const midpoint = bid + (ask - bid) / 2;
  if (((ask - bid) / midpoint) * 10_000 >= 35) return null;
  return {
    levels: q.depth.map(level => ({ ...level })),
    midpoint,
    spreadBps: ((ask - bid) / midpoint) * 10_000,
    imbalancePct: (100 * (bidShares - askShares)) / (bidShares + askShares),
    bidShares,
    askShares,
  };
}

export function qualifiedPaperTail(
  symbol: string,
  input: PaperScanInput | undefined,
  now: number
) {
  const fail = (reason: string) => ({
    bars: [] as BrokerCandle[],
    current: false,
    reason,
  });
  const instrument = INSTRUMENTS.find(i => i.symbol === symbol);
  const q = input?.quote;
  const trade = freshTrade(symbol, q, now);
  if (!instrument || !isRegularMarketWindow(instrument, now) || !trade)
    return fail(
      "Fresh ordered same-session market clocks in the regular market window are required."
    );
  if (!input?.streamEpoch?.trim())
    return fail("Current stream epoch is missing.");
  const expectedClose = Math.floor(now / MINUTE) * MINUTE;
  if (
    istDate(trade.lastTradeAt) !== istDate(now) ||
    trade.lastTradeAt < expectedClose
  )
    return fail(
      "The latest trade must plausibly follow the expected completed minute close."
    );
  const epochTimestamp = /^\d+:(\d+)$/.exec(input.streamEpoch)?.[1];
  const epochStart =
    input.epochStartedAt ??
    (epochTimestamp === undefined ? null : Number(epochTimestamp));
  if (
    epochStart !== null &&
    (!Number.isSafeInteger(epochStart) || epochStart <= 0 || epochStart > now)
  )
    return fail("Invalid stream epoch boundary.");
  const bars = input.eligibleBars;
  let previous = -Infinity;
  for (const bar of bars) {
    if (
      !Number.isSafeInteger(bar.ts) ||
      bar.ts % MINUTE !== 0 ||
      bar.ts <= previous ||
      istDate(bar.ts) !== istDate(now) ||
      !isRegularMarketWindow(instrument, bar.ts) ||
      (epochStart !== null && bar.ts < epochStart) ||
      ![bar.open, bar.high, bar.low, bar.close].every(positive) ||
      bar.low > Math.min(bar.open, bar.close) ||
      bar.high < Math.max(bar.open, bar.close) ||
      bar.low > bar.high ||
      (bar.volume !== null && !shares(bar.volume)) ||
      bar.confirmedAt === null ||
      !Number.isSafeInteger(bar.confirmedAt) ||
      bar.confirmedAt < bar.ts + MINUTE ||
      bar.confirmedAt > trade.packetAt ||
      bar.ts + MINUTE > expectedClose
    )
      return fail(
        "Incompatible eligible buffer: require ordered valid same-session completed bars inside the current epoch and provider clock."
      );
    previous = bar.ts;
  }
  const latest = bars.at(-1),
    provenance = input.completedBar;
  if (!latest || latest.ts + MINUTE !== expectedClose)
    return fail(
      "Waiting for the expected latest completed one-minute bucket; older retained bars are not current evidence."
    );
  if (
    !provenance ||
    provenance.startAt !== latest.ts ||
    !Number.isSafeInteger(provenance.availableAt) ||
    provenance.availableAt < latest.confirmedAt! ||
    provenance.availableAt > trade.receiptAt ||
    !["open", "high", "low", "close", "volume"].every(
      key => provenance[key as "close"] === latest[key as "close"]
    )
  )
    return fail(
      "Completed-bar provenance must match the current bucket and confirmation/provider/receipt clocks."
    );
  let start = bars.length - 1;
  while (start > 0 && bars[start].ts - bars[start - 1].ts === MINUTE) start--;
  return {
    bars: bars.slice(start),
    current: true,
    reason: "Current completed active-epoch evidence verified.",
  };
}

function fiveMinuteContext(
  bars: readonly BrokerCandle[],
  now: number
): FiveMinuteContextV2 {
  // NSE regular session starts at 09:15, itself aligned to the 5-minute clock.
  const expectedCloseAt =
    Math.floor((Math.floor(now / MINUTE) * MINUTE) / (5 * MINUTE)) * 5 * MINUTE;
  const buckets = aggregateClosedCandles(bars, 5, now);
  let start = Math.max(0, buckets.length - 1);
  while (start > 0 && buckets[start].ts - buckets[start - 1].ts === 5 * MINUTE)
    start--;
  const tail = buckets.slice(start);
  const closeAt = tail.length ? tail.at(-1)!.ts + 5 * MINUTE : null;
  const closes = tail.map(b => b.close);
  const ema9 = seededEmaV2(closes, 9),
    ema21 = seededEmaV2(closes, 21);
  const state =
    closeAt !== expectedCloseAt || ema9 === null || ema21 === null
      ? "warming"
      : ema9 > ema21
        ? "bullish"
        : ema9 < ema21
          ? "bearish"
          : "neutral";
  return {
    state,
    sampleBars: tail.length,
    closeAt,
    expectedCloseAt,
    ema9,
    ema21,
  };
}

/** Finite, deterministic and side-effect-free. Missing names remain explicit warming rows. */
export function scanPaperV2(
  evidence: ReadonlyMap<string, PaperScanInput>,
  now: number
): Map<string, PaperScanRow> {
  const niftyInput = evidence.get("NIFTY");
  const nifty = qualifiedPaperTail("NIFTY", niftyInput, now);
  const niftyTrade =
    nifty.current && freshTrade("NIFTY", niftyInput?.quote, now);
  const niftyFeatures = nifty.current ? computeFeatures(nifty.bars) : null;
  const vixQuote = evidence.get("INDIA VIX")?.quote;
  const vixTrade = freshTrade("INDIA VIX", vixQuote, now);
  const vixCurrent =
    vixTrade &&
    istDate(vixTrade.lastTradeAt) === istDate(now) &&
    isRegularMarketWindow(
      INSTRUMENTS.find(i => i.symbol === "INDIA VIX")!,
      now
    );
  const regime = classifyRegimeV2({
    niftyEma9: niftyFeatures?.ema9 ?? null,
    niftyEma21: niftyFeatures?.ema21 ?? null,
    niftyCloseAt: niftyFeatures?.closeAt ?? null,
    niftyConfirmedAt: niftyFeatures?.confirmedAt ?? null,
    vix: vixCurrent ? vixQuote!.price : null,
    vixTradeAt: vixCurrent ? vixTrade.lastTradeAt : null,
  });
  const expectedCloseAt = Math.floor(now / MINUTE) * MINUTE;
  const result = new Map<string, PaperScanRow>();
  for (const { symbol } of AGENT_UNIVERSE) {
    const input = evidence.get(symbol);
    const qualified = qualifiedPaperTail(symbol, input, now);
    const features = qualified.current ? computeFeatures(qualified.bars) : null;
    const five = fiveMinuteContext(qualified.bars, now);
    const book = qualified.current ? qualifiedBook(input?.quote) : null;
    const epochQualified = qualified.current && Boolean(input?.streamEpoch);
    const signals = {} as Record<StrategyId, Signal>;
    const ruleStates = {} as PaperRuleStates;
    const traderEvidence = {} as Record<StrategyId, TraderScanEvidence>;
    const entryBook = book
      ? {
          spreadBps: Math.max(book.spreadBps, input!.quote!.spreadBps!),
          bidShares: book.levels[0].bidQty!,
          askShares: book.levels[0].askQty!,
        }
      : null;
    const trade = qualified.current && freshTrade(symbol, input?.quote, now);
    const validUntil = trade
      ? Math.min(
          trade.lastTradeAt + LIVE_QUOTE_MAX_AGE_MS,
          niftyTrade
            ? niftyTrade.lastTradeAt + LIVE_QUOTE_MAX_AGE_MS
            : Infinity,
          regime.vixTradeAt === null
            ? Infinity
            : regime.vixTradeAt + LIVE_QUOTE_MAX_AGE_MS,
          expectedCloseAt + MINUTE
        )
      : null;
    for (const { id } of STRATEGIES) {
      const audit = evaluateSignalV2Audit(qualified.bars, id, {
        marketCurrent: qualified.current,
        epochQualified,
        marketBlocker: qualified.reason,
        relativeVolume20: features?.relativeVolume20 ?? null,
        book: entryBook,
        regime,
        fiveMinuteContext: five,
      });
      signals[id] = audit.signal;
      ruleStates[id] = audit.ruleState;
      traderEvidence[id] = {
        checks: audit.checks,
        ...(qualified.current && {
          premise: {
            at: expectedCloseAt,
            close: qualified.bars.at(-1)!.close,
            invalidationPrice:
              id === "trend"
                ? seededEmaV2(
                    qualified.bars.map(b => b.close),
                    21
                  )
                : id === "breakout"
                  ? qualified.bars.length >= 11
                    ? Math.min(...qualified.bars.slice(-11, -1).map(b => b.low))
                    : null
                  : qualified.bars.length >= 20
                    ? qualified.bars
                        .slice(-20)
                        .reduce((sum, b) => sum + b.close, 0) / 20
                    : null,
          },
        }),
        firstBlocker: audit.firstBlocker,
        vix: regime.vix,
        relativeVolume: features?.relativeVolume20 ?? null,
        spreadBps: entryBook?.spreadBps ?? null,
        validUntil,
      };
    }
    result.set(symbol, {
      quote: input?.quote,
      signals,
      ruleStates,
      traderEvidence,
      regime: { ...regime },
      fiveMinuteContext: five,
      streamEpoch: input?.streamEpoch ?? null,
      features,
      confirmedAt: features?.confirmedAt ?? null,
      completedBar: qualified.current ? { ...input!.completedBar! } : null,
      book,
      expectedCloseAt,
      marketCurrent: qualified.current,
      epochQualified,
    });
  }
  return result;
}
