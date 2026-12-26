/**
 * Institutional Order Block, Order-Flow Confluence, Volume-at-Price Tape Profile,
 * OI Build-Up, Alert Signals, NSE Market Hours, Feed Health & Causal OB Backtester.
 *
 * Adapted and typed for ZEE-BOT Trade Pro from rohitprasad-code/tredye-noti (MIT License).
 * Manual review & research only — never executes broker orders.
 */

import type {
  BuildupQuadrant,
  ConfluenceCheck,
  EnrichedOrderBlock,
  FlowEvaluation,
  FlowSide,
  NseMarketStatus,
  OrderBlockBacktestResponse,
  OrderBlockBacktestTrade,
  OrderBlockCandidate,
  OrderBlockSortMode,
  OrderBlockStatus,
  OrderBlockZone,
  OrderFlowAlert,
  ReferencePlan,
  SectorFlowSummary,
  TapeFlowProfile,
  VolumeProfileBin,
} from "@shared/orderBlockFlow";

export type CandleTuple = [
  tSec: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
];

export interface RawBarInput {
  time?: number;
  t?: number;
  ts?: number;
  open?: number;
  o?: number;
  high?: number;
  h?: number;
  low?: number;
  l?: number;
  close?: number;
  c?: number;
  volume?: number;
  v?: number;
}

const IST_TIMEZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60 * 1000;

export const NSE_HOLIDAYS_2026 = new Set<string>([
  "2026-01-26",
  "2026-03-03",
  "2026-03-26",
  "2026-03-31",
  "2026-04-03",
  "2026-04-14",
  "2026-05-01",
  "2026-05-27",
  "2026-06-26",
  "2026-09-14",
  "2026-10-02",
  "2026-10-20",
  "2026-11-10",
  "2026-11-24",
  "2026-12-25",
]);

export const NEUTRAL_BANDS = Object.freeze({
  pricePct: 0.03,
  buyPct: 1,
  imbPct: 2,
  cvdVolFrac: 0.001,
});

export const OB_RULES = Object.freeze({
  maxDistPct: 1.5,
  maxZoneAtr: 2.5,
  idealZoneAtr: [0.5, 1.5] as const,
  staleBars: 60,
  agingBars: 30,
  strongImpulse: 5,
  extremeImpulse: 8,
  stopAtr: 0.5,
  lateMinuteIST: 14 * 60 + 30,
  atrLookback: 14,
});

const SCALE_FLOORS = Object.freeze({
  buyEdge: 5,
  imbPct: 10,
  vwapAtr: 0.5,
  vwapPct: 0.25,
});

const istFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function istDayOf(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function istMinute(ms: number): number {
  const d = new Date(ms + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export function formatISTTime(unixSec: number): string {
  if (!Number.isFinite(unixSec) || unixSec <= 0) return "--:--";
  const d = new Date(unixSec * 1000 + IST_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function istWallToMs(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0
): number {
  return Date.UTC(year, month - 1, day, hour, minute, second) - IST_OFFSET_MS;
}

function getISTParts(date: Date = new Date()) {
  const parts: Record<string, string> = {};
  for (const p of istFormatter.formatToParts(date)) {
    parts[p.type] = p.value;
  }
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour === "24" ? 0 : parts.hour);
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
  const minutesOfDay = hour * 60 + minute;
  const secondsOfDay = minutesOfDay * 60 + second;
  return {
    year,
    month,
    day,
    dateStr,
    weekday: parts.weekday ?? "Mon",
    hour,
    minute,
    second,
    minutesOfDay,
    secondsOfDay,
    timeStr: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")} IST`,
    shortTimeStr: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} IST`,
  };
}

function isTradingISTDay(weekday: string, dateStr: string): boolean {
  return weekday !== "Sat" && weekday !== "Sun" && !NSE_HOLIDAYS_2026.has(dateStr);
}

function formatCountdown(remainingMs: number): string {
  const ms = Math.max(0, Number(remainingMs) || 0);
  const totalSec = Math.ceil(ms / 1000);
  if (totalSec <= 0) return "0s";
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.ceil(totalSec / 60);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function getNseMarketStatus(date: Date = new Date()): NseMarketStatus {
  const ist = getISTParts(date);
  const isWeekend = ist.weekday === "Sat" || ist.weekday === "Sun";
  const isHoliday = NSE_HOLIDAYS_2026.has(ist.dateStr);
  const isTradingDay = !isWeekend && !isHoliday;
  const preOpenSec = 9 * 3600;
  const openSec = 9 * 3600 + 15 * 60;
  const closeSec = 15 * 3600 + 30 * 60;

  let phase: NseMarketStatus["phase"] = "AFTER_CLOSE";
  let open = false;
  if (isTradingDay) {
    if (ist.secondsOfDay >= openSec && ist.secondsOfDay < closeSec) {
      phase = "LIVE";
      open = true;
    } else if (ist.secondsOfDay >= preOpenSec && ist.secondsOfDay < openSec) {
      phase = "PRE_OPEN";
    } else if (ist.secondsOfDay < preOpenSec) {
      phase = "BEFORE_OPEN";
    } else {
      phase = "AFTER_CLOSE";
    }
  } else if (isHoliday) {
    phase = "HOLIDAY";
  } else {
    phase = "WEEKEND";
  }

  let nextEventMs = date.getTime();
  let targetTimeText = "";
  if (open) {
    nextEventMs = istWallToMs(ist.year, ist.month, ist.day, 15, 30, 0);
    targetTimeText = "Close 15:30 IST";
  } else if (isTradingDay && ist.secondsOfDay < openSec) {
    nextEventMs = istWallToMs(ist.year, ist.month, ist.day, 9, 15, 0);
    targetTimeText = "Open 09:15 IST";
  } else {
    const startWallUtc = Date.UTC(ist.year, ist.month - 1, ist.day);
    for (let offset = 1; offset <= 14; offset++) {
      const candDate = new Date(startWallUtc + offset * 86400000 - IST_OFFSET_MS);
      const cand = getISTParts(candDate);
      if (isTradingISTDay(cand.weekday, cand.dateStr)) {
        nextEventMs = istWallToMs(cand.year, cand.month, cand.day, 9, 15, 0);
        targetTimeText = `Next Open ${cand.weekday} 09:15 IST`;
        break;
      }
    }
  }

  return {
    phase,
    open,
    dateStr: ist.dateStr,
    timeStr: ist.timeStr,
    shortTimeStr: ist.shortTimeStr,
    targetTimeText,
    countdown: formatCountdown(nextEventMs - date.getTime()),
  };
}

export function toCandleTuple(c: CandleTuple | RawBarInput): CandleTuple | null {
  if (Array.isArray(c)) {
    if (c.length < 5) return null;
    const t = Number(c[0]);
    const o = Number(c[1]);
    const h = Number(c[2]);
    const l = Number(c[3]);
    const cl = Number(c[4]);
    const v = Number(c[5] ?? 0);
    if (![o, h, l, cl].every(Number.isFinite)) return null;
    return [t, o, h, l, cl, Number.isFinite(v) ? v : 0];
  }
  if (!c || typeof c !== "object") return null;
  const rawT =
    c.ts !== undefined
      ? Math.floor(Number(c.ts) / 1000)
      : Number(c.t ?? (c.time !== undefined ? (c.time > 1e11 ? Math.floor(c.time / 1000) : c.time) : 0));
  const o = Number(c.o ?? c.open);
  const h = Number(c.h ?? c.high);
  const l = Number(c.l ?? c.low);
  const cl = Number(c.c ?? c.close);
  const v = Number(c.v ?? c.volume ?? 0);
  if (![o, h, l, cl].every(Number.isFinite)) return null;
  return [rawT, o, h, l, cl, Number.isFinite(v) ? v : 0];
}

export function closedCandles(
  candles: Array<CandleTuple | RawBarInput>,
  candleMin = 5,
  nowMs?: number
): CandleTuple[] {
  const tuples = candles
    .map(toCandleTuple)
    .filter((x): x is CandleTuple => x !== null);
  if (!tuples.length || !nowMs) return tuples;
  const last = tuples[tuples.length - 1];
  const closesAt = (last[0] + candleMin * 60) * 1000;
  return closesAt > nowMs ? tuples.slice(0, -1) : tuples;
}

/**
 * Exact causal Order Block detection (no lookahead, trailing ATR lookback).
 */
export function detectOrderBlocks(
  rawCandles: Array<CandleTuple | RawBarInput>,
  options: { maxBlocks?: number; atrLookback?: number } = {}
): OrderBlockZone[] {
  const candles = rawCandles
    .map(toCandleTuple)
    .filter((c): c is CandleTuple => c !== null && Number.isFinite(c[2]) && Number.isFinite(c[3]));
  if (candles.length < 8) return [];

  const maxBlocks = options.maxBlocks ?? 6;
  const atrLookback = Math.max(1, options.atrLookback ?? OB_RULES.atrLookback);

  const rangePrefix: number[] = [0];
  for (const c of candles) {
    rangePrefix.push(rangePrefix[rangePrefix.length - 1] + Math.max(0, c[2] - c[3]));
  }
  const trailingAvgRange = (l: number): number => {
    const start = Math.max(0, l - atrLookback);
    const count = l - start;
    const avg = count > 0 ? (rangePrefix[l] - rangePrefix[start]) / count : 0;
    return avg > 0 ? avg : Math.max(1e-6, Math.abs(candles[l][4]) * 0.0005);
  };

  const candidates: OrderBlockZone[] = [];
  for (let l = 3; l < candles.length - 1; l++) {
    const r = candles[l];
    const avgRange = trailingAvgRange(l);
    const prevWindow = candles.slice(Math.max(0, l - 6), l + 1);
    const nextWindow = candles.slice(l + 1, l + 4);
    if (!nextWindow.length) continue;

    for (const bull of [true, false]) {
      if (bull ? r[4] >= r[1] : r[4] <= r[1]) continue;

      const extremeClose = bull
        ? Math.max(...nextWindow.map(c => c[4]))
        : Math.min(...nextWindow.map(c => c[4]));
      const brokeStructure = bull
        ? extremeClose > Math.max(...prevWindow.map(c => c[2]))
        : extremeClose < Math.min(...prevWindow.map(c => c[3]));
      const move = bull ? extremeClose - r[3] : r[2] - extremeClose;
      if (!brokeStructure || move < 1.8 * avgRange) continue;

      const breakIdx = l + 1 + nextWindow.findIndex(c => c[4] === extremeClose);
      const top = r[2];
      const bot = r[3];
      const postBreakCandles = candles.slice(breakIdx + 1);
      const mit = postBreakCandles.some(c => (bull ? c[3] <= top : c[2] >= bot));
      const invalidated = postBreakCandles.some(c => (bull ? c[4] < bot : c[4] > top));
      const vol = nextWindow
        .slice(0, breakIdx - l)
        .reduce((sum, c) => sum + c[5], r[5]);

      candidates.push({
        bull,
        side: bull ? "BULL" : "BEAR",
        action: bull ? "BUY" : "SELL",
        i: l,
        t: r[0],
        timeIST: formatISTTime(r[0]),
        top: round2(top),
        bot: round2(bot),
        mid: round2((top + bot) / 2),
        vol: Math.round(vol),
        str: round2(move / avgRange),
        mit,
        invalidated,
        breakIdx,
      });
    }
  }

  candidates.sort((a, b) => Number(a.mit) - Number(b.mit) || b.str - a.str);

  const selected: OrderBlockZone[] = [];
  for (const ob of candidates) {
    const overlaps = selected.some(
      ex => ex.bull === ob.bull && ob.bot <= ex.top && ob.top >= ex.bot
    );
    if (!overlaps && selected.length < maxBlocks) {
      selected.push(ob);
    }
  }
  return selected;
}

export function computeOBDistance(ltp: number, ob: Pick<OrderBlockZone, "bot" | "top"> | null): number | null {
  if (!ltp || !ob) return null;
  if (ltp >= ob.bot && ltp <= ob.top) return 0;
  if (ltp > ob.top) return Math.round(((ltp - ob.top) / ltp) * 100000) / 1000;
  return Math.round(((ob.bot - ltp) / ltp) * 100000) / 1000;
}

export function scoreOBQuality(
  ob: Pick<OrderBlockZone, "top" | "bot" | "str" | "bull">,
  ctx: { atr: number; ageBars: number; ltp: number; vwap: number | null; nowMs?: number }
): { quality: number; notes: string[]; zoneAtr: number | null } {
  let q = 100;
  const notes: string[] = [];
  const zoneAtr = ctx.atr > 0 ? (ob.top - ob.bot) / ctx.atr : null;
  if (zoneAtr !== null) {
    if (zoneAtr < OB_RULES.idealZoneAtr[0]) {
      q -= 10;
      notes.push("thin zone");
    } else if (zoneAtr >= OB_RULES.idealZoneAtr[1]) {
      q -= 10;
      notes.push("wide zone");
    }
  }
  if (ctx.ageBars >= OB_RULES.staleBars) {
    q -= 25;
    notes.push("stale");
  } else if (ctx.ageBars >= OB_RULES.agingBars) {
    q -= 10;
    notes.push("aging");
  }
  if (ob.str >= OB_RULES.extremeImpulse) {
    q -= 35;
    notes.push("extreme impulse");
  } else if (ob.str >= OB_RULES.strongImpulse) {
    q -= 20;
    notes.push("strong impulse");
  }
  if (ctx.vwap && ctx.vwap > 0 && ctx.ltp > 0) {
    const withVwap = ob.bull ? ctx.ltp > ctx.vwap : ctx.ltp < ctx.vwap;
    if (!withVwap) {
      q -= 15;
      notes.push("against VWAP");
    }
  }
  if (ctx.nowMs && istMinute(ctx.nowMs) >= OB_RULES.lateMinuteIST) {
    q -= 15;
    notes.push("after 14:30");
  }
  return {
    quality: Math.max(0, q),
    notes,
    zoneAtr: zoneAtr === null ? null : round2(zoneAtr),
  };
}

export function locateActionableOB(params: {
  ltp: number;
  candles: Array<CandleTuple | RawBarInput>;
  candleMin?: number;
  flowSide: FlowSide;
  vwap: number | null;
  poc: number | null;
  vah?: number | null;
  val?: number | null;
  currency?: string;
  nowMs?: number;
  maxDistPct?: number;
}): {
  allOBs: EnrichedOrderBlock[];
  primaryOB: EnrichedOrderBlock | null;
  bestBullOB: EnrichedOrderBlock | null;
  bestBearOB: EnrichedOrderBlock | null;
  referencePlan: ReferencePlan | null;
  atr: number;
} {
  const { ltp, flowSide, vwap, poc, vah = null, val = null, currency = "INR" } = params;
  const nowMs = params.nowMs;
  const maxDistPct = params.maxDistPct ?? OB_RULES.maxDistPct;
  const candles = closedCandles(params.candles, params.candleMin ?? 5, nowMs);
  const allRawOBs = detectOrderBlocks(candles, { maxBlocks: 6 });

  const tail = candles.slice(-OB_RULES.atrLookback);
  const atr =
    tail.length > 0
      ? round2(tail.reduce((s, c) => s + Math.max(0, c[2] - c[3]), 0) / tail.length)
      : 0;

  const enrichedOBs: EnrichedOrderBlock[] = allRawOBs.map(ob => {
    const distPct = computeOBDistance(ltp, ob);
    const inZone = ltp >= ob.bot && ltp <= ob.top;
    const onValidSide = ob.bull ? ltp >= ob.bot : ltp <= ob.top;
    let status: OrderBlockStatus = "UNTESTED";
    if (inZone && !ob.invalidated) status = "IN_ZONE";
    else if (!ob.mit) status = "UNTESTED";
    else if (ob.mit && !ob.invalidated && onValidSide) status = "RETESTED_HELD";
    else status = "MITIGATED";

    const ageBars = Math.max(0, candles.length - 1 - ob.breakIdx);
    const { quality, notes, zoneAtr } = scoreOBQuality(ob, {
      atr,
      ageBars,
      ltp,
      vwap,
      nowMs,
    });
    return {
      ...ob,
      distPct,
      inZone,
      onValidSide,
      status,
      ageBars,
      zoneAtr,
      quality,
      qualityNotes: notes,
    };
  });

  const pickBestForSide = (isBullSide: boolean): EnrichedOrderBlock | null => {
    const valid = enrichedOBs.filter(
      ob =>
        ob.bull === isBullSide &&
        ob.onValidSide &&
        !ob.invalidated &&
        ob.status !== "MITIGATED" &&
        (ob.distPct === null || ob.distPct <= maxDistPct) &&
        (ob.zoneAtr === null || ob.zoneAtr < OB_RULES.maxZoneAtr)
    );
    const rankStatus = (s: OrderBlockStatus) =>
      s === "IN_ZONE" ? 0 : s === "UNTESTED" ? 1 : 2;
    valid.sort(
      (a, b) =>
        rankStatus(a.status) - rankStatus(b.status) ||
        b.quality - a.quality ||
        (a.distPct ?? 999) - (b.distPct ?? 999)
    );
    return valid[0] ?? null;
  };

  const bestBullOB = pickBestForSide(true);
  const bestBearOB = pickBestForSide(false);
  const primaryOB =
    flowSide === "BULL"
      ? bestBullOB
      : flowSide === "BEAR"
        ? bestBearOB
        : (bestBullOB ?? bestBearOB ?? enrichedOBs[0] ?? null);

  let referencePlan: ReferencePlan | null = null;
  if (primaryOB && ltp > 0) {
    const isBuy = primaryOB.bull;
    const zoneWidth = Math.max(primaryOB.top - primaryOB.bot, ltp * 0.0015);
    const pad = atr > 0 ? atr * OB_RULES.stopAtr : zoneWidth * 0.25;
    const invalidation = round2(isBuy ? primaryOB.bot - pad : primaryOB.top + pad);
    const risk = Math.max(
      Math.abs((isBuy ? primaryOB.top : primaryOB.bot) - invalidation),
      zoneWidth
    );
    const t1 = round2(
      isBuy
        ? vah && vah > primaryOB.top + risk * 0.6
          ? vah
          : primaryOB.top + risk * 1.5
        : val && val < primaryOB.bot - risk * 0.6
          ? val
          : primaryOB.bot - risk * 1.5
    );
    const t2 = round2(isBuy ? primaryOB.top + risk * 2.5 : primaryOB.bot - risk * 2.5);
    const sym = currency === "INR" ? "₹" : "$";
    const fmt = (n: number) =>
      n.toLocaleString(currency === "INR" ? "en-IN" : "en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

    referencePlan = {
      action: isBuy ? "BUY ZONE (Bullish OB)" : "SELL ZONE (Bearish OB)",
      shortAction: isBuy ? "BUY OB" : "SELL OB",
      zoneText: `${sym}${fmt(primaryOB.bot)}–${sym}${fmt(primaryOB.top)}`,
      bot: primaryOB.bot,
      top: primaryOB.top,
      mid: primaryOB.mid,
      invalidation,
      target1: t1,
      target2: t2,
      vwap,
      poc,
    };
  }

  return {
    allOBs: enrichedOBs.slice(0, 6),
    primaryOB,
    bestBullOB,
    bestBearOB,
    referencePlan,
    atr,
  };
}

/**
 * Builds Volume-at-Price profile (POC, 70% Value Area, buy/sell split, tick-rule CVD, VWAP).
 */
export function buildTapeFlowProfile(
  rawCandles: Array<CandleTuple | RawBarInput>,
  options: {
    bins?: number;
    minBars?: number;
    bullOB?: Pick<OrderBlockZone, "bot" | "top"> | null;
    bearOB?: Pick<OrderBlockZone, "bot" | "top"> | null;
  } = {}
): TapeFlowProfile | null {
  const binsCount = Math.max(12, Math.min(48, options.bins ?? 24));
  const minBars = options.minBars ?? 3;
  const bars = rawCandles
    .map(toCandleTuple)
    .filter((c): c is CandleTuple => c !== null && c[5] >= 0);
  if (bars.length < minBars) return null;

  let lo = Infinity;
  let hi = -Infinity;
  let volume = 0;
  let pv = 0;
  let up = 0;
  let down = 0;
  let cvd = 0;
  let prevClose: number | null = null;
  let lastPrice = bars[bars.length - 1][4];

  const barDirs: number[] = [];
  for (const c of bars) {
    lo = Math.min(lo, c[3]);
    hi = Math.max(hi, c[2]);
    const v = c[5] > 0 ? c[5] : 1;
    volume += c[5];
    pv += ((c[2] + c[3] + c[4]) / 3) * v;
    const dir =
      c[4] > c[1]
        ? 1
        : c[4] < c[1]
          ? -1
          : prevClose === null
            ? 0
            : c[4] > prevClose
              ? 1
              : c[4] < prevClose
                ? -1
                : 0;
    barDirs.push(dir);
    if (dir > 0) up += c[5];
    else if (dir < 0) down += c[5];
    cvd += dir * c[5];
    prevClose = c[4];
    lastPrice = c[4];
  }

  const span = hi - lo;
  const totalVol = new Float64Array(binsCount);
  const buyVol = new Float64Array(binsCount);
  const sellVol = new Float64Array(binsCount);
  const step = span > 0 ? span / binsCount : Math.max(0.05, lastPrice * 0.001);

  for (let idx = 0; idx < bars.length; idx++) {
    const c = bars[idx];
    const dir = barDirs[idx];
    const v = c[5];
    if (v <= 0) continue;
    if (!(span > 0)) {
      const k = Math.floor(binsCount / 2);
      totalVol[k] += v;
      if (dir > 0) buyVol[k] += v;
      else if (dir < 0) sellVol[k] += v;
      else {
        buyVol[k] += v * 0.5;
        sellVol[k] += v * 0.5;
      }
      continue;
    }
    const a = (c[3] - lo) / step;
    const b = (c[2] - lo) / step;
    if (b - a < 1e-9) {
      const k = Math.max(0, Math.min(binsCount - 1, Math.floor(a)));
      totalVol[k] += v;
      if (dir > 0) buyVol[k] += v;
      else if (dir < 0) sellVol[k] += v;
      else {
        buyVol[k] += v * 0.5;
        sellVol[k] += v * 0.5;
      }
      continue;
    }
    for (
      let k = Math.max(0, Math.floor(a));
      k <= Math.min(binsCount - 1, Math.floor(b));
      k++
    ) {
      const ov = Math.min(b, k + 1) - Math.max(a, k);
      if (ov > 0) {
        const share = (v * ov) / (b - a);
        totalVol[k] += share;
        if (dir > 0) buyVol[k] += share;
        else if (dir < 0) sellVol[k] += share;
        else {
          buyVol[k] += share * 0.5;
          sellVol[k] += share * 0.5;
        }
      }
    }
  }

  let pocIdx = 0;
  let sumVol = 0;
  for (let k = 0; k < binsCount; k++) {
    sumVol += totalVol[k];
    if (totalVol[k] > totalVol[pocIdx]) pocIdx = k;
  }

  // Expand 70% Value Area outward from POC
  const vaIndices = new Set<number>([pocIdx]);
  let vaVol = totalVol[pocIdx];
  let loIdx = pocIdx;
  let hiIdx = pocIdx;
  const targetVa = sumVol * 0.7;
  while (vaVol < targetVa && (loIdx > 0 || hiIdx < binsCount - 1)) {
    const downVol = loIdx > 0 ? totalVol[loIdx - 1] : -1;
    const upVol = hiIdx < binsCount - 1 ? totalVol[hiIdx + 1] : -1;
    if (upVol >= downVol && hiIdx < binsCount - 1) {
      hiIdx += 1;
      vaIndices.add(hiIdx);
      vaVol += totalVol[hiIdx];
    } else if (loIdx > 0) {
      loIdx -= 1;
      vaIndices.add(loIdx);
      vaVol += totalVol[loIdx];
    } else {
      break;
    }
  }

  const avgBinVol = sumVol > 0 ? sumVol / binsCount : 1;
  const profileBins: VolumeProfileBin[] = [];
  // Highest price at top (classic order-book / volume ladder orientation)
  for (let k = binsCount - 1; k >= 0; k--) {
    const lowP = round2(lo + k * step);
    const highP = round2(lo + (k + 1) * step);
    const midP = round2((lowP + highP) / 2);
    const vol = Math.round(totalVol[k]);
    const bVol = Math.round(buyVol[k]);
    const sVol = Math.round(sellVol[k]);
    const ratio = avgBinVol > 0 ? round2(vol / avgBinVol) : 0;
    const widthPct = Math.min(100, Math.round((ratio / 4) * 100));
    const inBullOB = Boolean(
      options.bullOB && highP >= options.bullOB.bot && lowP <= options.bullOB.top
    );
    const inBearOB = Boolean(
      options.bearOB && highP >= options.bearOB.bot && lowP <= options.bearOB.top
    );
    profileBins.push({
      low: lowP,
      high: highP,
      mid: midP,
      volume: vol,
      buyVolume: bVol,
      sellVolume: sVol,
      buyPct: bVol + sVol > 0 ? round2((bVol / (bVol + sVol)) * 100) : 50,
      delta: bVol - sVol,
      ratioToAvg: ratio,
      widthPct,
      isPoc: k === pocIdx,
      inValueArea: vaIndices.has(k),
      inBullOB,
      inBearOB,
    });
  }

  const poc = round2(lo + (pocIdx + 0.5) * step);
  const val = round2(lo + loIdx * step);
  const vah = round2(lo + (hiIdx + 1) * step);
  const vwap = volume > 0 ? round2(pv / volume) : round2(lastPrice);
  const rupeeFlowCr = round2((cvd * lastPrice) / 1e7);

  return {
    poc,
    vah,
    val,
    vwap,
    cvd: Math.round(cvd),
    rupeeFlowCr,
    buyPct: up + down > 0 ? round2((up / (up + down)) * 100) : null,
    volume: Math.round(volume),
    bars: bars.length,
    bins: profileBins,
  };
}

export interface FlowStockInput {
  symbol: string;
  sector?: string;
  ltp: number;
  chg_pct: number;
  vwap?: number | null;
  poc?: number | null;
  buy_pct?: number | null;
  cvd?: number | null;
  volume?: number | null;
  imb?: number | null;
  flowScore?: number | null;
  tv?: number | null;
}

function classifySigned(value: number | null, band = 0): -1 | 0 | 1 | null {
  if (!isNum(value)) return null;
  if (Math.abs(value) <= band) return 0;
  return value > 0 ? 1 : -1;
}

function normalizeImbPct(imb: number | null | undefined): number | null {
  if (!isNum(imb)) return null;
  return Math.abs(imb) <= 1 ? imb * 100 : imb;
}

function makeCheck(
  key: ConfluenceCheck["key"],
  label: string,
  dir: -1 | 0 | 1
): ConfluenceCheck {
  return {
    key,
    label,
    state: dir > 0 ? "BULL" : dir < 0 ? "BEAR" : "NEUTRAL",
    dir,
    bull: dir > 0,
    bear: dir < 0,
  };
}

export function evaluateConfluence(
  stock: FlowStockInput,
  bands: Partial<typeof NEUTRAL_BANDS> = NEUTRAL_BANDS
): Omit<FlowEvaluation, "symbol" | "strengthScore" | "rank" | "chgRank" | "tag"> {
  const b = { ...NEUTRAL_BANDS, ...bands };
  const checks: ConfluenceCheck[] = [];
  const ltp = Number(stock.ltp);
  const pctFrom = (level: number | null | undefined) =>
    isNum(ltp) && ltp > 0 && isNum(level) && level > 0
      ? ((ltp - level) / level) * 100
      : null;

  const vwapDir = classifySigned(pctFrom(stock.vwap), b.pricePct);
  if (vwapDir !== null) checks.push(makeCheck("vwap", "LTP > VWAP", vwapDir));

  const pocDir = classifySigned(pctFrom(stock.poc), b.pricePct);
  if (pocDir !== null) checks.push(makeCheck("poc", "LTP > POC", pocDir));

  const buyDir = classifySigned(
    isNum(stock.buy_pct) ? stock.buy_pct - 50 : null,
    b.buyPct
  );
  if (buyDir !== null) checks.push(makeCheck("buy_pct", "Buy% > 50", buyDir));

  const vol = Number(stock.volume ?? 0);
  const cvdBand = isNum(vol) && vol > 0 ? vol * b.cvdVolFrac : 0;
  const cvdDir = classifySigned(isNum(stock.cvd) ? stock.cvd : null, cvdBand);
  if (cvdDir !== null) checks.push(makeCheck("cvd", "CVD > 0", cvdDir));

  const imb = isNum(stock.imb) ? stock.imb : null;
  const imbDir = classifySigned(normalizeImbPct(imb), b.imbPct);
  if (imbDir !== null) {
    checks.push(makeCheck("imb", "Book Imb > 0", imbDir));
  } else {
    const netFlow = isNum(stock.flowScore)
      ? stock.flowScore
      : isNum(stock.chg_pct)
        ? stock.chg_pct
        : null;
    const flowDir = classifySigned(netFlow, 0);
    if (flowDir !== null) checks.push(makeCheck("flow", "Net Flow > 0", flowDir));
  }

  const bull = checks.filter(c => c.dir > 0).length;
  const bear = checks.filter(c => c.dir < 0).length;
  const neutral = checks.length - bull - bear;
  const n = checks.length;
  const score = bull - bear;
  const side: FlowSide = score > 0 ? "BULL" : score < 0 ? "BEAR" : "FLAT";
  const agree = side === "BULL" ? bull : side === "BEAR" ? bear : Math.max(bull, bear);
  const rupeeFlowCr = round2(((stock.cvd ?? 0) * ltp) / 1e7);

  return { bull, bear, neutral, n, agree, score, side, imb, checks, rupeeFlowCr };
}

function p90Abs(values: Array<number | null | undefined>, floor: number): number {
  const abs = values
    .filter(isNum)
    .map(Math.abs)
    .filter(v => v > 0)
    .sort((a, b) => a - b);
  if (!abs.length) return floor;
  const v = abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.9))];
  return Math.max(floor, v);
}

export function scoreAndRankUniverse(
  stocks: FlowStockInput[],
  options: { volPctBySymbol?: Record<string, number> } = {}
): {
  bySymbol: Record<string, FlowEvaluation>;
  sectors: SectorFlowSummary[];
} {
  if (!stocks.length) return { bySymbol: {}, sectors: [] };

  const volPctBySymbol = options.volPctBySymbol ?? {};
  const confBySymbol = new Map(stocks.map(s => [s.symbol, evaluateConfluence(s)]));

  const p90FlowCr = p90Abs(
    stocks.map(s => ((s.cvd ?? 0) * s.ltp) / 1e7),
    1e-9
  );
  const p90BuyEdge = p90Abs(
    stocks.map(s => (isNum(s.buy_pct) ? s.buy_pct - 50 : null)),
    SCALE_FLOORS.buyEdge
  );
  const p90Imb = p90Abs(
    Array.from(confBySymbol.values()).map(c => normalizeImbPct(c.imb)),
    SCALE_FLOORS.imbPct
  );

  const vwapDistPct = (s: FlowStockInput) =>
    isNum(s.vwap) && s.vwap > 0 && isNum(s.ltp)
      ? ((s.ltp - s.vwap) / s.vwap) * 100
      : null;
  const vwapAtrUnits = (s: FlowStockInput) => {
    const d = vwapDistPct(s);
    const vol = Number(volPctBySymbol[s.symbol]);
    return d !== null && vol > 0 ? d / vol : null;
  };
  const p90VwapAtr = p90Abs(stocks.map(vwapAtrUnits), SCALE_FLOORS.vwapAtr);
  const p90VwapPct = p90Abs(
    stocks.filter(s => vwapAtrUnits(s) === null).map(vwapDistPct),
    SCALE_FLOORS.vwapPct
  );
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

  const chgSorted = [...stocks]
    .sort((a, b) => (b.chg_pct ?? 0) - (a.chg_pct ?? 0))
    .map(s => s.symbol);

  const items = stocks.map(s => {
    const conf = confBySymbol.get(s.symbol)!;
    const dir = conf.side === "BULL" ? 1 : conf.side === "BEAR" ? -1 : 0;
    const confluencePts = conf.n > 0 ? (conf.agree / conf.n) * 40 : 0;
    const signedBuyEdge = ((isNum(s.buy_pct) ? s.buy_pct : 50) - 50) * dir;
    const buyDominancePts = clamp01(signedBuyEdge / p90BuyEdge) * 20;
    const cvdPts = clamp01((conf.rupeeFlowCr * dir) / p90FlowCr) * 15;
    const normImb = normalizeImbPct(conf.imb);
    const depthPts =
      (normImb !== null ? clamp01((normImb * dir) / p90Imb) : 0.5) * 10;
    const atrUnits = vwapAtrUnits(s);
    const vwapPts =
      (atrUnits !== null
        ? clamp01((atrUnits * dir) / p90VwapAtr)
        : clamp01(((vwapDistPct(s) ?? 0) * dir) / p90VwapPct)) * 15;

    const strengthScore =
      dir === 0
        ? Math.round(confluencePts)
        : Math.round(
            (confluencePts + buyDominancePts + cvdPts + depthPts + vwapPts) * 10
          ) / 10;

    return {
      stock: s,
      conf,
      strengthScore,
      chgRank: chgSorted.indexOf(s.symbol) + 1,
    };
  });

  const bySymbol: Record<string, FlowEvaluation> = {};
  for (const side of ["BULL", "BEAR"] as const) {
    items
      .filter(it => it.conf.side === side)
      .sort(
        (a, b) =>
          Math.abs(b.conf.score) - Math.abs(a.conf.score) ||
          b.strengthScore - a.strengthScore ||
          Math.abs(b.stock.chg_pct ?? 0) - Math.abs(a.stock.chg_pct ?? 0)
      )
      .forEach((it, idx) => {
        const rank = idx + 1;
        bySymbol[it.stock.symbol] = {
          symbol: it.stock.symbol,
          ...it.conf,
          strengthScore: it.strengthScore,
          rank,
          chgRank: it.chgRank,
          tag: `${side === "BULL" ? "BULLISH" : "BEARISH"} #${rank}`,
        };
      });
  }

  for (const it of items) {
    if (!bySymbol[it.stock.symbol]) {
      bySymbol[it.stock.symbol] = {
        symbol: it.stock.symbol,
        ...it.conf,
        side: "FLAT",
        score: 0,
        strengthScore: it.strengthScore,
        rank: null,
        chgRank: it.chgRank,
        tag: "MIXED FLOW",
      };
    }
  }

  const sectorMap = new Map<
    string,
    {
      sector: string;
      flowCr: number;
      tv: number;
      pw: number;
      count: number;
      bullCount: number;
      bearCount: number;
    }
  >();
  for (const s of stocks) {
    const sec = s.sector || "Other";
    const cur = sectorMap.get(sec) ?? {
      sector: sec,
      flowCr: 0,
      tv: 0,
      pw: 0,
      count: 0,
      bullCount: 0,
      bearCount: 0,
    };
    const f = bySymbol[s.symbol];
    const tv = s.tv ?? Math.max(1, (s.volume ?? 1) * s.ltp);
    cur.flowCr += f.rupeeFlowCr;
    cur.tv += tv;
    cur.pw += (s.chg_pct ?? 0) * tv;
    cur.count += 1;
    if (f.side === "BULL") cur.bullCount += 1;
    if (f.side === "BEAR") cur.bearCount += 1;
    sectorMap.set(sec, cur);
  }

  const sectors: SectorFlowSummary[] = Array.from(sectorMap.values())
    .map(sec => ({
      sector: sec.sector,
      flowCr: round2(sec.flowCr),
      avgChgPct: sec.tv > 0 ? round2(sec.pw / sec.tv) : 0,
      count: sec.count,
      bullCount: sec.bullCount,
      bearCount: sec.bearCount,
    }))
    .sort((a, b) => b.flowCr - a.flowCr);

  return { bySymbol, sectors };
}

export function computeSetupScore(
  candidate: Pick<
    OrderBlockCandidate,
    "chgPct" | "flow" | "bestBullOB" | "bestBearOB" | "primaryOB"
  >,
  isBull: boolean
): number {
  const wantSide: FlowSide = isBull ? "BULL" : "BEAR";
  const aligned = candidate.flow.side === wantSide;
  const strengthInDir = aligned
    ? Math.max(0, Math.min(100, candidate.flow.strengthScore))
    : 0;
  const flowPts = strengthInDir * 0.6;
  const momPts = Math.min(1, Math.abs(candidate.chgPct) / 5) * 20;

  const alignedOB = isBull
    ? (candidate.bestBullOB ?? (candidate.primaryOB?.bull ? candidate.primaryOB : null))
    : (candidate.bestBearOB ?? (candidate.primaryOB && !candidate.primaryOB.bull ? candidate.primaryOB : null));

  let obPts = 0;
  if (alignedOB && !alignedOB.invalidated && alignedOB.status !== "MITIGATED") {
    const dist = alignedOB.distPct;
    if (alignedOB.status === "IN_ZONE" || dist === 0) obPts = 20;
    else if (alignedOB.status === "RETESTED_HELD") {
      if (dist !== null && dist <= 0.5) obPts = 17;
      else if (dist !== null && dist <= 1.5) obPts = 9;
      else obPts = 4;
    } else if (dist !== null && dist <= 0.5) obPts = 15;
    else if (dist !== null && dist <= 1.5) obPts = 10;
    else obPts = 5;
    obPts *= alignedOB.quality / 100;
  }

  return Math.round((flowPts + momPts + obPts) * 10) / 10;
}

export function compareOrderBlockCandidates(
  a: OrderBlockCandidate,
  b: OrderBlockCandidate,
  isBull: boolean,
  sort: OrderBlockSortMode = "MAX_GAINS"
): number {
  const dir = isBull ? 1 : -1;
  const wantSide: FlowSide = isBull ? "BULL" : "BEAR";
  const alignedA = a.flow.side === wantSide ? 1 : 0;
  const alignedB = b.flow.side === wantSide ? 1 : 0;
  const agreeA = a.flow.checks.filter(c => c.state === wantSide).length;
  const agreeB = b.flow.checks.filter(c => c.state === wantSide).length;
  const strA = alignedA ? a.flow.strengthScore : 0;
  const strB = alignedB ? b.flow.strengthScore : 0;
  const flowA = a.rupeeFlowCr * dir;
  const flowB = b.rupeeFlowCr * dir;
  const absA = Math.abs(a.chgPct);
  const absB = Math.abs(b.chgPct);

  if (sort === "SETUP_SCORE") {
    return (
      alignedB - alignedA ||
      computeSetupScore(b, isBull) - computeSetupScore(a, isBull) ||
      agreeB - agreeA ||
      strB - strA ||
      flowB - flowA ||
      absB - absA
    );
  }
  if (sort === "FLOW_SCORE") {
    return (
      alignedB - alignedA ||
      agreeB - agreeA ||
      strB - strA ||
      flowB - flowA ||
      absB - absA
    );
  }
  return absB - absA || strB - strA || flowB - flowA;
}

/**
 * 4-quadrant OI Build-Up classification (price x OI or price x CVD fallback).
 */
export function classifyBuildup(
  priceChgPct: number,
  oiChgPct: number
): BuildupQuadrant | null {
  if (!Number.isFinite(priceChgPct) || !Number.isFinite(oiChgPct)) return null;
  const up = priceChgPct >= 0;
  if (oiChgPct >= 0) return up ? "LONG BUILD-UP" : "SHORT BUILD-UP";
  return up ? "SHORT COVERING" : "LONG UNWINDING";
}

export function inferBuildupFromFlow(
  priceChgPct: number,
  cvd: number
): BuildupQuadrant {
  const up = priceChgPct >= 0;
  if (up) return cvd >= 0 ? "LONG BUILD-UP" : "SHORT COVERING";
  return cvd <= 0 ? "SHORT BUILD-UP" : "LONG UNWINDING";
}

/**
 * Evaluates live Order-Flow & Order-Block manual-review alerts with caution downgrade.
 */
export function evaluateOrderFlowAlerts(
  candidates: OrderBlockCandidate[],
  options: { minAgree?: number; obProximityPct?: number; nowMs?: number } = {}
): OrderFlowAlert[] {
  const minAgree = options.minAgree ?? 4;
  const obProximityPct = options.obProximityPct ?? 0.5;
  const nowMs = options.nowMs ?? Date.now();
  const alerts: OrderFlowAlert[] = [];

  for (const c of candidates) {
    if (c.flow.side === "FLAT") continue;
    const isBull = c.flow.side === "BULL";
    const actionVerb = isBull ? "BUY" : "SELL";
    const obLabel = isBull ? "Bullish OB" : "Bearish OB";
    const ob = c.primaryOB;
    const plan = c.referencePlan;
    const caution = (ob?.qualityNotes ?? []).filter(
      n => n === "after 14:30" || n === "against VWAP"
    );
    const cautionText = caution.length
      ? ` Caution: ${caution.join(", ")} (weaker backtest edge).`
      : "";

    if (c.flow.agree >= minAgree && ob && ob.status === "IN_ZONE" && plan) {
      alerts.push({
        id: `${c.symbol}:IN_ZONE`,
        symbol: c.symbol,
        yahooSymbol: c.yahooSymbol,
        type: "IN_ZONE",
        priority: caution.length ? "MEDIUM" : "HIGH",
        side: c.flow.side,
        action: actionVerb,
        title: `${c.symbol} — IN ${actionVerb} ORDER BLOCK (${c.flow.agree}/${c.flow.n} ${c.flow.side})`,
        message: `${c.symbol} (${c.chgPct >= 0 ? "+" : ""}${c.chgPct.toFixed(2)}%) is inside ${obLabel} ${plan.zoneText} (${ob.str}x impulse, quality ${ob.quality}/100). Ref stop ${plan.invalidation}, T1 ${plan.target1}.${cautionText}`,
        ltp: c.ltp,
        chgPct: c.chgPct,
        agree: c.flow.agree,
        totalChecks: c.flow.n,
        strengthScore: c.flow.strengthScore,
        obBot: ob.bot,
        obTop: ob.top,
        obDistPct: 0,
        obStr: ob.str,
        obStatus: ob.status,
        invalidation: plan.invalidation,
        target1: plan.target1,
        target2: plan.target2,
        cautionNotes: caution,
        createdAt: nowMs,
      });
      continue;
    }

    if (
      c.flow.agree >= minAgree &&
      ob &&
      (ob.status === "UNTESTED" || ob.status === "RETESTED_HELD") &&
      ob.distPct !== null &&
      ob.distPct > 0 &&
      ob.distPct <= obProximityPct &&
      plan
    ) {
      alerts.push({
        id: `${c.symbol}:APPROACHING_OB`,
        symbol: c.symbol,
        yahooSymbol: c.yahooSymbol,
        type: "APPROACHING_OB",
        priority: caution.length ? "NORMAL" : "MEDIUM",
        side: c.flow.side,
        action: actionVerb,
        title: `${c.symbol} — ${ob.distPct.toFixed(2)}% from ${actionVerb} OB (${c.flow.agree}/${c.flow.n})`,
        message: `${c.symbol} is ${ob.distPct.toFixed(2)}% from ${ob.status.toLowerCase()} ${obLabel} ${plan.zoneText} (quality ${ob.quality}/100). Ref stop ${plan.invalidation}, T1 ${plan.target1}.${cautionText}`,
        ltp: c.ltp,
        chgPct: c.chgPct,
        agree: c.flow.agree,
        totalChecks: c.flow.n,
        strengthScore: c.flow.strengthScore,
        obBot: ob.bot,
        obTop: ob.top,
        obDistPct: ob.distPct,
        obStr: ob.str,
        obStatus: ob.status,
        invalidation: plan.invalidation,
        target1: plan.target1,
        target2: plan.target2,
        cautionNotes: caution,
        createdAt: nowMs,
      });
      continue;
    }

    if (c.flow.agree >= minAgree && c.flow.strengthScore >= 65) {
      alerts.push({
        id: `${c.symbol}:NEW_STRONG_FLOW`,
        symbol: c.symbol,
        yahooSymbol: c.yahooSymbol,
        type: "NEW_STRONG_FLOW",
        priority: "NORMAL",
        side: c.flow.side,
        action: actionVerb,
        title: `${c.symbol} — Strong ${c.flow.side} Flow #${c.flow.rank ?? "-"} (${c.flow.agree}/${c.flow.n})`,
        message: `${c.symbol} (${c.chgPct >= 0 ? "+" : ""}${c.chgPct.toFixed(2)}%) shows ${c.flow.agree}/${c.flow.n} confluence (Strength ${c.flow.strengthScore}/100, CVD ${c.rupeeFlowCr >= 0 ? "+" : ""}${c.rupeeFlowCr.toFixed(2)} Cr).${plan ? ` Aligned ${obLabel}: ${plan.zoneText}.` : ""}`,
        ltp: c.ltp,
        chgPct: c.chgPct,
        agree: c.flow.agree,
        totalChecks: c.flow.n,
        strengthScore: c.flow.strengthScore,
        obBot: ob?.bot ?? null,
        obTop: ob?.top ?? null,
        obDistPct: ob?.distPct ?? null,
        obStr: ob?.str ?? null,
        obStatus: ob?.status ?? null,
        invalidation: plan?.invalidation ?? null,
        target1: plan?.target1 ?? null,
        target2: plan?.target2 ?? null,
        cautionNotes: caution,
        createdAt: nowMs,
      });
    }
  }

  const prioRank = { HIGH: 0, MEDIUM: 1, NORMAL: 2 };
  alerts.sort(
    (a, b) => prioRank[a.priority] - prioRank[b.priority] || b.strengthScore - a.strengthScore
  );
  return alerts.slice(0, 20);
}

/**
 * Causal Order-Block Retest Backtest (exact port of tredye-noti src/engine/ob-backtest.js).
 */
function simulateCausalTrade(
  day: CandleTuple[],
  j: number,
  bull: boolean,
  entry: number,
  stop: number
) {
  const R = Math.abs(entry - stop);
  const dir = bull ? 1 : -1;
  const n = day.length;
  const firstHit: Record<1 | 1.5 | 2, "T" | "S" | "N" | null> = {
    1: null,
    1.5: null,
    2: null,
  };
  let mfeR = 0;
  let maeR = 0;
  let stopped = false;

  for (let b = j; b < n; b++) {
    const c = day[b];
    const fav = b === j ? dir * (c[4] - entry) : bull ? c[2] - entry : entry - c[3];
    const adv = bull ? entry - c[3] : c[2] - entry;
    const stopHit = bull ? c[3] <= stop : c[2] >= stop;

    if (!stopped) {
      if (b > j) {
        for (const t of [1, 1.5, 2] as const) {
          if (firstHit[t] === null && !stopHit && fav >= t * R) {
            firstHit[t] = "T";
          }
        }
      }
      mfeR = Math.max(mfeR, (stopHit ? Math.min(fav, 0) : fav) / R);
      maeR = Math.max(maeR, Math.min(adv, R) / R);
      if (stopHit) {
        stopped = true;
        for (const t of [1, 1.5, 2] as const) {
          if (firstHit[t] === null) firstHit[t] = "S";
        }
      }
    }
  }

  const last = day[n - 1][4];
  const eodR = stopped ? -1 : (dir * (last - entry)) / R;
  const resolved = {
    1: firstHit[1] ?? "N",
    1.5: firstHit[1.5] ?? "N",
    2: firstHit[2] ?? "N",
  } as const;
  const exp15R =
    resolved[1.5] === "T" ? 1.5 : resolved[1.5] === "S" ? -1 : eodR;

  return {
    firstHit: resolved,
    exp15R,
    mfeR,
    maeR,
  };
}

function deterministicRng(seed: number): () => number {
  let state = seed >>> 0 || 123456789;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function runCausalOrderBlockBacktest(params: {
  symbol: string;
  yahooSymbol: string;
  sessions: Array<{ date: string; bars: Array<CandleTuple | RawBarInput> }>;
  zoneKind?: "wick" | "body";
  stopKind?: "atr50" | "zone25";
  costPct?: number;
  source?: string;
}): OrderBlockBacktestResponse {
  const zoneKind = params.zoneKind ?? "wick";
  const stopKind = params.stopKind ?? "atr50";
  const costPct = params.costPct ?? 0.05;
  const rng = deterministicRng(424242);
  const trades: OrderBlockBacktestTrade[] = [];

  for (const session of params.sessions) {
    const day = session.bars
      .map(toCandleTuple)
      .filter((c): c is CandleTuple => c !== null);
    if (day.length < 18) continue;

    // Causal birth detection
    const blocks: Array<{
      bull: boolean;
      side: "BULL" | "BEAR";
      i: number;
      born: number;
      top: number;
      bot: number;
      str: number;
      atrAtBirth: number;
    }> = [];

    const trailingRange = (end: number) => {
      const start = Math.max(0, end - OB_RULES.atrLookback);
      if (end <= start) return 0;
      let s = 0;
      for (let k = start; k < end; k++) s += Math.max(0, day[k][2] - day[k][3]);
      return s / (end - start);
    };

    for (let l = 3; l < day.length - 1; l++) {
      const r = day[l];
      const avgRange =
        trailingRange(l) || Math.max(1e-6, Math.abs(r[4]) * 0.0005);
      const prev = day.slice(Math.max(0, l - 6), l + 1);
      const prevHi = Math.max(...prev.map(c => c[2]));
      const prevLo = Math.min(...prev.map(c => c[3]));

      for (const bull of [true, false]) {
        if (bull ? r[4] >= r[1] : r[4] <= r[1]) continue;
        let born = -1;
        let extreme = bull ? -Infinity : Infinity;
        for (let k = l + 1; k <= Math.min(l + 3, day.length - 1); k++) {
          extreme = bull
            ? Math.max(extreme, day[k][4])
            : Math.min(extreme, day[k][4]);
          const broke = bull ? extreme > prevHi : extreme < prevLo;
          const move = bull ? extreme - r[3] : r[2] - extreme;
          if (broke && move >= 1.8 * avgRange) {
            born = k;
            break;
          }
        }
        if (born < 0) continue;
        const top = zoneKind === "body" ? Math.max(r[1], r[4]) : r[2];
        const bot = zoneKind === "body" ? Math.min(r[1], r[4]) : r[3];
        if (!(top > bot)) continue;
        const move = bull ? extreme - r[3] : r[2] - extreme;
        blocks.push({
          bull,
          side: bull ? "BULL" : "BEAR",
          i: l,
          born,
          top,
          bot,
          str: move / avgRange,
          atrAtBirth: avgRange,
        });
      }
    }

    const active: Array<{ bull: boolean; born: number; deadAt: number; top: number; bot: number }> = [];
    for (const blk of blocks) {
      const overlaps = active.some(
        a =>
          a.bull === blk.bull &&
          a.deadAt > blk.born &&
          blk.bot <= a.top &&
          blk.top >= a.bot &&
          a.born <= blk.born
      );
      if (overlaps) continue;
      const rec = {
        bull: blk.bull,
        born: blk.born,
        deadAt: day.length,
        top: blk.top,
        bot: blk.bot,
      };
      active.push(rec);

      let touches = 0;
      let inZonePrev = false;
      for (let j = blk.born + 1; j < day.length && touches < 2; j++) {
        const c = day[j];
        const touch = blk.bull ? c[3] <= blk.top : c[2] >= blk.bot;
        if (!touch) {
          inZonePrev = false;
          continue;
        }
        if (inZonePrev) continue;
        inZonePrev = true;
        touches += 1;

        const atr = trailingRange(j) || blk.atrAtBirth;
        const entry = blk.bull ? Math.min(blk.top, c[1]) : Math.max(blk.bot, c[1]);
        const stop = blk.bull
          ? stopKind === "atr50"
            ? blk.bot - 0.5 * atr
            : blk.bot - 0.25 * Math.max(blk.top - blk.bot, entry * 0.0015)
          : stopKind === "atr50"
            ? blk.top + 0.5 * atr
            : blk.top + 0.25 * Math.max(blk.top - blk.bot, entry * 0.0015);
        if (blk.bull ? !(entry > stop) : !(entry < stop)) continue;

        // Session VWAP before touch
        let pv = 0;
        let vv = 0;
        for (let k = 0; k < j; k++) {
          pv += ((day[k][2] + day[k][3] + day[k][4]) / 3) * day[k][5];
          vv += day[k][5];
        }
        const vwap = vv > 0 ? pv / vv : null;
        const prevClose = day[j - 1][4];
        const withVwap =
          vwap === null ? null : blk.bull ? prevClose > vwap : prevClose < vwap;

        const sim = simulateCausalTrade(day, j, blk.bull, entry, stop);
        const riskFrac = Math.abs(entry - stop) / entry;
        const riskPct = riskFrac * 100;
        const costR = riskPct > 0 ? costPct / riskPct : 0;

        const cj = Math.min(
          day.length - 2,
          blk.born + 1 + Math.floor(rng() * Math.max(1, day.length - blk.born - 2))
        );
        const cEntry = day[cj][1];
        const cStop = blk.bull ? cEntry * (1 - riskFrac) : cEntry * (1 + riskFrac);
        const ctrl = simulateCausalTrade(day, cj, blk.bull, cEntry, cStop);

        trades.push({
          date: session.date,
          side: blk.side,
          touch: touches,
          barsSinceBirth: j - blk.born,
          zoneAtr: round2((blk.top - blk.bot) / atr),
          str: round2(blk.str),
          withVwap,
          entry: round2(entry),
          stop: round2(stop),
          riskPct: round2(riskPct),
          firstHit1R: sim.firstHit[1],
          firstHit15R: sim.firstHit[1.5],
          firstHit2R: sim.firstHit[2],
          exp15R: round2(sim.exp15R),
          netExp15R: round2(sim.exp15R - costR),
          controlExp15R: round2(ctrl.exp15R),
          mfeR: round2(sim.mfeR),
          maeR: round2(sim.maeR),
        });

        const closeBeyond = blk.bull ? c[4] < blk.bot : c[4] > blk.top;
        if (closeBeyond) {
          rec.deadAt = j;
          break;
        }
      }
    }
  }

  const avg = (arr: number[]) =>
    arr.length ? round2(arr.reduce((s, x) => s + x, 0) / arr.length) : null;
  const med = (arr: number[]) => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const m = s.length >> 1;
    return round2(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
  };
  const n = trades.length;
  const grossR15 = avg(trades.map(t => t.exp15R));
  const netR15 = avg(trades.map(t => t.netExp15R));
  const controlR15 = avg(trades.map(t => t.controlExp15R));
  const grossPct15 = avg(trades.map(t => t.exp15R * t.riskPct));
  const netPct15 = avg(trades.map(t => t.exp15R * t.riskPct - costPct));

  return {
    symbol: params.symbol,
    yahooSymbol: params.yahooSymbol,
    zoneKind,
    stopKind,
    costPct,
    sessionsAnalyzed: params.sessions.length,
    totalTrades: n,
    summary: {
      winRate1R: n ? round2((100 * trades.filter(t => t.firstHit1R === "T").length) / n) : null,
      winRate15R: n ? round2((100 * trades.filter(t => t.firstHit15R === "T").length) / n) : null,
      winRate2R: n ? round2((100 * trades.filter(t => t.firstHit2R === "T").length) / n) : null,
      grossR15,
      netR15,
      controlR15,
      edgeVsControlR:
        grossR15 !== null && controlR15 !== null ? round2(grossR15 - controlR15) : null,
      grossPct15,
      netPct15,
      medianRiskPct: med(trades.map(t => t.riskPct)),
      avgMfeR: avg(trades.map(t => t.mfeR)),
      avgMaeR: avg(trades.map(t => t.maeR)),
    },
    trades: trades.slice(-40).reverse(),
    source: params.source ?? "Yahoo Finance 5m Intraday (Causal OB Backtester)",
    fetchedAt: Date.now(),
  };
}

/**
 * Feed health watchdog rules (ported from tredye-noti src/engine/feed-health.js).
 */
export function tradeAgeSec(
  lastTradeMs: number,
  nowMs: number,
  marketOpen: boolean
): number | null {
  if (!marketOpen || !(lastTradeMs > 0) || !(nowMs > 0)) return null;
  const d = new Date(nowMs + IST_OFFSET_MS);
  const openMs =
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) -
    IST_OFFSET_MS +
    (9 * 60 + 15) * 60000;
  const from = Math.max(lastTradeMs, openMs);
  return Math.max(0, Math.round((nowMs - from) / 1000));
}

export function isSocketSilent(params: {
  marketOpen: boolean;
  connected: boolean;
  nowMs: number;
  openedMs: number;
  activeStocks: number;
  subscribed: number;
  streak?: number;
}): boolean {
  if (!params.marketOpen || !params.connected || !(params.subscribed > 0)) {
    return false;
  }
  const graceMs = Math.min(5 * 60000, 45000 * 2 ** Math.max(0, params.streak ?? 0));
  if (params.nowMs - params.openedMs <= graceMs) return false;
  return params.activeStocks < Math.max(5, Math.ceil(params.subscribed * 0.1));
}
