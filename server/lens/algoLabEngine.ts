/**
 * ZEE-BOT Trade — Deterministic Algo & Strategy Testing Lab Engine
 *
 * Zero-lookahead declarative strategy simulator with:
 * - Causal bar-by-bar indicator computation (EMA, SMA, RSI, MACD, BB, ATR, ADX,
 *   Supertrend, Donchian, VWAP, RVOL, Opening Range, and causal tredye-noti Order Blocks)
 * - Realistic Indian NSE transaction cost & slippage modeling
 * - 70/30 In-Sample vs Out-of-Sample Walk-Forward Overfitting Check
 * - 250-run seeded deterministic Monte Carlo trade-order simulation
 * - Stop-Loss × Take-Profit Sensitivity Stress Grid
 * - Head-to-Head Multi-Algo Arena & Automated Diagnosis + Backtested Improvement Variants
 *
 * Safety invariant: strictly hypothetical historical simulation only; never executes orders.
 */

import type { OhlcvBar } from "../../shared/financialResearch";
import {
  algoRiskConfigSchema,
  type AlgoArenaEntry,
  type AlgoArenaResult,
  type AlgoBacktestResult,
  type AlgoCondition,
  type AlgoDiagnosisFinding,
  type AlgoDiagnosisReport,
  type AlgoEquityPoint,
  type AlgoImprovedVariant,
  type AlgoMonthlyReturn,
  type AlgoOperand,
  type AlgoPerformanceMetrics,
  type AlgoRiskConfig,
  type AlgoRuleGroup,
  type AlgoStrategySpec,
  type AlgoTradeRecord,
  type MonteCarloSummary,
  type SensitivityCell,
  type SensitivitySummary,
  type WalkForwardSplit,
} from "../../shared/algoLab";
import { detectOrderBlocks, type CandleTuple } from "./orderBlockEngine";

const round = (n: number, d = 2): number => {
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

/* ---------- Built-in Curated Trader Strategy Presets (8 Battle-Tested Algos) ---------- */

export const ALGO_PRESETS: AlgoStrategySpec[] = [
  {
    id: "preset-ema-rsi-momentum",
    name: "EMA 9/21 Momentum + RSI Filter",
    author: "Classic Swing Trader",
    category: "Momentum",
    description:
      "Buys when fast EMA(9) crosses above EMA(21) with healthy momentum (RSI 14 > 52) and exits on bearish EMA cross or stop/target.",
    direction: "LONG",
    timeframeHint: "1d / 15m",
    longEntry: {
      mode: "ALL",
      conditions: [
        {
          left: { indicator: "EMA", period: 9 },
          op: "CROSSES_ABOVE",
          right: { indicator: "EMA", period: 21 },
        },
        {
          left: { indicator: "RSI", period: 14 },
          op: "GT",
          right: { indicator: "CONST", value: 52 },
        },
      ],
    },
    longExit: {
      mode: "ANY",
      conditions: [
        {
          left: { indicator: "EMA", period: 9 },
          op: "CROSSES_BELOW",
          right: { indicator: "EMA", period: 21 },
        },
      ],
    },
    defaultRisk: {
      stopLossType: "ATR",
      stopLossValue: 1.5,
      takeProfitType: "RR",
      takeProfitValue: 2.5,
      trailingStopAtr: 0,
    },
  },
  {
    id: "preset-supertrend-adx",
    name: "Supertrend (10,3) + ADX Trend Rider",
    author: "Indian NSE F&O Trend Trader",
    category: "Trend",
    description:
      "Rides directional trends when Close breaks above Supertrend(10,3) while ADX(14) confirms trend strength (> 20). Classic Indian F&O positional/intraday system.",
    direction: "BOTH",
    timeframeHint: "1d / 15m / 5m",
    longEntry: {
      mode: "ALL",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "CROSSES_ABOVE",
          right: { indicator: "SUPERTREND", period: 10, param2: 3 },
        },
        {
          left: { indicator: "ADX", period: 14 },
          op: "GT",
          right: { indicator: "CONST", value: 20 },
        },
      ],
    },
    longExit: {
      mode: "ANY",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "CROSSES_BELOW",
          right: { indicator: "SUPERTREND", period: 10, param2: 3 },
        },
      ],
    },
    shortEntry: {
      mode: "ALL",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "CROSSES_BELOW",
          right: { indicator: "SUPERTREND", period: 10, param2: 3 },
        },
        {
          left: { indicator: "ADX", period: 14 },
          op: "GT",
          right: { indicator: "CONST", value: 20 },
        },
      ],
    },
    shortExit: {
      mode: "ANY",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "CROSSES_ABOVE",
          right: { indicator: "SUPERTREND", period: 10, param2: 3 },
        },
      ],
    },
    defaultRisk: {
      stopLossType: "ATR",
      stopLossValue: 2.0,
      takeProfitType: "RR",
      takeProfitValue: 3.0,
      trailingStopAtr: 2.0,
    },
  },
  {
    id: "preset-orderblock-retest",
    name: "Causal Order-Block Retest + VWAP",
    author: "Institutional / tredye-noti",
    category: "Order Block",
    description:
      "Uses the integrated zero-lookahead tredye-noti Order Block detector: enters when price retests an active Bullish Order Block above VWAP (or Bearish OB below VWAP).",
    direction: "BOTH",
    timeframeHint: "5m / 15m / 1d",
    longEntry: {
      mode: "ALL",
      conditions: [
        {
          left: { indicator: "OB_BULL_ZONE" },
          op: "GTE",
          right: { indicator: "CONST", value: 1 },
        },
        {
          left: { indicator: "CLOSE" },
          op: "GTE",
          right: { indicator: "VWAP" },
        },
      ],
    },
    shortEntry: {
      mode: "ALL",
      conditions: [
        {
          left: { indicator: "OB_BEAR_ZONE" },
          op: "GTE",
          right: { indicator: "CONST", value: 1 },
        },
        {
          left: { indicator: "CLOSE" },
          op: "LTE",
          right: { indicator: "VWAP" },
        },
      ],
    },
    defaultRisk: {
      stopLossType: "ATR",
      stopLossValue: 1.0,
      takeProfitType: "RR",
      takeProfitValue: 2.0,
      maxHoldBars: 24,
    },
  },
  {
    id: "preset-vwap-mean-reversion",
    name: "VWAP + RSI Mean Reversion",
    author: "Intraday Institutional Scalper",
    category: "Mean Reversion",
    description:
      "Fades stretched pullbacks below lower Bollinger Band & RSI(14) < 35 with volume surge, targeting reversion back above VWAP or 2R.",
    direction: "LONG",
    timeframeHint: "5m / 15m / 1d",
    longEntry: {
      mode: "ALL",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "LT",
          right: { indicator: "BB_LOWER", period: 20, param2: 2 },
        },
        {
          left: { indicator: "RSI", period: 14 },
          op: "LT",
          right: { indicator: "CONST", value: 35 },
        },
      ],
    },
    longExit: {
      mode: "ANY",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "GTE",
          right: { indicator: "VWAP" },
        },
        {
          left: { indicator: "RSI", period: 14 },
          op: "GT",
          right: { indicator: "CONST", value: 65 },
        },
      ],
    },
    defaultRisk: {
      stopLossType: "ATR",
      stopLossValue: 1.5,
      takeProfitType: "RR",
      takeProfitValue: 2.0,
      maxHoldBars: 20,
    },
  },
  {
    id: "preset-donchian-turtle",
    name: "Donchian 20/10 Turtle Breakout",
    author: "Richard Dennis Turtle System",
    category: "Breakout",
    description:
      "Classic systematic trend breakout: buys new 20-bar Donchian Highs with RVOL > 1.1 and exits on 10-bar Donchian Low breakdown.",
    direction: "LONG",
    timeframeHint: "1d / 1h",
    longEntry: {
      mode: "ALL",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "GT",
          right: { indicator: "DONCHIAN_HIGH", period: 20 },
        },
        {
          left: { indicator: "RVOL", period: 20 },
          op: "GT",
          right: { indicator: "CONST", value: 1.1 },
        },
      ],
    },
    longExit: {
      mode: "ANY",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "LT",
          right: { indicator: "DONCHIAN_LOW", period: 10 },
        },
      ],
    },
    defaultRisk: {
      stopLossType: "ATR",
      stopLossValue: 2.0,
      takeProfitType: "NONE",
      takeProfitValue: 3.0,
      trailingStopAtr: 2.5,
    },
  },
  {
    id: "preset-connors-rsi2",
    name: "Connors RSI-2 Oversold Pullback",
    author: "Larry Connors Quant",
    category: "Mean Reversion",
    description:
      "Buys sharp short-term selloffs (RSI-2 < 12) only while the stock remains in a structural uptrend above SMA(200), exiting once price snaps above SMA(5).",
    direction: "LONG",
    timeframeHint: "1d",
    longEntry: {
      mode: "ALL",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "GT",
          right: { indicator: "SMA", period: 200 },
        },
        {
          left: { indicator: "RSI", period: 2 },
          op: "LT",
          right: { indicator: "CONST", value: 12 },
        },
      ],
    },
    longExit: {
      mode: "ANY",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "GT",
          right: { indicator: "SMA", period: 5 },
        },
      ],
    },
    defaultRisk: {
      stopLossType: "PERCENT",
      stopLossValue: 4.0,
      takeProfitType: "NONE",
      takeProfitValue: 2.0,
      maxHoldBars: 10,
    },
  },
  {
    id: "preset-bb-squeeze-breakout",
    name: "Bollinger Band Expansion Breakout",
    author: "Volatility Breakout Trader",
    category: "Breakout",
    description:
      "Enters when Close breaks above Bollinger Upper(20,2) with strong volume expansion (RVOL > 1.25) and ADX rising above 18.",
    direction: "LONG",
    timeframeHint: "1d / 15m",
    longEntry: {
      mode: "ALL",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "CROSSES_ABOVE",
          right: { indicator: "BB_UPPER", period: 20, param2: 2 },
        },
        {
          left: { indicator: "RVOL", period: 20 },
          op: "GT",
          right: { indicator: "CONST", value: 1.25 },
        },
        {
          left: { indicator: "ADX", period: 14 },
          op: "GT",
          right: { indicator: "CONST", value: 18 },
        },
      ],
    },
    longExit: {
      mode: "ANY",
      conditions: [
        {
          left: { indicator: "CLOSE" },
          op: "CROSSES_BELOW",
          right: { indicator: "BB_MIDDLE", period: 20 },
        },
      ],
    },
    defaultRisk: {
      stopLossType: "ATR",
      stopLossValue: 1.75,
      takeProfitType: "RR",
      takeProfitValue: 2.5,
    },
  },
  {
    id: "preset-macd-ema200",
    name: "MACD + EMA-200 Regime Crossover",
    author: "Positional Trend Follower",
    category: "Trend",
    description:
      "Takes bullish MACD(12,26,9) crossovers only above the 200-EMA macro trend filter, cutting risk on bearish MACD reversal.",
    direction: "LONG",
    timeframeHint: "1d",
    longEntry: {
      mode: "ALL",
      conditions: [
        {
          left: { indicator: "MACD_LINE" },
          op: "CROSSES_ABOVE",
          right: { indicator: "MACD_SIGNAL" },
        },
        {
          left: { indicator: "CLOSE" },
          op: "GT",
          right: { indicator: "EMA", period: 200 },
        },
      ],
    },
    longExit: {
      mode: "ANY",
      conditions: [
        {
          left: { indicator: "MACD_LINE" },
          op: "CROSSES_BELOW",
          right: { indicator: "MACD_SIGNAL" },
        },
      ],
    },
    defaultRisk: {
      stopLossType: "ATR",
      stopLossValue: 2.0,
      takeProfitType: "RR",
      takeProfitValue: 3.0,
    },
  },
];

/* ---------- Causal Technical Indicator Series Computations ---------- */

function computeSmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function computeEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let ema = 0;
  for (let i = 0; i < period; i++) ema += values[i];
  ema /= period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeRsiSeries(closes: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeAtrSeries(bars: OhlcvBar[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length < period) return out;
  const trs: number[] = new Array(bars.length).fill(0);
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (i === 0) trs[i] = b.high - b.low;
    else {
      const pc = bars[i - 1].close;
      trs[i] = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    }
  }
  let atr = 0;
  for (let i = 0; i < period; i++) atr += trs[i];
  atr /= period;
  out[period - 1] = atr;
  for (let i = period; i < bars.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

function computeAdxSeries(bars: OhlcvBar[], period: number): Array<number | null> {
  const n = bars.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n < period * 2 + 1) return out;

  const tr: number[] = new Array(n).fill(0);
  const plusDm: number[] = new Array(n).fill(0);
  const minusDm: number[] = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    const pc = bars[i - 1].close;
    tr[i] = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - pc),
      Math.abs(bars[i].low - pc)
    );
  }

  let smTr = 0;
  let smPlus = 0;
  let smMinus = 0;
  for (let i = 1; i <= period; i++) {
    smTr += tr[i];
    smPlus += plusDm[i];
    smMinus += minusDm[i];
  }

  const dx: number[] = new Array(n).fill(0);
  for (let i = period; i < n; i++) {
    if (i > period) {
      smTr = smTr - smTr / period + tr[i];
      smPlus = smPlus - smPlus / period + plusDm[i];
      smMinus = smMinus - smMinus / period + minusDm[i];
    }
    const pdi = smTr > 0 ? (100 * smPlus) / smTr : 0;
    const mdi = smTr > 0 ? (100 * smMinus) / smTr : 0;
    const denom = pdi + mdi;
    dx[i] = denom > 0 ? (100 * Math.abs(pdi - mdi)) / denom : 0;
  }

  let adx = 0;
  for (let i = period; i < period * 2; i++) adx += dx[i];
  adx /= period;
  out[period * 2 - 1] = adx;
  for (let i = period * 2; i < n; i++) {
    adx = (adx * (period - 1) + dx[i]) / period;
    out[i] = adx;
  }
  return out;
}

function computeSupertrendSeries(
  bars: OhlcvBar[],
  period = 10,
  mult = 3
): Array<number | null> {
  const n = bars.length;
  const out: Array<number | null> = new Array(n).fill(null);
  const atr = computeAtrSeries(bars, period);
  let upperBand = 0;
  let lowerBand = 0;
  let dir = 1; // 1 = bullish (lowerBand support), -1 = bearish (upperBand resistance)

  for (let i = 0; i < n; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    const basicUpper = hl2 + mult * a;
    const basicLower = hl2 - mult * a;

    if (i === period - 1) {
      upperBand = basicUpper;
      lowerBand = basicLower;
      dir = bars[i].close >= hl2 ? 1 : -1;
      out[i] = dir === 1 ? lowerBand : upperBand;
      continue;
    }

    const prevClose = bars[i - 1].close;
    upperBand =
      basicUpper < upperBand || prevClose > upperBand ? basicUpper : upperBand;
    lowerBand =
      basicLower > lowerBand || prevClose < lowerBand ? basicLower : lowerBand;

    if (dir === 1 && bars[i].close < lowerBand) dir = -1;
    else if (dir === -1 && bars[i].close > upperBand) dir = 1;

    out[i] = dir === 1 ? lowerBand : upperBand;
  }
  return out;
}

function computeMacdSeries(closes: number[]) {
  const ema12 = computeEmaSeries(closes, 12);
  const ema26 = computeEmaSeries(closes, 26);
  const line: Array<number | null> = new Array(closes.length).fill(null);
  const validLine: number[] = [];
  const validIdx: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (ema12[i] !== null && ema26[i] !== null) {
      const v = (ema12[i] as number) - (ema26[i] as number);
      line[i] = v;
      validLine.push(v);
      validIdx.push(i);
    }
  }
  const sigCompact = computeEmaSeries(validLine, 9);
  const signal: Array<number | null> = new Array(closes.length).fill(null);
  const hist: Array<number | null> = new Array(closes.length).fill(null);
  for (let j = 0; j < validIdx.length; j++) {
    const idx = validIdx[j];
    const s = sigCompact[j];
    signal[idx] = s;
    if (s !== null && line[idx] !== null) hist[idx] = (line[idx] as number) - s;
  }
  return { line, signal, hist };
}

function computeBollingerSeries(closes: number[], period = 20, mult = 2) {
  const n = closes.length;
  const upper: Array<number | null> = new Array(n).fill(null);
  const mid: Array<number | null> = new Array(n).fill(null);
  const lower: Array<number | null> = new Array(n).fill(null);
  const widthPct: Array<number | null> = new Array(n).fill(null);

  for (let i = period - 1; i < n; i++) {
    let sum = 0;
    for (let k = i - period + 1; k <= i; k++) sum += closes[k];
    const mean = sum / period;
    let varSum = 0;
    for (let k = i - period + 1; k <= i; k++) {
      const d = closes[k] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / period);
    mid[i] = mean;
    upper[i] = mean + mult * std;
    lower[i] = mean - mult * std;
    widthPct[i] = mean > 0 ? ((upper[i]! - lower[i]!) / mean) * 100 : 0;
  }
  return { upper, mid, lower, widthPct };
}

function computeDonchianSeries(bars: OhlcvBar[], period = 20) {
  // Strictly causal: compares current bar against prior `period` bars [i-period .. i-1]
  const n = bars.length;
  const hi: Array<number | null> = new Array(n).fill(null);
  const lo: Array<number | null> = new Array(n).fill(null);
  for (let i = period; i < n; i++) {
    let maxH = -Infinity;
    let minL = Infinity;
    for (let k = i - period; k < i; k++) {
      if (bars[k].high > maxH) maxH = bars[k].high;
      if (bars[k].low < minL) minL = bars[k].low;
    }
    hi[i] = maxH;
    lo[i] = minL;
  }
  return { hi, lo };
}

function computeVwapSeries(bars: OhlcvBar[], interval: string): Array<number | null> {
  const isIntraday = ["1m", "2m", "5m", "15m", "30m", "60m", "1h"].includes(interval);
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (isIntraday) {
    let cumPv = 0;
    let cumV = 0;
    let curDay = "";
    for (let i = 0; i < bars.length; i++) {
      const day = new Date(bars[i].at + 330 * 60_000).toISOString().slice(0, 10);
      if (day !== curDay) {
        cumPv = 0;
        cumV = 0;
        curDay = day;
      }
      const tp = (bars[i].high + bars[i].low + bars[i].close) / 3;
      const v = Math.max(1, bars[i].volume || 0);
      cumPv += tp * v;
      cumV += v;
      out[i] = cumV > 0 ? cumPv / cumV : bars[i].close;
    }
    return out;
  }
  // Daily/weekly: 20-bar rolling VWAP
  const win = 20;
  for (let i = 0; i < bars.length; i++) {
    const start = Math.max(0, i - win + 1);
    let pv = 0;
    let vSum = 0;
    for (let k = start; k <= i; k++) {
      const tp = (bars[k].high + bars[k].low + bars[k].close) / 3;
      const v = Math.max(1, bars[k].volume || 0);
      pv += tp * v;
      vSum += v;
    }
    out[i] = vSum > 0 ? pv / vSum : bars[i].close;
  }
  return out;
}

function computeRvolSeries(bars: OhlcvBar[], period = 20): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  for (let i = period; i < bars.length; i++) {
    let sum = 0;
    for (let k = i - period; k < i; k++) sum += Math.max(0, bars[k].volume || 0);
    const avg = sum / period;
    out[i] = avg > 0 ? (bars[i].volume || 0) / avg : 1;
  }
  return out;
}

function computeOrbSeries(bars: OhlcvBar[]) {
  const n = bars.length;
  const hi: Array<number | null> = new Array(n).fill(null);
  const lo: Array<number | null> = new Array(n).fill(null);
  let curDay = "";
  let dayCount = 0;
  let orbH = -Infinity;
  let orbL = Infinity;

  for (let i = 0; i < n; i++) {
    const day = new Date(bars[i].at + 330 * 60_000).toISOString().slice(0, 10);
    if (day !== curDay) {
      curDay = day;
      dayCount = 0;
      orbH = bars[i].high;
      orbL = bars[i].low;
    }
    dayCount++;
    if (dayCount <= 3) {
      orbH = Math.max(orbH, bars[i].high);
      orbL = Math.min(orbL, bars[i].low);
    } else {
      hi[i] = orbH;
      lo[i] = orbL;
    }
  }
  return { hi, lo };
}

function computeCausalOrderBlockSignals(bars: OhlcvBar[]) {
  const n = bars.length;
  const bull: Array<number | null> = new Array(n).fill(0);
  const bear: Array<number | null> = new Array(n).fill(0);
  if (n < 18) return { bull, bear };

  const tuples: CandleTuple[] = bars.map(b => [
    Math.floor(b.at / 1000),
    b.open,
    b.high,
    b.low,
    b.close,
    b.volume || 0,
  ]);
  // Causal detection: an OB detected at originIdx is only confirmed once its impulse
  // completes (originIdx + 3) and remains active until invalidated by a later close.
  const allObs = detectOrderBlocks(tuples, {
    maxBlocks: 40,
    atrLookback: 14,
  });

  const activeZones = allObs.map(ob => ({
    ...ob,
    confirmIdx: Math.max(ob.breakIdx, ob.i + 3),
    mitigatedIdx: n,
  }));

  for (const z of activeZones) {
    for (let i = z.confirmIdx + 1; i < n; i++) {
      if (z.side === "BULL" && bars[i].close < z.bot) {
        z.mitigatedIdx = i;
        break;
      }
      if (z.side === "BEAR" && bars[i].close > z.top) {
        z.mitigatedIdx = i;
        break;
      }
    }
  }

  for (let i = 0; i < n; i++) {
    const b = bars[i];
    for (const z of activeZones) {
      if (i <= z.confirmIdx || i >= z.mitigatedIdx) continue;
      if (i - z.i > 40) continue;
      if (z.side === "BULL" && b.low <= z.top && b.close >= z.bot) {
        bull[i] = 1;
      }
      if (z.side === "BEAR" && b.high >= z.bot && b.close <= z.top) {
        bear[i] = 1;
      }
    }
  }

  return { bull, bear };
}

class IndicatorCache {
  private map = new Map<string, Array<number | null>>();
  private closes: number[];
  private macdCache: ReturnType<typeof computeMacdSeries> | null = null;
  private obCache: ReturnType<typeof computeCausalOrderBlockSignals> | null = null;
  private orbCache: ReturnType<typeof computeOrbSeries> | null = null;
  private vwapCache: Array<number | null> | null = null;

  constructor(
    private bars: OhlcvBar[],
    private interval: string
  ) {
    this.closes = bars.map(b => b.close);
  }

  getSeries(op: AlgoOperand): Array<number | null> {
    if (op.indicator === "CONST") {
      const v = op.value ?? 0;
      const key = `CONST:${v}`;
      if (!this.map.has(key)) this.map.set(key, new Array(this.bars.length).fill(v));
      return this.map.get(key)!;
    }

    const p = op.period ?? 14;
    const p2 = op.param2 ?? 2;
    const key = `${op.indicator}:${p}:${p2}`;
    if (this.map.has(key)) return this.map.get(key)!;

    let series: Array<number | null>;
    switch (op.indicator) {
      case "CLOSE":
        series = this.bars.map(b => b.close);
        break;
      case "OPEN":
        series = this.bars.map(b => b.open);
        break;
      case "HIGH":
        series = this.bars.map(b => b.high);
        break;
      case "LOW":
        series = this.bars.map(b => b.low);
        break;
      case "VOLUME":
        series = this.bars.map(b => b.volume || 0);
        break;
      case "EMA":
        series = computeEmaSeries(this.closes, p);
        break;
      case "SMA":
        series = computeSmaSeries(this.closes, p);
        break;
      case "RSI":
        series = computeRsiSeries(this.closes, p);
        break;
      case "MACD_LINE":
      case "MACD_SIGNAL":
      case "MACD_HIST": {
        if (!this.macdCache) this.macdCache = computeMacdSeries(this.closes);
        series =
          op.indicator === "MACD_LINE"
            ? this.macdCache.line
            : op.indicator === "MACD_SIGNAL"
              ? this.macdCache.signal
              : this.macdCache.hist;
        break;
      }
      case "BB_UPPER":
      case "BB_MIDDLE":
      case "BB_LOWER":
      case "BB_WIDTH_PCT": {
        const bb = computeBollingerSeries(this.closes, op.period ?? 20, op.param2 ?? 2);
        this.map.set(`BB_UPPER:${op.period ?? 20}:${op.param2 ?? 2}`, bb.upper);
        this.map.set(`BB_MIDDLE:${op.period ?? 20}:${op.param2 ?? 2}`, bb.mid);
        this.map.set(`BB_LOWER:${op.period ?? 20}:${op.param2 ?? 2}`, bb.lower);
        this.map.set(`BB_WIDTH_PCT:${op.period ?? 20}:${op.param2 ?? 2}`, bb.widthPct);
        series =
          op.indicator === "BB_UPPER"
            ? bb.upper
            : op.indicator === "BB_MIDDLE"
              ? bb.mid
              : op.indicator === "BB_LOWER"
                ? bb.lower
                : bb.widthPct;
        break;
      }
      case "ATR":
        series = computeAtrSeries(this.bars, p);
        break;
      case "ATR_PCT": {
        const atr = computeAtrSeries(this.bars, p);
        series = atr.map((v, i) =>
          v !== null && this.bars[i].close > 0 ? (v / this.bars[i].close) * 100 : null
        );
        break;
      }
      case "ADX":
        series = computeAdxSeries(this.bars, p);
        break;
      case "VWAP":
        if (!this.vwapCache) this.vwapCache = computeVwapSeries(this.bars, this.interval);
        series = this.vwapCache;
        break;
      case "SUPERTREND":
        series = computeSupertrendSeries(this.bars, op.period ?? 10, op.param2 ?? 3);
        break;
      case "DONCHIAN_HIGH":
      case "DONCHIAN_LOW": {
        const d = computeDonchianSeries(this.bars, op.period ?? 20);
        this.map.set(`DONCHIAN_HIGH:${op.period ?? 20}:${p2}`, d.hi);
        this.map.set(`DONCHIAN_LOW:${op.period ?? 20}:${p2}`, d.lo);
        series = op.indicator === "DONCHIAN_HIGH" ? d.hi : d.lo;
        break;
      }
      case "RVOL":
        series = computeRvolSeries(this.bars, op.period ?? 20);
        break;
      case "OB_BULL_ZONE":
      case "OB_BEAR_ZONE":
        if (!this.obCache) this.obCache = computeCausalOrderBlockSignals(this.bars);
        series = op.indicator === "OB_BULL_ZONE" ? this.obCache.bull : this.obCache.bear;
        break;
      case "ORB_HIGH":
      case "ORB_LOW":
        if (!this.orbCache) this.orbCache = computeOrbSeries(this.bars);
        series = op.indicator === "ORB_HIGH" ? this.orbCache.hi : this.orbCache.lo;
        break;
      default:
        series = new Array(this.bars.length).fill(null);
    }

    this.map.set(key, series);
    return series;
  }
}

function evalCondition(
  cond: AlgoCondition,
  cache: IndicatorCache,
  i: number
): boolean {
  const L = cache.getSeries(cond.left);
  const R = cache.getSeries(cond.right);
  const lv = L[i];
  const rv = R[i];
  if (lv === null || rv === null || !Number.isFinite(lv) || !Number.isFinite(rv)) {
    return false;
  }

  switch (cond.op) {
    case "GT":
      return lv > rv;
    case "GTE":
      return lv >= rv;
    case "LT":
      return lv < rv;
    case "LTE":
      return lv <= rv;
    case "CROSSES_ABOVE": {
      if (i < 1) return false;
      const pl = L[i - 1];
      const pr = R[i - 1];
      if (pl === null || pr === null) return false;
      return pl <= pr && lv > rv;
    }
    case "CROSSES_BELOW": {
      if (i < 1) return false;
      const pl = L[i - 1];
      const pr = R[i - 1];
      if (pl === null || pr === null) return false;
      return pl >= pr && lv < rv;
    }
  }
}

function evalRuleGroup(
  group: AlgoRuleGroup | undefined,
  cache: IndicatorCache,
  i: number
): boolean {
  if (!group || !group.conditions.length) return false;
  if (group.mode === "ANY") {
    return group.conditions.some(c => evalCondition(c, cache, i));
  }
  return group.conditions.every(c => evalCondition(c, cache, i));
}

function getRoundTripCostRate(risk: AlgoRiskConfig): number {
  switch (risk.costModel) {
    case "INDIA_NSE_INTRADAY":
      return 0.0005; // 5 bps round-trip (brokerage + STT + NSE + SEBI + GST + stamp)
    case "INDIA_NSE_DELIVERY":
      return 0.0025; // 25 bps round-trip (0.1% STT each side + stamp + brokerage + GST)
    case "ZERO_COST":
      return 0;
    case "CUSTOM_BPS":
      return (risk.customRoundTripBps || 0) / 10_000;
  }
}

/* ---------- Core Zero-Lookahead Causal Simulation ---------- */

interface RawSimOutput {
  metrics: AlgoPerformanceMetrics;
  trades: AlgoTradeRecord[];
  equityCurve: AlgoEquityPoint[];
  monthlyReturns: AlgoMonthlyReturn[];
}

function simulateCore(
  bars: OhlcvBar[],
  strategy: AlgoStrategySpec,
  risk: AlgoRiskConfig,
  interval: string,
  sharedCache?: IndicatorCache
): RawSimOutput {
  const n = bars.length;
  const cache = sharedCache ?? new IndicatorCache(bars, interval);
  const atr14 = cache.getSeries({ indicator: "ATR", period: 14 });
  const rtCostRate = getRoundTripCostRate(risk);
  const slipRate = (risk.slippageBps || 0) / 10_000;

  let equity = risk.initialCapital;
  let peakEquity = equity;
  let maxDdPct = 0;
  let curDdBars = 0;
  let maxDdBars = 0;

  const firstClose = bars[0]?.close || 1;
  const trades: AlgoTradeRecord[] = [];
  const rawEquity: AlgoEquityPoint[] = [];
  const barReturns: number[] = [];
  let prevEquity = equity;

  interface OpenPos {
    side: "LONG" | "SHORT";
    entryBar: number;
    entryAt: number;
    entryPrice: number;
    qty: number;
    stopPrice: number | null;
    targetPrice: number | null;
    initialRiskPerUnit: number;
    highestSinceEntry: number;
    lowestSinceEntry: number;
  }

  let pos: OpenPos | null = null;
  let pendingEntry: "LONG" | "SHORT" | null = null;
  let pendingSignalExit = false;

  const fmtLabel = (at: number) => {
    const d = new Date(at + 330 * 60_000);
    return interval === "1d" || interval === "1wk"
      ? d.toISOString().slice(0, 10)
      : d.toISOString().slice(5, 16).replace("T", " ");
  };

  const closePosition = (
    exitBar: number,
    rawExitPrice: number,
    reason: AlgoTradeRecord["exitReason"]
  ) => {
    if (!pos) return;
    const exitPrice =
      pos.side === "LONG"
        ? rawExitPrice * (1 - slipRate)
        : rawExitPrice * (1 + slipRate);
    const grossPnl =
      pos.side === "LONG"
        ? (exitPrice - pos.entryPrice) * pos.qty
        : (pos.entryPrice - exitPrice) * pos.qty;
    const avgNotional = ((pos.entryPrice + exitPrice) / 2) * pos.qty;
    const costs = avgNotional * rtCostRate;
    const netPnl = grossPnl - costs;
    const entryNotional = pos.entryPrice * pos.qty;
    const returnPct = entryNotional > 0 ? (netPnl / entryNotional) * 100 : 0;
    const riskTotal = pos.initialRiskPerUnit * pos.qty;
    const rMultiple =
      riskTotal > 0 ? netPnl / riskTotal : returnPct / 1.5;

    equity += netPnl;
    trades.push({
      id: trades.length + 1,
      side: pos.side,
      entryAt: pos.entryAt,
      exitAt: bars[exitBar].at,
      entryPrice: round(pos.entryPrice, 2),
      exitPrice: round(exitPrice, 2),
      qty: round(pos.qty, 2),
      holdBars: exitBar - pos.entryBar,
      grossPnl: round(grossPnl, 2),
      costs: round(costs, 2),
      netPnl: round(netPnl, 2),
      returnPct: round(returnPct, 2),
      rMultiple: round(rMultiple, 2),
      exitReason: reason,
    });
    pos = null;
  };

  for (let i = 0; i < n; i++) {
    const b = bars[i];

    // 1. Execute pending signal exit at current bar's OPEN (zero lookahead!)
    if (pos && pendingSignalExit) {
      closePosition(i, b.open, "SIGNAL");
      pendingSignalExit = false;
    }

    // 2. Execute pending entry at current bar's OPEN (zero lookahead!)
    if (!pos && pendingEntry) {
      const side = pendingEntry;
      pendingEntry = null;
      const fillPrice =
        side === "LONG" ? b.open * (1 + slipRate) : b.open * (1 - slipRate);
      const alloc = Math.max(0, equity * (risk.positionSizePct / 100));
      const qty = fillPrice > 0 ? Math.floor((alloc / fillPrice) * 100) / 100 : 0;
      const atrVal = atr14[Math.max(0, i - 1)] ?? fillPrice * 0.015;

      let stopDist = 0;
      if (risk.stopLossType === "ATR") stopDist = atrVal * risk.stopLossValue;
      else if (risk.stopLossType === "PERCENT")
        stopDist = fillPrice * (risk.stopLossValue / 100);

      const stopPrice =
        stopDist > 0
          ? side === "LONG"
            ? fillPrice - stopDist
            : fillPrice + stopDist
          : null;

      let targetPrice: number | null = null;
      if (risk.takeProfitType === "RR" && stopDist > 0) {
        targetPrice =
          side === "LONG"
            ? fillPrice + stopDist * risk.takeProfitValue
            : fillPrice - stopDist * risk.takeProfitValue;
      } else if (risk.takeProfitType === "PERCENT") {
        const tpDist = fillPrice * (risk.takeProfitValue / 100);
        targetPrice = side === "LONG" ? fillPrice + tpDist : fillPrice - tpDist;
      }

      if (qty > 0) {
        pos = {
          side,
          entryBar: i,
          entryAt: b.at,
          entryPrice: fillPrice,
          qty,
          stopPrice,
          targetPrice,
          initialRiskPerUnit: stopDist > 0 ? stopDist : fillPrice * 0.015,
          highestSinceEntry: b.high,
          lowestSinceEntry: b.low,
        };
      }
    }

    // 3. Manage open position intrabar (conservative: check STOP before TARGET)
    if (pos) {
      pos.highestSinceEntry = Math.max(pos.highestSinceEntry, b.high);
      pos.lowestSinceEntry = Math.min(pos.lowestSinceEntry, b.low);

      // Update ATR trailing stop causally using previous bar ATR
      let trailStop: number | null = null;
      if (risk.trailingStopAtr > 0) {
        const atrVal = atr14[Math.max(0, i - 1)] ?? pos.entryPrice * 0.015;
        if (pos.side === "LONG") {
          const candidate = pos.highestSinceEntry - atrVal * risk.trailingStopAtr;
          if (pos.stopPrice === null || candidate > pos.stopPrice) {
            trailStop = candidate;
          }
        } else {
          const candidate = pos.lowestSinceEntry + atrVal * risk.trailingStopAtr;
          if (pos.stopPrice === null || candidate < pos.stopPrice) {
            trailStop = candidate;
          }
        }
      }

      const activeStop = trailStop ?? pos.stopPrice;
      const isTrail = trailStop !== null;

      if (pos.side === "LONG") {
        if (activeStop !== null && b.low <= activeStop) {
          closePosition(i, Math.min(b.open, activeStop), isTrail ? "TRAIL" : "SL");
        } else if (pos.targetPrice !== null && b.high >= pos.targetPrice) {
          closePosition(i, Math.max(b.open, pos.targetPrice), "TP");
        } else if (risk.maxHoldBars > 0 && i - pos.entryBar >= risk.maxHoldBars) {
          closePosition(i, b.close, "MAX_HOLD");
        }
      } else {
        if (activeStop !== null && b.high >= activeStop) {
          closePosition(i, Math.max(b.open, activeStop), isTrail ? "TRAIL" : "SL");
        } else if (pos.targetPrice !== null && b.low <= pos.targetPrice) {
          closePosition(i, Math.min(b.open, pos.targetPrice), "TP");
        } else if (risk.maxHoldBars > 0 && i - pos.entryBar >= risk.maxHoldBars) {
          closePosition(i, b.close, "MAX_HOLD");
        }
      }
    }

    // 4. Evaluate signals on CLOSED bar i (applied at bar i+1 open)
    if (i < n - 1) {
      if (pos) {
        if (pos.side === "LONG" && evalRuleGroup(strategy.longExit, cache, i)) {
          pendingSignalExit = true;
        } else if (
          pos.side === "SHORT" &&
          evalRuleGroup(strategy.shortExit, cache, i)
        ) {
          pendingSignalExit = true;
        }
      } else {
        const allowLong =
          strategy.direction === "LONG" || strategy.direction === "BOTH";
        const allowShort =
          strategy.direction === "SHORT" || strategy.direction === "BOTH";
        if (allowLong && evalRuleGroup(strategy.longEntry, cache, i)) {
          pendingEntry = "LONG";
        } else if (allowShort && evalRuleGroup(strategy.shortEntry, cache, i)) {
          pendingEntry = "SHORT";
        }
      }
    } else if (pos) {
      // Force close at final bar for clean accounting
      closePosition(i, b.close, "EOD");
    }

    // 5. Mark-to-market equity & drawdown
    const unrealized = pos
      ? pos.side === "LONG"
        ? (b.close - pos.entryPrice) * pos.qty
        : (pos.entryPrice - b.close) * pos.qty
      : 0;
    const mtm = equity + unrealized;
    if (mtm > peakEquity) {
      peakEquity = mtm;
      curDdBars = 0;
    } else {
      curDdBars++;
      if (curDdBars > maxDdBars) maxDdBars = curDdBars;
    }
    const ddPct = peakEquity > 0 ? ((peakEquity - mtm) / peakEquity) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    if (prevEquity > 0) barReturns.push((mtm - prevEquity) / prevEquity);
    prevEquity = mtm;

    rawEquity.push({
      at: b.at,
      label: fmtLabel(b.at),
      equity: round(mtm, 2),
      buyHoldEquity: round(risk.initialCapital * (b.close / firstClose), 2),
      drawdownPct: round(-ddPct, 2),
    });
  }

  // Metrics aggregation
  const totalTrades = trades.length;
  const wins = trades.filter(t => t.netPnl > 0);
  const losses = trades.filter(t => t.netPnl <= 0);
  const grossProfit = wins.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
  const netProfit = equity - risk.initialCapital;
  const netReturnPct = (netProfit / risk.initialCapital) * 100;
  const buyHoldReturnPct =
    bars.length >= 2 && firstClose > 0
      ? ((bars[n - 1].close - firstClose) / firstClose) * 100
      : 0;

  const spanYears =
    bars.length >= 2
      ? Math.max(1 / 365, (bars[n - 1].at - bars[0].at) / (365.25 * 86_400_000))
      : 1;
  const cagrPct =
    equity > 0 && risk.initialCapital > 0
      ? (Math.pow(equity / risk.initialCapital, 1 / spanYears) - 1) * 100
      : 0;

  const avgWinPct = wins.length
    ? wins.reduce((s, t) => s + t.returnPct, 0) / wins.length
    : 0;
  const avgLossPct = losses.length
    ? Math.abs(losses.reduce((s, t) => s + t.returnPct, 0) / losses.length)
    : 0;
  const payoffRatio = avgLossPct > 0 ? avgWinPct / avgLossPct : wins.length ? 3 : 0;
  const profitFactor =
    grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 5 : 0;

  const expectancyValue = totalTrades ? netProfit / totalTrades : 0;
  const expectancyR = totalTrades
    ? trades.reduce((s, t) => s + t.rMultiple, 0) / totalTrades
    : 0;

  // Annualization factor based on bar interval
  const barsPerYear =
    interval === "5m"
      ? 252 * 75
      : interval === "15m"
        ? 252 * 25
        : interval === "1h" || interval === "60m"
          ? 252 * 6.5
          : interval === "1wk"
            ? 52
            : 252;

  const meanR = barReturns.length
    ? barReturns.reduce((s, r) => s + r, 0) / barReturns.length
    : 0;
  const varR = barReturns.length
    ? barReturns.reduce((s, r) => s + (r - meanR) ** 2, 0) / barReturns.length
    : 0;
  const stdR = Math.sqrt(varR);
  const sharpeRatio = stdR > 1e-10 ? (meanR / stdR) * Math.sqrt(barsPerYear) : 0;

  const downVar = barReturns.length
    ? barReturns.reduce((s, r) => s + (r < 0 ? r * r : 0), 0) / barReturns.length
    : 0;
  const downStd = Math.sqrt(downVar);
  const sortinoRatio =
    downStd > 1e-10 ? (meanR / downStd) * Math.sqrt(barsPerYear) : 0;

  const calmarRatio = maxDdPct > 0.1 ? cagrPct / maxDdPct : 0;
  const recoveryFactor = maxDdPct > 0.1 ? netReturnPct / maxDdPct : 0;

  const totalCostsPaid = trades.reduce((s, t) => s + t.costs, 0);
  const grossTotal = trades.reduce((s, t) => s + Math.max(0, t.grossPnl), 0);
  const costDragPct = grossTotal > 0 ? (totalCostsPaid / grossTotal) * 100 : 0;

  const longList = trades.filter(t => t.side === "LONG");
  const shortList = trades.filter(t => t.side === "SHORT");
  const exitBreakdown: Record<string, number> = {};
  for (const t of trades) {
    exitBreakdown[t.exitReason] = (exitBreakdown[t.exitReason] ?? 0) + 1;
  }

  // Monthly returns
  const monthMap = new Map<string, { pnl: number; trades: number }>();
  for (const t of trades) {
    const m = new Date(t.exitAt + 330 * 60_000).toISOString().slice(0, 7);
    const cur = monthMap.get(m) ?? { pnl: 0, trades: 0 };
    cur.pnl += t.netPnl;
    cur.trades += 1;
    monthMap.set(m, cur);
  }
  const monthlyReturns: AlgoMonthlyReturn[] = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      returnPct: round((v.pnl / risk.initialCapital) * 100, 2),
      trades: v.trades,
    }));

  // Downsample equity curve cleanly to <= 220 points for fast Recharts rendering
  const equityCurve = downsampleEquity(rawEquity, 220);

  return {
    metrics: {
      netReturnPct: round(netReturnPct, 2),
      buyHoldReturnPct: round(buyHoldReturnPct, 2),
      alphaPct: round(netReturnPct - buyHoldReturnPct, 2),
      cagrPct: round(Math.max(-99, Math.min(999, cagrPct)), 2),
      finalEquity: round(equity, 2),
      netProfit: round(netProfit, 2),
      totalTrades,
      winningTrades: wins.length,
      losingTrades: losses.length,
      winRatePct: totalTrades ? round((wins.length / totalTrades) * 100, 2) : 0,
      avgWinPct: round(avgWinPct, 2),
      avgLossPct: round(avgLossPct, 2),
      payoffRatio: round(payoffRatio, 2),
      profitFactor: round(Math.min(99, profitFactor), 2),
      expectancyValue: round(expectancyValue, 2),
      expectancyR: round(expectancyR, 2),
      maxDrawdownPct: round(maxDdPct, 2),
      maxDrawdownBars: maxDdBars,
      recoveryFactor: round(recoveryFactor, 2),
      sharpeRatio: round(sharpeRatio, 2),
      sortinoRatio: round(sortinoRatio, 2),
      calmarRatio: round(Math.max(-50, Math.min(50, calmarRatio)), 2),
      totalCostsPaid: round(totalCostsPaid, 2),
      costDragPct: round(costDragPct, 2),
      avgHoldBars: totalTrades
        ? round(trades.reduce((s, t) => s + t.holdBars, 0) / totalTrades, 1)
        : 0,
      longTrades: longList.length,
      longWinRatePct: longList.length
        ? round(
            (longList.filter(t => t.netPnl > 0).length / longList.length) * 100,
            1
          )
        : 0,
      shortTrades: shortList.length,
      shortWinRatePct: shortList.length
        ? round(
            (shortList.filter(t => t.netPnl > 0).length / shortList.length) *
              100,
            1
          )
        : 0,
      exitBreakdown,
    },
    trades,
    equityCurve,
    monthlyReturns,
  };
}

function downsampleEquity(
  pts: AlgoEquityPoint[],
  maxPoints: number
): AlgoEquityPoint[] {
  if (pts.length <= maxPoints) return pts;
  const out: AlgoEquityPoint[] = [pts[0]];
  const step = (pts.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    out.push(pts[Math.round(i * step)]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/* ---------- Walk-Forward 70/30 In-Sample vs Out-of-Sample Check ---------- */

export function runWalkForwardSplit(
  bars: OhlcvBar[],
  strategy: AlgoStrategySpec,
  risk: AlgoRiskConfig,
  interval: string,
  splitPct = 70
): WalkForwardSplit {
  const splitIdx = Math.max(30, Math.floor((bars.length * splitPct) / 100));
  const isBars = bars.slice(0, splitIdx);
  const oosBars = bars.slice(Math.max(0, splitIdx - 25)); // warmup overlap trimmed by trades check

  const isSim = simulateCore(isBars, strategy, risk, interval);
  const oosSim = simulateCore(oosBars, strategy, risk, interval);

  const notes: string[] = [];
  let overfitRisk: WalkForwardSplit["overfitRisk"] = "LOW";
  let overfitScore = 20;

  if (isSim.metrics.totalTrades < 4 || oosSim.metrics.totalTrades < 2) {
    overfitRisk = "INSUFFICIENT_TRADES";
    overfitScore = 50;
    notes.push(
      "Too few completed trades across the 70/30 split for statistical confidence. Test a longer range or shorter timeframe."
    );
  } else {
    const sharpeDrop = isSim.metrics.sharpeRatio - oosSim.metrics.sharpeRatio;
    const isProfitable = isSim.metrics.netReturnPct > 0;
    const oosProfitable = oosSim.metrics.netReturnPct > 0;

    if (isProfitable && !oosProfitable) {
      overfitRisk = "HIGH";
      overfitScore = 82;
      notes.push(
        `Profitable in-sample (${isSim.metrics.netReturnPct}%) but turned negative out-of-sample (${oosSim.metrics.netReturnPct}%). Classic curve-fitting / regime shift warning.`
      );
    } else if (sharpeDrop > 0.9 || oosSim.metrics.profitFactor < 0.95) {
      overfitRisk = "MODERATE";
      overfitScore = 56;
      notes.push(
        `Out-of-sample Sharpe degraded by ${round(sharpeDrop, 2)} vs in-sample. Consider adding a regime filter before trusting this algo.`
      );
    } else if (oosProfitable) {
      overfitRisk = "LOW";
      overfitScore = 18;
      notes.push(
        `Strategy held positive edge out-of-sample (${oosSim.metrics.netReturnPct}%, PF ${oosSim.metrics.profitFactor}).`
      );
    } else {
      overfitRisk = "MODERATE";
      overfitScore = 62;
      notes.push(
        "Strategy struggled in both in-sample and out-of-sample periods on this ticker/timeframe."
      );
    }
  }

  return {
    splitPct,
    inSampleBars: isBars.length,
    outOfSampleBars: Math.max(0, bars.length - splitIdx),
    inSample: {
      trades: isSim.metrics.totalTrades,
      netReturnPct: isSim.metrics.netReturnPct,
      winRatePct: isSim.metrics.winRatePct,
      profitFactor: isSim.metrics.profitFactor,
      sharpeRatio: isSim.metrics.sharpeRatio,
      maxDrawdownPct: isSim.metrics.maxDrawdownPct,
    },
    outOfSample: {
      trades: oosSim.metrics.totalTrades,
      netReturnPct: oosSim.metrics.netReturnPct,
      winRatePct: oosSim.metrics.winRatePct,
      profitFactor: oosSim.metrics.profitFactor,
      sharpeRatio: oosSim.metrics.sharpeRatio,
      maxDrawdownPct: oosSim.metrics.maxDrawdownPct,
    },
    overfitRisk,
    overfitScore,
    notes,
  };
}

/* ---------- Deterministic 250-Run Monte Carlo Trade-Order Simulation ---------- */

function mulberry32(seed: number) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function pctile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor((p / 100) * (sorted.length - 1)))
  );
  return sorted[idx];
}

export function runMonteCarloSimulation(
  trades: AlgoTradeRecord[],
  initialCapital: number,
  runs = 250
): MonteCarloSummary {
  if (trades.length < 2) {
    const eq = trades.reduce((s, t) => s + t.netPnl, initialCapital);
    const ret = ((eq - initialCapital) / initialCapital) * 100;
    return {
      runs: 0,
      p5FinalEquity: round(eq, 2),
      p25FinalEquity: round(eq, 2),
      p50FinalEquity: round(eq, 2),
      p75FinalEquity: round(eq, 2),
      p95FinalEquity: round(eq, 2),
      p5ReturnPct: round(ret, 2),
      p50ReturnPct: round(ret, 2),
      p95ReturnPct: round(ret, 2),
      probProfitPct: ret > 0 ? 100 : 0,
      p95MaxDrawdownPct: 0,
      medianMaxDrawdownPct: 0,
    };
  }

  const rng = mulberry32(20260419 + trades.length * 131);
  const returns = trades.map(t => t.netPnl / initialCapital);
  const finals: number[] = [];
  const maxDds: number[] = [];
  let profitable = 0;

  for (let r = 0; r < runs; r++) {
    // Bootstrap with replacement for genuine outcome variance + drawdown distribution
    let eq = initialCapital;
    let peak = eq;
    let maxDd = 0;
    for (let k = 0; k < returns.length; k++) {
      const idx = Math.floor(rng() * returns.length);
      eq = Math.max(initialCapital * 0.05, eq * (1 + returns[idx]));
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
    }
    finals.push(eq);
    maxDds.push(maxDd);
    if (eq > initialCapital) profitable++;
  }

  finals.sort((a, b) => a - b);
  maxDds.sort((a, b) => a - b);

  const p5 = pctile(finals, 5);
  const p25 = pctile(finals, 25);
  const p50 = pctile(finals, 50);
  const p75 = pctile(finals, 75);
  const p95 = pctile(finals, 95);

  return {
    runs,
    p5FinalEquity: round(p5, 2),
    p25FinalEquity: round(p25, 2),
    p50FinalEquity: round(p50, 2),
    p75FinalEquity: round(p75, 2),
    p95FinalEquity: round(p95, 2),
    p5ReturnPct: round(((p5 - initialCapital) / initialCapital) * 100, 2),
    p50ReturnPct: round(((p50 - initialCapital) / initialCapital) * 100, 2),
    p95ReturnPct: round(((p95 - initialCapital) / initialCapital) * 100, 2),
    probProfitPct: round((profitable / runs) * 100, 1),
    p95MaxDrawdownPct: round(pctile(maxDds, 95), 2),
    medianMaxDrawdownPct: round(pctile(maxDds, 50), 2),
  };
}

/* ---------- Stop-Loss × Take-Profit Parameter Sensitivity Stress Grid ---------- */

export function runSensitivitySweep(
  bars: OhlcvBar[],
  strategy: AlgoStrategySpec,
  risk: AlgoRiskConfig,
  interval: string,
  cache: IndicatorCache
): SensitivitySummary {
  const stopMults = [0.75, 1.0, 1.25, 1.5];
  const targetMults = [0.75, 1.0, 1.25, 1.5];
  const baseStop = risk.stopLossValue || 1.5;
  const baseTarget = risk.takeProfitValue || 2.5;
  const cells: SensitivityCell[] = [];

  for (const sm of stopMults) {
    for (const tm of targetMults) {
      const sv = round(baseStop * sm, 2);
      const tv = round(baseTarget * tm, 2);
      const sim = simulateCore(
        bars,
        strategy,
        {
          ...risk,
          stopLossValue: sv,
          takeProfitValue: tv,
        },
        interval,
        cache
      );
      cells.push({
        stopMult: sm,
        targetMult: tm,
        stopValue: sv,
        targetValue: tv,
        trades: sim.metrics.totalTrades,
        netReturnPct: sim.metrics.netReturnPct,
        profitFactor: sim.metrics.profitFactor,
        sharpeRatio: sim.metrics.sharpeRatio,
        maxDrawdownPct: sim.metrics.maxDrawdownPct,
      });
    }
  }

  const profitableCells = cells.filter(c => c.netReturnPct > 0).length;
  const profitableCellsPct = round((profitableCells / cells.length) * 100, 1);
  const avgSharpe =
    cells.reduce((s, c) => s + Math.max(0, c.sharpeRatio), 0) / cells.length;
  const stabilityScore = round(
    Math.min(100, profitableCellsPct * 0.7 + Math.min(30, avgSharpe * 15)),
    0
  );

  return {
    baseStop,
    baseTarget,
    profitableCellsPct,
    stabilityScore,
    cells,
  };
}

/* ---------- Full Single-Strategy Backtest + All Stress Suites ---------- */

export function runAlgoBacktest(params: {
  bars: OhlcvBar[];
  symbol: string;
  displayName: string;
  currency: string;
  interval: string;
  range: string;
  strategy: AlgoStrategySpec;
  risk?: Partial<AlgoRiskConfig>;
  dataSource?: string;
}): AlgoBacktestResult {
  const {
    bars,
    symbol,
    displayName,
    currency,
    interval,
    range,
    strategy,
    dataSource = "Yahoo Finance Live OHLCV",
  } = params;

  const risk = algoRiskConfigSchema.parse({
    ...(strategy.defaultRisk ?? {}),
    ...(params.risk ?? {}),
  });

  const cache = new IndicatorCache(bars, interval);
  const sim = simulateCore(bars, strategy, risk, interval, cache);
  const walkForward = runWalkForwardSplit(bars, strategy, risk, interval, 70);
  const monteCarlo = runMonteCarloSimulation(sim.trades, risk.initialCapital, 250);
  const sensitivity = runSensitivitySweep(bars, strategy, risk, interval, cache);

  return {
    symbol,
    displayName,
    currency,
    interval,
    range,
    barsCount: bars.length,
    fromAt: bars[0]?.at ?? 0,
    toAt: bars[bars.length - 1]?.at ?? 0,
    strategy,
    risk,
    metrics: sim.metrics,
    equityCurve: sim.equityCurve,
    monthlyReturns: sim.monthlyReturns,
    trades: sim.trades,
    walkForward,
    monteCarlo,
    sensitivity,
    dataSource,
    asOf: Date.now(),
  };
}

/* ---------- Head-to-Head Multi-Algo Arena ---------- */

export function compareAlgos(params: {
  bars: OhlcvBar[];
  symbol: string;
  displayName: string;
  currency: string;
  interval: string;
  range: string;
  strategies: AlgoStrategySpec[];
  risk?: Partial<AlgoRiskConfig>;
}): AlgoArenaResult {
  const { bars, symbol, displayName, currency, interval, range, strategies } = params;
  const cache = new IndicatorCache(bars, interval);

  const sims = strategies.map(strategy => {
    const risk = algoRiskConfigSchema.parse({
      ...(strategy.defaultRisk ?? {}),
      ...(params.risk ?? {}),
    });
    const sim = simulateCore(bars, strategy, risk, interval, cache);
    const wf = runWalkForwardSplit(bars, strategy, risk, interval, 70);
    // Institutional composite score (balances Sharpe, Return, Profit Factor, Drawdown, OOS)
    const compositeScore = round(
      sim.metrics.sharpeRatio * 24 +
        Math.min(40, Math.max(-30, sim.metrics.netReturnPct * 0.8)) +
        Math.min(25, sim.metrics.profitFactor * 8) -
        sim.metrics.maxDrawdownPct * 0.9 +
        (wf.overfitRisk === "LOW" ? 12 : wf.overfitRisk === "HIGH" ? -12 : 0),
      1
    );
    return { strategy, sim, wf, compositeScore };
  });

  const sorted = [...sims].sort((a, b) => b.compositeScore - a.compositeScore);

  const entries: AlgoArenaEntry[] = sorted.map((item, idx) => ({
    strategyId: item.strategy.id,
    name: item.strategy.name,
    author: item.strategy.author,
    category: item.strategy.category,
    rank: idx + 1,
    compositeScore: item.compositeScore,
    metrics: item.sim.metrics,
    walkForwardRisk: item.wf.overfitRisk,
    oosReturnPct: item.wf.outOfSample.netReturnPct,
  }));

  // Build aligned equity overlay chart (normalized to % return from 0%)
  const refCurve = sorted[0]?.sim.equityCurve ?? [];
  const baseCap = params.risk?.initialCapital ?? 1_000_000;
  const equityOverlay: Array<Record<string, number | string>> = refCurve.map(
    (pt, idx) => {
      const row: Record<string, number | string> = {
        label: pt.label,
        buyHold: round(((pt.buyHoldEquity - baseCap) / baseCap) * 100, 2),
      };
      for (const s of sorted) {
        const eqPt = s.sim.equityCurve[idx];
        row[s.strategy.id] = eqPt
          ? round(((eqPt.equity - baseCap) / baseCap) * 100, 2)
          : 0;
      }
      return row;
    }
  );

  const buyHoldReturnPct = sorted[0]?.sim.metrics.buyHoldReturnPct ?? 0;
  const winner = entries[0];
  const winnerSummary = winner
    ? `${winner.name} (${winner.author}) ranked #1 with ${winner.metrics.netReturnPct >= 0 ? "+" : ""}${winner.metrics.netReturnPct}% net return, Sharpe ${winner.metrics.sharpeRatio}, Profit Factor ${winner.metrics.profitFactor}, and ${winner.metrics.maxDrawdownPct}% max drawdown vs ${buyHoldReturnPct >= 0 ? "+" : ""}${buyHoldReturnPct}% Buy & Hold.`
    : "No strategies compared.";

  return {
    symbol,
    displayName,
    currency,
    interval,
    range,
    barsCount: bars.length,
    buyHoldReturnPct,
    entries,
    equityOverlay,
    winnerSummary,
    asOf: Date.now(),
  };
}

/* ---------- Automated Quant Failure Diagnosis & Backtested Improved Variants ---------- */

function cloneWithExtraCondition(
  strategy: AlgoStrategySpec,
  suffix: string,
  nameAdd: string,
  longCond: AlgoCondition,
  shortCond?: AlgoCondition
): AlgoStrategySpec {
  return {
    ...strategy,
    id: `${strategy.id}-${suffix}`,
    name: `${strategy.name} ${nameAdd}`,
    author: "ZEE-BOT Auto-Optimizer",
    longEntry: strategy.longEntry
      ? {
          mode: "ALL",
          conditions: [...strategy.longEntry.conditions, longCond],
        }
      : undefined,
    shortEntry:
      strategy.shortEntry && shortCond
        ? {
            mode: "ALL",
            conditions: [...strategy.shortEntry.conditions, shortCond],
          }
        : strategy.shortEntry,
  };
}

export function diagnoseAndImproveAlgo(params: {
  bars: OhlcvBar[];
  symbol: string;
  interval: string;
  range: string;
  strategy: AlgoStrategySpec;
  risk?: Partial<AlgoRiskConfig>;
}): AlgoDiagnosisReport {
  const { bars, symbol, interval, range, strategy } = params;
  const baseRisk = algoRiskConfigSchema.parse({
    ...(strategy.defaultRisk ?? {}),
    ...(params.risk ?? {}),
  });

  const cache = new IndicatorCache(bars, interval);
  const baseSim = simulateCore(bars, strategy, baseRisk, interval, cache);
  const baseWf = runWalkForwardSplit(bars, strategy, baseRisk, interval, 70);
  const m = baseSim.metrics;

  const findings: AlgoDiagnosisFinding[] = [];

  if (m.totalTrades < 5) {
    findings.push({
      severity: "HIGH",
      title: "Low Statistical Sample Size",
      detail: `Only ${m.totalTrades} trade(s) fired over ${bars.length} bars. Decisions on fewer than 15 trades carry high luck variance.`,
      recommendation:
        "Test on a wider range (2y/5y daily or 1mo/15m) or relax overly restrictive entry conditions.",
    });
  }

  const slCount = m.exitBreakdown["SL"] ?? 0;
  if (m.totalTrades >= 4 && slCount / m.totalTrades > 0.55) {
    findings.push({
      severity: "HIGH",
      title: "High Stop-Out Rate (Whipsaw / Tight Stop)",
      detail: `${round((slCount / m.totalTrades) * 100, 1)}% of trades exited via Stop-Loss (${slCount}/${m.totalTrades}).`,
      recommendation:
        "Widen stop to 2.0× ATR or add an ADX > 20 / EMA-200 regime filter to skip sideways chop.",
    });
  }

  if (m.costDragPct > 18) {
    findings.push({
      severity: "MEDIUM",
      title: "Heavy Indian Brokerage / STT Cost Drag",
      detail: `Estimated transaction costs (₹${m.totalCostsPaid.toLocaleString("en-IN")}) consumed ${m.costDragPct}% of gross winning profit.`,
      recommendation:
        "Reduce over-trading with RVOL > 1.2 confirmation or target a wider 2.5R–3R payoff per trade.",
    });
  }

  if (m.shortTrades >= 3 && m.shortWinRatePct < 38 && m.longWinRatePct > m.shortWinRatePct + 10) {
    findings.push({
      severity: "MEDIUM",
      title: "Short Leg Underperforming Long Leg",
      detail: `Long win rate is ${m.longWinRatePct}% (${m.longTrades} trades) vs Short win rate ${m.shortWinRatePct}% (${m.shortTrades} trades).`,
      recommendation:
        "Restrict the strategy to LONG-only in structural equity uptrends or require Close < EMA(200) for shorts.",
    });
  }

  if (baseWf.overfitRisk === "HIGH") {
    findings.push({
      severity: "HIGH",
      title: "Out-of-Sample Degradation Detected",
      detail: `In-Sample return was ${baseWf.inSample.netReturnPct}% vs Out-of-Sample ${baseWf.outOfSample.netReturnPct}%.`,
      recommendation:
        "Avoid tuning indicators to past peaks; use regime filtering + ATR trailing stops for cross-regime stability.",
    });
  }

  if (m.payoffRatio < 1.2 && m.winRatePct < 55) {
    findings.push({
      severity: "MEDIUM",
      title: "Weak Risk-Reward Asymmetry",
      detail: `Average winner (+${m.avgWinPct}%) is too close to average loser (-${m.avgLossPct}%), payoff ${m.payoffRatio}x.`,
      recommendation:
        "Let winners run with a 2× ATR trailing stop and 2.5R+ take profit target.",
    });
  }

  if (findings.length === 0) {
    findings.push({
      severity: "INFO",
      title: "Healthy Baseline Profile",
      detail: `Baseline achieved ${m.netReturnPct}% net return, Sharpe ${m.sharpeRatio}, Profit Factor ${m.profitFactor}, and ${m.maxDrawdownPct}% max drawdown.`,
      recommendation:
        "Compare the automated regime/trailing-stop variants below to see if risk-adjusted returns improve further.",
    });
  }

  // Construct 4 concrete, actually backtested improved variants!
  const candidates: Array<{
    id: string;
    label: string;
    changeSummary: string;
    strategy: AlgoStrategySpec;
    risk: AlgoRiskConfig;
  }> = [
    {
      id: "var-ema200-regime",
      label: "+ EMA-200 Macro Trend Filter",
      changeSummary:
        "Adds Close > EMA(200) for longs (and Close < EMA(200) for shorts) to avoid counter-trend whipsaws.",
      strategy: cloneWithExtraCondition(
        strategy,
        "ema200",
        "(+EMA200 Filter)",
        {
          left: { indicator: "CLOSE" },
          op: "GT",
          right: { indicator: "EMA", period: 200 },
        },
        {
          left: { indicator: "CLOSE" },
          op: "LT",
          right: { indicator: "EMA", period: 200 },
        }
      ),
      risk: baseRisk,
    },
    {
      id: "var-adx-chop",
      label: "+ ADX(14) > 20 Chop Filter",
      changeSummary:
        "Requires ADX(14) > 20 at entry so the strategy skips low-conviction sideways consolidation.",
      strategy: cloneWithExtraCondition(
        strategy,
        "adx20",
        "(+ADX>20 Filter)",
        {
          left: { indicator: "ADX", period: 14 },
          op: "GT",
          right: { indicator: "CONST", value: 20 },
        },
        {
          left: { indicator: "ADX", period: 14 },
          op: "GT",
          right: { indicator: "CONST", value: 20 },
        }
      ),
      risk: baseRisk,
    },
    {
      id: "var-atr-trail",
      label: "+ 2× ATR Trailing Stop & 3R Target",
      changeSummary:
        "Widens initial stop to 2.0× ATR, adds a 2.0× ATR trailing stop, and raises target to 3.0R to capture fat-tail trends.",
      strategy: {
        ...strategy,
        id: `${strategy.id}-trail`,
        name: `${strategy.name} (+ATR Trail)`,
        author: "ZEE-BOT Auto-Optimizer",
      },
      risk: {
        ...baseRisk,
        stopLossType: "ATR",
        stopLossValue: 2.0,
        takeProfitType: "RR",
        takeProfitValue: 3.0,
        trailingStopAtr: 2.0,
      },
    },
    {
      id: "var-rvol-confirm",
      label: "+ RVOL > 1.2 Institutional Volume Filter",
      changeSummary:
        "Only triggers entries when bar volume exceeds 1.2× its 20-bar average, filtering weak retail fakeouts.",
      strategy: cloneWithExtraCondition(
        strategy,
        "rvol12",
        "(+RVOL>1.2)",
        {
          left: { indicator: "RVOL", period: 20 },
          op: "GT",
          right: { indicator: "CONST", value: 1.2 },
        },
        {
          left: { indicator: "RVOL", period: 20 },
          op: "GT",
          right: { indicator: "CONST", value: 1.2 },
        }
      ),
      risk: baseRisk,
    },
  ];

  const variants: AlgoImprovedVariant[] = candidates
    .map(c => {
      const sim = simulateCore(bars, c.strategy, c.risk, interval, cache);
      const vm = sim.metrics;
      const deltaReturnPct = round(vm.netReturnPct - m.netReturnPct, 2);
      const deltaSharpe = round(vm.sharpeRatio - m.sharpeRatio, 2);
      const deltaMaxDrawdownPct = round(vm.maxDrawdownPct - m.maxDrawdownPct, 2);
      const deltaProfitFactor = round(vm.profitFactor - m.profitFactor, 2);
      const improved =
        vm.totalTrades >= 2 &&
        (deltaSharpe > 0.05 ||
          (deltaReturnPct > 0.5 && deltaMaxDrawdownPct <= 1));
      return {
        ...c,
        metrics: vm,
        deltaReturnPct,
        deltaSharpe,
        deltaMaxDrawdownPct,
        deltaProfitFactor,
        improved,
      };
    })
    .sort((a, b) => b.deltaSharpe - a.deltaSharpe || b.deltaReturnPct - a.deltaReturnPct);

  return {
    symbol,
    interval,
    range,
    baseMetrics: m,
    baseWalkForward: baseWf,
    findings,
    variants,
    aiCommentary: null,
    asOf: Date.now(),
  };
}
