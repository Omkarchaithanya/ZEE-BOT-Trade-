import type { Candle } from "./lensMarket";

export const STRATEGY_RULESET_VERSION = "nse-rules/1";

export type StrategyId = "trend" | "breakout" | "reversion";
export type Signal = {
  strategy: StrategyId;
  status: "enter" | "exit" | "wait" | "warming" | "unavailable";
  rule: string;
  reason: string;
  asOf: number | null;
};
export const STRATEGIES: {
  id: StrategyId;
  name: string;
  caption: string;
  description: string;
}[] = [
  {
    id: "trend",
    name: "EMA trend",
    caption: "9 / 21 cross",
    description:
      "Enter when the 9-bar EMA crosses above the 21-bar EMA; exit on a cross below. EMAs use SMA seeds. Requires 22 completed bars.",
  },
  {
    id: "breakout",
    name: "Price breakout",
    caption: "20 high / 10 low",
    description:
      "Enter on a close strictly above the previous 20-bar high; exit on a close strictly below the previous 10-bar low. The current bar is excluded from both channels.",
  },
  {
    id: "reversion",
    name: "Mean reversion",
    caption: "20 bars · 2σ",
    description:
      "Enter when close is below the 20-bar mean minus two population standard deviations; exit at or above the mean. The current completed close is included.",
  },
];

/** Append completed bars in chronological order. No session inference or live-data fallback. */
export function createSignalEvaluator(
  strategy: StrategyId
): (bar: Candle) => Signal {
  const known = STRATEGIES.some(s => s.id === strategy);
  let n = 0,
    sum9 = 0,
    sum21 = 0,
    ema9 = 0,
    ema21 = 0,
    lastTs = -Infinity;
  let previousDifference: number | null = null;
  let poisoned = false;
  const window: Candle[] = [];
  return bar => {
    const result = (
      status: Signal["status"],
      rule: string,
      reason: string
    ): Signal => ({
      strategy,
      status,
      rule,
      reason,
      asOf: Number.isFinite(bar.ts) ? bar.ts : null,
    });
    if (
      !known ||
      poisoned ||
      !Number.isFinite(bar.ts) ||
      bar.ts <= lastTs ||
      ![bar.open, bar.high, bar.low, bar.close].every(
        x => Number.isFinite(x) && x > 0
      ) ||
      bar.low > Math.min(bar.open, bar.close) ||
      bar.high < Math.max(bar.open, bar.close) ||
      bar.low > bar.high
    ) {
      poisoned = true;
      return result(
        "unavailable",
        "Invalid input",
        "A known strategy and valid, strictly ascending completed candles are required."
      );
    }
    lastTs = bar.ts;
    n++;
    if (n <= 9) sum9 += bar.close;
    if (n === 9) ema9 = sum9 / 9;
    if (n > 9) ema9 += (bar.close - ema9) * (2 / 10);
    if (n <= 21) sum21 += bar.close;
    if (n === 21) ema21 = sum21 / 21;
    if (n > 21) ema21 += (bar.close - ema21) * (2 / 22);
    let signal: Signal;
    const needed =
      strategy === "trend" ? 22 : strategy === "breakout" ? 21 : 20;
    if (n < needed)
      signal = result(
        "warming",
        "Warm-up",
        `${n}/${needed} completed bars; no signal before warm-up.`
      );
    else if (strategy === "trend") {
      const diff = ema9 - ema21;
      if (previousDifference !== null && previousDifference <= 0 && diff > 0)
        signal = result(
          "enter",
          "EMA bullish cross",
          "9-bar EMA crossed strictly above 21-bar EMA on the completed close."
        );
      else if (
        previousDifference !== null &&
        previousDifference >= 0 &&
        diff < 0
      )
        signal = result(
          "exit",
          "EMA bearish cross",
          "9-bar EMA crossed strictly below 21-bar EMA on the completed close."
        );
      else
        signal = result(
          "wait",
          "No EMA cross",
          "No new 9/21 EMA crossover on this completed bar."
        );
    } else if (strategy === "breakout") {
      const high = Math.max(...window.slice(-20).map(b => b.high));
      const low = Math.min(...window.slice(-10).map(b => b.low));
      signal =
        bar.close > high
          ? result(
              "enter",
              "20-bar breakout",
              "Completed close is strictly above the prior 20-bar high."
            )
          : bar.close < low
            ? result(
                "exit",
                "10-bar breakdown",
                "Completed close is strictly below the prior 10-bar low."
              )
            : result(
                "wait",
                "Inside prior channel",
                "Neither breakout nor exit threshold fired."
              );
    } else {
      const closes = [...window.slice(-19).map(b => b.close), bar.close];
      const mean = closes.reduce((a, b) => a + b, 0) / 20;
      const sd = Math.sqrt(
        closes.reduce((a, b) => a + (b - mean) ** 2, 0) / 20
      );
      signal =
        bar.close < mean - 2 * sd
          ? result(
              "enter",
              "Below lower band",
              "Completed close is below the 20-bar mean minus 2 population standard deviations."
            )
          : bar.close >= mean
            ? result(
                "exit",
                "Return to mean",
                "Completed close is at or above the 20-bar mean; exit only if holding."
              )
            : result(
                "wait",
                "No reversion threshold",
                "Neither lower-band entry nor mean exit fired."
              );
    }
    if (n >= 21) previousDifference = ema9 - ema21;
    window.push(bar);
    if (window.length > 20) window.shift();
    return signal;
  };
}

/** Caller is responsible for providing only completed candles. */
export function evaluateSignal(
  bars: readonly Candle[],
  strategy: StrategyId
): Signal {
  if (!bars.length)
    return {
      strategy,
      status: "unavailable",
      rule: "No completed data",
      reason: "No completed candles are available; no signal or fallback.",
      asOf: null,
    };
  const append = createSignalEvaluator(strategy);
  let signal: Signal | undefined;
  for (const bar of bars) signal = append(bar);
  return signal!;
}

import type { PaperRuleState } from "./lensPaperCockpit";
import type {
  TraderBlocker,
  TraderCheck,
  TraderScanStep,
} from "./traderPlaybook";

// Version two is intentionally additive: historical v1 evaluators and identity stay frozen.
export const STRATEGY_RULESET_VERSION_V2 = "nse-rules/2";
export type MarketRegimeV2 = "trend" | "range" | "high-vol" | "unknown";
export type RegimeContextV2 = {
  state: MarketRegimeV2;
  niftyEma9: number | null;
  niftyEma21: number | null;
  separationBps: number | null;
  niftyCloseAt: number | null;
  niftyConfirmedAt: number | null;
  vix: number | null;
  vixTradeAt: number | null;
  reason: string;
};
export type FiveMinuteContextV2 = {
  state: "warming" | "bullish" | "bearish" | "neutral";
  sampleBars: number;
  closeAt: number | null;
  expectedCloseAt: number;
  ema9: number | null;
  ema21: number | null;
};
export type SignalContextV2 = {
  marketCurrent: boolean;
  epochQualified: boolean;
  marketBlocker?: string;
  relativeVolume20: number | null;
  book: { spreadBps: number; bidShares: number; askShares: number } | null;
  regime: RegimeContextV2;
  fiveMinuteContext: FiveMinuteContextV2;
};

/** SMA seed, not a first-close seed; callers supply a contiguous qualified tail. */
export function seededEmaV2(
  closes: readonly number[],
  period: 9 | 21
): number | null {
  if (closes.length < period || !closes.every(n => Number.isFinite(n) && n > 0))
    return null;
  let value = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (const close of closes.slice(period))
    value += (close - value) * (2 / (period + 1));
  return value;
}

const vixCeilingV2 = 20;

/** The VIX >20-point boundary is a starting safety gate, not an optimized edge. */
export function classifyRegimeV2(
  input: Omit<RegimeContextV2, "state" | "separationBps" | "reason">
): RegimeContextV2 {
  const {
    niftyEma9,
    niftyEma21,
    niftyCloseAt,
    niftyConfirmedAt,
    vix,
    vixTradeAt,
  } = input;
  if (
    [
      niftyEma9,
      niftyEma21,
      niftyCloseAt,
      niftyConfirmedAt,
      vix,
      vixTradeAt,
    ].some(n => n === null || !Number.isFinite(n) || n <= 0)
  )
    return {
      ...input,
      state: "unknown",
      separationBps: null,
      reason: "Fresh current-epoch Nifty and India VIX evidence required.",
    };
  const separationBps =
    (Math.abs(niftyEma9! - niftyEma21!) / niftyEma21!) * 10_000;
  const state =
    vix! > vixCeilingV2 ? "high-vol" : separationBps >= 10 ? "trend" : "range";
  return {
    ...input,
    state,
    separationBps,
    reason:
      state === "high-vol"
        ? "India VIX exceeds the 20-point starting safety gate."
        : state === "trend"
          ? "Absolute Nifty EMA separation is at least 10 bps."
          : "Absolute Nifty EMA separation is below 10 bps.",
  };
}

function entryChecksV2(strategy: StrategyId, context: SignalContextV2) {
  const {
    regime,
    relativeVolume20: volume,
    book,
    fiveMinuteContext: five,
  } = context;
  const required = strategy === "reversion" ? "range" : "trend";
  const niftyAvailable = [
    regime.niftyEma9,
    regime.niftyEma21,
    regime.niftyCloseAt,
    regime.niftyConfirmedAt,
  ].every(n => n !== null && Number.isFinite(n) && n > 0);
  // A high-vol regime still has the already computed Nifty separation. The VIX veto is separate.
  const niftyState =
    regime.state === "high-vol" && regime.separationBps !== null
      ? regime.separationBps >= 10
        ? "trend"
        : "range"
      : regime.state;
  const vix = regime.vix;
  const checks: Record<Exclude<TraderScanStep, "ruleStates">, TraderCheck> = {
    niftyRegime:
      !niftyAvailable || niftyState === "unknown"
        ? "unknown"
        : niftyState === required
          ? "pass"
          : "block",
    indiaVix:
      vix === null ||
      !Number.isFinite(vix) ||
      vix <= 0 ||
      regime.vixTradeAt === null
        ? "unknown"
        : vix > vixCeilingV2
          ? "block"
          : "pass",
    relativeVolume:
      volume === null || !Number.isFinite(volume)
        ? "unknown"
        : volume < 1
          ? "block"
          : "pass",
    displayedBook:
      !context.marketCurrent || !context.epochQualified
        ? "unknown"
        : !book ||
            !Number.isFinite(book.spreadBps) ||
            book.spreadBps <= 0 ||
            book.spreadBps >= 35 ||
            !Number.isSafeInteger(book.bidShares) ||
            book.bidShares <= 0 ||
            !Number.isSafeInteger(book.askShares) ||
            book.askShares < 10
          ? "block"
          : "pass",
    fiveMinute:
      strategy === "reversion"
        ? "pass"
        : five.state === "warming" ||
            !Number.isSafeInteger(five.sampleBars) ||
            five.sampleBars < 21 ||
            five.closeAt !== five.expectedCloseAt ||
            five.ema9 === null ||
            five.ema21 === null ||
            !Number.isFinite(five.ema9) ||
            !Number.isFinite(five.ema21) ||
            five.ema9 <= 0 ||
            five.ema21 <= 0
          ? "unknown"
          : five.state === "bearish" || five.ema9 < five.ema21
            ? "block"
            : "pass",
  };
  return { checks, required, niftyAvailable };
}

/** One-minute v1 outcomes plus entry-only v2 context; no model, account, or filing dependency. */
export function evaluateSignalV2Audit(
  bars: readonly Candle[],
  strategy: StrategyId,
  context: SignalContextV2
) {
  const base = evaluateSignal(bars, strategy);
  const asOf = base.asOf === null ? null : base.asOf + 60_000;
  const { checks, required, niftyAvailable } = entryChecksV2(strategy, context);
  const audit = (
    signal: Signal,
    ruleState: PaperRuleState,
    firstBlocker: TraderBlocker | null = null
  ) => ({
    signal,
    ruleState,
    firstBlocker,
    checks: {
      ...checks,
      ruleStates:
        ruleState === "enter"
          ? "pass"
          : ruleState === "warming"
            ? "unknown"
            : "block",
    } satisfies Record<TraderScanStep, TraderCheck>,
  });
  const gated = (
    status: "wait" | "warming",
    rule: string,
    reason: string,
    first: TraderBlocker
  ) =>
    audit(
      { strategy, status, rule, reason, asOf },
      status === "warming" ? "warming" : "blocked",
      first
    );
  if (!context.marketCurrent || !context.epochQualified)
    return gated(
      "warming",
      "Current market evidence required",
      context.marketBlocker ??
        "A fresh quote and current completed bar from the active stream epoch are required.",
      "marketEvidence"
    );
  // Risk-reducing rule exits never depend on entry-only regime, volume, book or 5m gates.
  if (base.status === "exit") return audit({ ...base, asOf }, "wait");
  if (base.status === "unavailable" || base.status === "warming")
    return audit(
      { ...base, asOf },
      base.status === "warming" ? "warming" : "blocked",
      "completedMinute"
    );
  if (context.regime.state === "unknown")
    return gated(
      "wait",
      "Unknown market regime",
      context.regime.reason,
      niftyAvailable && checks.indiaVix === "unknown"
        ? "indiaVix"
        : "niftyRegime"
    );
  if (context.regime.state === "high-vol")
    return gated(
      "wait",
      "High-volatility entry gate",
      context.regime.reason,
      "indiaVix"
    );
  if (context.regime.state !== required)
    return gated(
      "wait",
      "Ineligible market regime",
      `${strategy} entries require ${required}; current regime is ${context.regime.state}.`,
      "niftyRegime"
    );
  if (checks.relativeVolume !== "pass")
    return gated(
      "wait",
      "Relative-volume entry gate",
      "A valid current volume / prior-20 mean ratio of at least 1 is required.",
      "relativeVolume"
    );
  if (checks.displayedBook !== "pass")
    return gated(
      "wait",
      "Displayed-book entry gate",
      "A positive two-sided qualified top book, spread strictly between 0 and 35 bps, and at least 10 top displayed ask shares (one share at the 10% cap) are required.",
      "displayedBook"
    );
  if (checks.fiveMinute === "unknown")
    return gated(
      "warming",
      "Five-minute context warming",
      "Need 21 contiguous closed current-epoch five-minute buckets ending at the latest expected five-minute close.",
      "fiveMinute"
    );
  if (checks.fiveMinute === "block")
    return gated(
      "wait",
      "Contradictory five-minute context",
      "Closed five-minute EMA9 is below EMA21; long entry is blocked.",
      "fiveMinute"
    );
  return audit({ ...base, asOf }, base.status === "enter" ? "enter" : "wait");
}

/** Signal contract remains unchanged; entry audit is additive and cannot authorize action. */
export function evaluateSignalV2(
  bars: readonly Candle[],
  strategy: StrategyId,
  context: SignalContextV2
): Signal {
  return evaluateSignalV2Audit(bars, strategy, context).signal;
}
