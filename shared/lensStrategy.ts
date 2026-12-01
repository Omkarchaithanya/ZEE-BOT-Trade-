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
