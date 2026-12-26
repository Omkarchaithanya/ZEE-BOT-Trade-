import type {
  ChartOverlayPoint,
  OhlcvBar,
  QuantTechnicals,
} from "../../shared/financialResearch";

const round = (v: number | null, digits = 2): number | null => {
  if (v === null || !Number.isFinite(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

export function computeSmaSeries(
  values: number[],
  period: number
): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function computeEmaSeries(
  values: number[],
  period: number
): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  let ema = seed / period;
  out[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

/** Wilder's smoothed RSI(period). */
export function computeRsiSeries(
  closes: number[],
  period = 14
): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gainSum += diff;
    else lossSum += -diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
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

export function computeMacdSeries(
  closes: number[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): {
  line: Array<number | null>;
  signal: Array<number | null>;
  histogram: Array<number | null>;
} {
  const emaFast = computeEmaSeries(closes, fast);
  const emaSlow = computeEmaSeries(closes, slow);
  const line: Array<number | null> = closes.map((_, i) =>
    emaFast[i] !== null && emaSlow[i] !== null
      ? (emaFast[i] as number) - (emaSlow[i] as number)
      : null
  );

  const validLineValues: number[] = [];
  const validIndices: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== null) {
      validLineValues.push(line[i] as number);
      validIndices.push(i);
    }
  }

  const signal: Array<number | null> = new Array(closes.length).fill(null);
  const histogram: Array<number | null> = new Array(closes.length).fill(null);
  const sigEma = computeEmaSeries(validLineValues, signalPeriod);

  for (let j = 0; j < sigEma.length; j++) {
    const idx = validIndices[j];
    const s = sigEma[j];
    if (s !== null && line[idx] !== null) {
      signal[idx] = s;
      histogram[idx] = (line[idx] as number) - s;
    }
  }

  return { line, signal, histogram };
}

export function computeBollingerSeries(
  closes: number[],
  period = 20,
  stdDevMult = 2
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const middle = computeSmaSeries(closes, period);
  const upper: Array<number | null> = new Array(closes.length).fill(null);
  const lower: Array<number | null> = new Array(closes.length).fill(null);

  for (let i = period - 1; i < closes.length; i++) {
    const mean = middle[i];
    if (mean === null) continue;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / period);
    upper[i] = mean + stdDevMult * std;
    lower[i] = mean - stdDevMult * std;
  }

  return { upper, middle, lower };
}

export function computeAtrSeries(
  bars: OhlcvBar[],
  period = 14
): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length <= period) return out;

  const tr: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i++) {
    const prevClose = bars[i - 1].close;
    tr.push(
      Math.max(
        bars[i].high - bars[i].low,
        Math.abs(bars[i].high - prevClose),
        Math.abs(bars[i].low - prevClose)
      )
    );
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  let atr = sum / period;
  out[period] = atr;
  for (let i = period + 1; i < bars.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

/** Rolling/cumulative session VWAP over the supplied bars (resetting daily for intraday data when dates differ). */
export function computeVwapSeries(bars: OhlcvBar[]): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  let cumPv = 0;
  let cumVol = 0;
  let lastDay = "";
  const isIntraday =
    bars.length >= 2 && bars[1].at - bars[0].at < 12 * 60 * 60 * 1000;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const day = b.date.slice(0, 10);
    if (isIntraday && day !== lastDay) {
      cumPv = 0;
      cumVol = 0;
      lastDay = day;
    }
    const typical = (b.high + b.low + b.close) / 3;
    const vol = Math.max(0, b.volume || 0);
    cumPv += typical * vol;
    cumVol += vol;
    out[i] = cumVol > 0 ? cumPv / cumVol : null;
  }
  return out;
}

export function buildChartOverlaySeries(bars: OhlcvBar[]): ChartOverlayPoint[] {
  const closes = bars.map(b => b.close);
  const ema9 = computeEmaSeries(closes, 9);
  const ema21 = computeEmaSeries(closes, 21);
  const ema50 = computeEmaSeries(closes, 50);
  const ema200 = computeEmaSeries(closes, 200);
  const bb = computeBollingerSeries(closes, 20, 2);
  const vwap = computeVwapSeries(bars);
  const rsi14 = computeRsiSeries(closes, 14);
  const macd = computeMacdSeries(closes, 12, 26, 9);

  return bars.map((b, i) => ({
    ...b,
    ema9: round(ema9[i], 2),
    ema21: round(ema21[i], 2),
    ema50: round(ema50[i], 2),
    ema200: round(ema200[i], 2),
    bbUpper: round(bb.upper[i], 2),
    bbMid: round(bb.middle[i], 2),
    bbLower: round(bb.lower[i], 2),
    vwap: round(vwap[i], 2),
    rsi14: round(rsi14[i], 2),
    macd: round(macd.line[i], 3),
    macdSignal: round(macd.signal[i], 3),
    macdHistogram: round(macd.histogram[i], 3),
  }));
}

function returnOverDays(bars: OhlcvBar[], daysBack: number): number | null {
  if (bars.length < 2) return null;
  const last = bars[bars.length - 1];
  const targetAt = last.at - daysBack * 24 * 60 * 60 * 1000;
  let ref: OhlcvBar | null = null;
  for (let i = bars.length - 2; i >= 0; i--) {
    if (bars[i].at <= targetAt) {
      ref = bars[i];
      break;
    }
  }
  if (!ref || ref.close <= 0) return null;
  return ((last.close - ref.close) / ref.close) * 100;
}

function returnYtd(bars: OhlcvBar[]): number | null {
  if (bars.length < 2) return null;
  const last = bars[bars.length - 1];
  const year = new Date(last.at).getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  let ref: OhlcvBar | null = null;
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].at >= jan1) {
      ref = i > 0 ? bars[i - 1] : bars[i];
      break;
    }
  }
  if (!ref || ref.close <= 0 || ref === last) return null;
  return ((last.close - ref.close) / ref.close) * 100;
}

export function computeQuantTechnicals(
  bars: OhlcvBar[],
  opts?: {
    livePrice?: number;
    previousClose?: number;
    fiftyTwoWeekHigh?: number | null;
    fiftyTwoWeekLow?: number | null;
  }
): QuantTechnicals {
  if (bars.length === 0) {
    const lp = opts?.livePrice ?? 0;
    const pc = opts?.previousClose ?? lp;
    const ch = lp - pc;
    const chPct = pc > 0 ? (ch / pc) * 100 : 0;
    return {
      lastPrice: round(lp, 2) ?? 0,
      previousClose: round(pc, 2) ?? 0,
      change: round(ch, 2) ?? 0,
      changePct: round(chPct, 2) ?? 0,
      ema9: null,
      ema21: null,
      ema50: null,
      ema200: null,
      sma20: null,
      sma50: null,
      sma200: null,
      rsi14: null,
      rsiZone: "insufficient",
      macd: { line: null, signal: null, histogram: null, crossover: "neutral" },
      bollinger: {
        upper: null,
        middle: null,
        lower: null,
        bandwidthPct: null,
        percentB: null,
      },
      atr14: null,
      atrPct: null,
      vwap: null,
      relativeVolume: null,
      high52w: opts?.fiftyTwoWeekHigh ?? null,
      low52w: opts?.fiftyTwoWeekLow ?? null,
      range52wPositionPct: null,
      annualizedVolatilityPct: null,
      maxDrawdownPct: null,
      returns: { d1: null, w1: null, m1: null, m3: null, ytd: null, y1: null },
      pivots: {
        pivot: null,
        support1: null,
        support2: null,
        resistance1: null,
        resistance2: null,
      },
      trendAlignment: "mixed",
      bias: "neutral",
      biasScore: 0,
      signals: ["Insufficient historical bars to compute indicators."],
      barCount: 0,
    };
  }

  const closes = bars.map(b => b.close);
  const lastIdx = bars.length - 1;
  const lastBar = bars[lastIdx];
  const prevBar = bars.length >= 2 ? bars[lastIdx - 1] : lastBar;

  const lastPrice = opts?.livePrice ?? lastBar.close;
  const previousClose = opts?.previousClose ?? prevBar.close;
  const change = lastPrice - previousClose;
  const changePct = previousClose > 0 ? (change / previousClose) * 100 : 0;

  const ema9Val = computeEmaSeries(closes, 9)[lastIdx];
  const ema21Val = computeEmaSeries(closes, 21)[lastIdx];
  const ema50Val = computeEmaSeries(closes, 50)[lastIdx];
  const ema200Val = computeEmaSeries(closes, 200)[lastIdx];
  const sma20Val = computeSmaSeries(closes, 20)[lastIdx];
  const sma50Val = computeSmaSeries(closes, 50)[lastIdx];
  const sma200Val = computeSmaSeries(closes, 200)[lastIdx];

  const rsiSeries = computeRsiSeries(closes, 14);
  const rsi14Val = rsiSeries[lastIdx];
  const rsiZone: QuantTechnicals["rsiZone"] =
    rsi14Val === null
      ? "insufficient"
      : rsi14Val < 30
        ? "oversold"
        : rsi14Val > 70
          ? "overbought"
          : "neutral";

  const macdSeries = computeMacdSeries(closes, 12, 26, 9);
  const macdLine = macdSeries.line[lastIdx];
  const macdSig = macdSeries.signal[lastIdx];
  const macdHist = macdSeries.histogram[lastIdx];
  const macdCrossover: "bullish" | "bearish" | "neutral" =
    macdLine !== null && macdSig !== null
      ? macdLine > macdSig
        ? "bullish"
        : macdLine < macdSig
          ? "bearish"
          : "neutral"
      : "neutral";

  const bbSeries = computeBollingerSeries(closes, 20, 2);
  const bbUp = bbSeries.upper[lastIdx];
  const bbMid = bbSeries.middle[lastIdx];
  const bbLow = bbSeries.lower[lastIdx];
  const bbBandwidth =
    bbUp !== null && bbLow !== null && bbMid && bbMid > 0
      ? ((bbUp - bbLow) / bbMid) * 100
      : null;
  const bbPercentB =
    bbUp !== null && bbLow !== null && bbUp > bbLow
      ? ((lastPrice - bbLow) / (bbUp - bbLow)) * 100
      : null;

  const atr14Val = computeAtrSeries(bars, 14)[lastIdx];
  const atrPct =
    atr14Val !== null && lastPrice > 0 ? (atr14Val / lastPrice) * 100 : null;
  const vwapVal = computeVwapSeries(bars)[lastIdx];

  // Relative volume vs 20-bar average volume
  let relativeVolume: number | null = null;
  if (bars.length >= 5) {
    const window = bars.slice(Math.max(0, bars.length - 21), bars.length - 1);
    const validVols = window.map(b => b.volume).filter(v => v > 0);
    if (validVols.length > 0 && lastBar.volume > 0) {
      const avgVol =
        validVols.reduce((acc, v) => acc + v, 0) / validVols.length;
      if (avgVol > 0) relativeVolume = lastBar.volume / avgVol;
    }
  }

  // 52W high / low (prefer meta if given, else bars max/min)
  const barsHigh = Math.max(...bars.map(b => b.high));
  const barsLow = Math.min(...bars.map(b => b.low));
  const high52w = opts?.fiftyTwoWeekHigh ?? barsHigh;
  const low52w = opts?.fiftyTwoWeekLow ?? barsLow;
  const range52wPositionPct =
    high52w !== null && low52w !== null && high52w > low52w
      ? ((lastPrice - low52w) / (high52w - low52w)) * 100
      : null;

  // Annualized volatility (log returns over last <= 60 bars, assuming daily if spacing >= 12h)
  let annualizedVolatilityPct: number | null = null;
  const isDailyOrLonger =
    bars.length >= 2 && bars[lastIdx].at - bars[lastIdx - 1].at >= 12 * 3600 * 1000;
  if (bars.length >= 10) {
    const slice = closes.slice(-Math.min(61, closes.length));
    const logRets: number[] = [];
    for (let i = 1; i < slice.length; i++) {
      if (slice[i] > 0 && slice[i - 1] > 0) {
        logRets.push(Math.log(slice[i] / slice[i - 1]));
      }
    }
    if (logRets.length >= 5) {
      const mean = logRets.reduce((a, b) => a + b, 0) / logRets.length;
      const variance =
        logRets.reduce((acc, r) => acc + (r - mean) ** 2, 0) /
        (logRets.length - 1);
      const periodsPerYear = isDailyOrLonger ? 252 : 252 * 6.25;
      annualizedVolatilityPct = Math.sqrt(variance * periodsPerYear) * 100;
    }
  }

  // Max drawdown across bars
  let peak = bars[0].high;
  let maxDd = 0;
  for (const b of bars) {
    if (b.high > peak) peak = b.high;
    if (peak > 0) {
      const dd = ((b.low - peak) / peak) * 100;
      if (dd < maxDd) maxDd = dd;
    }
  }

  // Classic Floor Pivot Points from previous completed bar
  const pivotRef = prevBar;
  const pivot = (pivotRef.high + pivotRef.low + pivotRef.close) / 3;
  const support1 = 2 * pivot - pivotRef.high;
  const resistance1 = 2 * pivot - pivotRef.low;
  const support2 = pivot - (pivotRef.high - pivotRef.low);
  const resistance2 = pivot + (pivotRef.high - pivotRef.low);

  // Trend alignment & composite bias score (-100..+100)
  let score = 0;
  const signals: string[] = [];

  if (ema9Val !== null && ema21Val !== null) {
    if (ema9Val > ema21Val) {
      score += 18;
      signals.push(`EMA 9 (${round(ema9Val)}) above EMA 21 (${round(ema21Val)}) — short-term upward momentum`);
    } else {
      score -= 18;
      signals.push(`EMA 9 (${round(ema9Val)}) below EMA 21 (${round(ema21Val)}) — short-term pressure`);
    }
  }

  if (ema50Val !== null) {
    if (lastPrice > ema50Val) {
      score += 20;
      signals.push(`Trading above EMA 50 (${round(ema50Val)})`);
    } else {
      score -= 20;
      signals.push(`Trading below EMA 50 (${round(ema50Val)})`);
    }
  }

  if (ema200Val !== null) {
    if (lastPrice > ema200Val) {
      score += 22;
      signals.push(`Above long-term EMA 200 (${round(ema200Val)}) — primary uptrend intact`);
    } else {
      score -= 22;
      signals.push(`Below long-term EMA 200 (${round(ema200Val)}) — structural resistance overhead`);
    }
  }

  if (macdCrossover === "bullish") {
    score += 18;
    signals.push(
      `MACD (${round(macdLine, 2)}) above Signal (${round(macdSig, 2)})`
    );
  } else if (macdCrossover === "bearish") {
    score -= 18;
    signals.push(
      `MACD (${round(macdLine, 2)}) below Signal (${round(macdSig, 2)})`
    );
  }

  if (rsi14Val !== null) {
    if (rsi14Val > 70) {
      score -= 10;
      signals.push(`RSI(14) at ${round(rsi14Val)} — overbought territory (>70)`);
    } else if (rsi14Val < 30) {
      score += 10;
      signals.push(`RSI(14) at ${round(rsi14Val)} — oversold bounce watch (<30)`);
    } else if (rsi14Val >= 55) {
      score += 12;
      signals.push(`RSI(14) at ${round(rsi14Val)} — constructive momentum`);
    } else if (rsi14Val <= 45) {
      score -= 12;
      signals.push(`RSI(14) at ${round(rsi14Val)} — weak momentum`);
    } else {
      signals.push(`RSI(14) at ${round(rsi14Val)} — neutral equilibrium`);
    }
  }

  if (relativeVolume !== null && relativeVolume >= 1.5) {
    signals.push(`Elevated volume at ${round(relativeVolume, 2)}x 20-bar average`);
  }

  const clampedScore = Math.max(-100, Math.min(100, Math.round(score)));
  const bias: QuantTechnicals["bias"] =
    clampedScore >= 20 ? "bullish" : clampedScore <= -20 ? "bearish" : "neutral";

  const trendAlignment: QuantTechnicals["trendAlignment"] =
    ema21Val !== null && ema50Val !== null
      ? lastPrice > ema21Val && ema21Val > ema50Val
        ? "bullish"
        : lastPrice < ema21Val && ema21Val < ema50Val
          ? "bearish"
          : "mixed"
      : bias === "bullish"
        ? "bullish"
        : bias === "bearish"
          ? "bearish"
          : "mixed";

  return {
    lastPrice: round(lastPrice, 2) ?? 0,
    previousClose: round(previousClose, 2) ?? 0,
    change: round(change, 2) ?? 0,
    changePct: round(changePct, 2) ?? 0,
    ema9: round(ema9Val, 2),
    ema21: round(ema21Val, 2),
    ema50: round(ema50Val, 2),
    ema200: round(ema200Val, 2),
    sma20: round(sma20Val, 2),
    sma50: round(sma50Val, 2),
    sma200: round(sma200Val, 2),
    rsi14: round(rsi14Val, 2),
    rsiZone,
    macd: {
      line: round(macdLine, 3),
      signal: round(macdSig, 3),
      histogram: round(macdHist, 3),
      crossover: macdCrossover,
    },
    bollinger: {
      upper: round(bbUp, 2),
      middle: round(bbMid, 2),
      lower: round(bbLow, 2),
      bandwidthPct: round(bbBandwidth, 2),
      percentB: round(bbPercentB, 1),
    },
    atr14: round(atr14Val, 2),
    atrPct: round(atrPct, 2),
    vwap: round(vwapVal, 2),
    relativeVolume: round(relativeVolume, 2),
    high52w: round(high52w, 2),
    low52w: round(low52w, 2),
    range52wPositionPct: round(range52wPositionPct, 1),
    annualizedVolatilityPct: round(annualizedVolatilityPct, 2),
    maxDrawdownPct: round(maxDd, 2),
    returns: {
      d1: round(changePct, 2),
      w1: round(returnOverDays(bars, 7), 2),
      m1: round(returnOverDays(bars, 30), 2),
      m3: round(returnOverDays(bars, 90), 2),
      ytd: round(returnYtd(bars), 2),
      y1: round(returnOverDays(bars, 365), 2),
    },
    pivots: {
      pivot: round(pivot, 2),
      support1: round(support1, 2),
      support2: round(support2, 2),
      resistance1: round(resistance1, 2),
      resistance2: round(resistance2, 2),
    },
    trendAlignment,
    bias,
    biasScore: clampedScore,
    signals,
    barCount: bars.length,
  };
}
