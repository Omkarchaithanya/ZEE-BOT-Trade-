import fs from "node:fs";
import path from "node:path";
import type {
  FnoDirectoryEntry,
  OrderBlockBacktestResponse,
  OrderBlockCandidate,
  OrderBlockFunnelResponse,
  OrderBlockInspectResponse,
  OrderBlockSortMode,
} from "@shared/orderBlockFlow";
import { fetchStockChart } from "./financialApi";
import { resolveTicker } from "./tickerResolver";
import {
  buildTapeFlowProfile,
  compareOrderBlockCandidates,
  computeSetupScore,
  evaluateOrderFlowAlerts,
  formatISTTime,
  getNseMarketStatus,
  inferBuildupFromFlow,
  istDayOf,
  locateActionableOB,
  runCausalOrderBlockBacktest,
  scoreAndRankUniverse,
  type CandleTuple,
} from "./orderBlockEngine";

/**
 * Curated high-liquidity NSE F&O leaders across all key sectors for fast out-of-the-box
 * funnel scans; users can also filter by any sector or inspect any of the 220 F&O symbols.
 */
const DEFAULT_FNO_LEADERS = [
  "RELIANCE",
  "HDFCBANK",
  "ICICIBANK",
  "SBIN",
  "TCS",
  "INFY",
  "BHARTIARTL",
  "BAJFINANCE",
  "LT",
  "AXISBANK",
  "KOTAKBANK",
  "M&M",
  "SUNPHARMA",
  "HAL",
  "BEL",
  "TRENT",
];

let cachedDirectory: FnoDirectoryEntry[] | null = null;
let cachedDirMap: Map<string, FnoDirectoryEntry> | null = null;

function loadFnoDirectory(): {
  list: FnoDirectoryEntry[];
  bySymbol: Map<string, FnoDirectoryEntry>;
} {
  if (cachedDirectory && cachedDirMap) {
    return { list: cachedDirectory, bySymbol: cachedDirMap };
  }
  const candidates = [
    path.resolve(process.cwd(), "server/lens/data/fno-sectors.json"),
    path.resolve(import.meta.dirname ?? process.cwd(), "data/fno-sectors.json"),
  ];
  let raw: Record<string, { name: string; sector: string }> = {};
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      raw = JSON.parse(fs.readFileSync(p, "utf8")) as Record<
        string,
        { name: string; sector: string }
      >;
      break;
    }
  }
  const list: FnoDirectoryEntry[] = Object.entries(raw)
    .map(([symbol, info]) => ({
      symbol,
      yahooSymbol: `${symbol}.NS`,
      name: info.name,
      sector: info.sector,
    }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  const bySymbol = new Map(list.map(e => [e.symbol.toUpperCase(), e]));
  cachedDirectory = list;
  cachedDirMap = bySymbol;
  return { list, bySymbol };
}

export function getFnoUniverse(): {
  total: number;
  sectors: string[];
  entries: FnoDirectoryEntry[];
} {
  const { list } = loadFnoDirectory();
  const sectors = Array.from(new Set(list.map(e => e.sector))).sort();
  return { total: list.length, sectors, entries: list };
}

function groupBarsByIstDay(
  bars: Array<{
    at: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>
): Array<{ date: string; tuples: CandleTuple[] }> {
  const byDay = new Map<string, CandleTuple[]>();
  for (const b of bars) {
    const tSec = b.at > 1e11 ? Math.floor(b.at / 1000) : b.at;
    const day = istDayOf(tSec * 1000);
    const list = byDay.get(day) ?? [];
    list.push([tSec, b.open, b.high, b.low, b.close, b.volume]);
    byDay.set(day, list);
  }
  return Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, tuples]) => ({ date, tuples }));
}

interface RawStockSnapshot {
  symbol: string;
  yahooSymbol: string;
  name: string;
  sector: string;
  currency: string;
  ltp: number;
  previousClose: number;
  chgPct: number;
  sessionDate: string;
  sessionTuples: CandleTuple[];
  volPct: number;
}

const funnelScanCache = new Map<
  string,
  { expiresAt: number; snapshots: RawStockSnapshot[] }
>();

async function scanSymbolSnapshot(
  rawSymbol: string
): Promise<RawStockSnapshot | null> {
  const { bySymbol } = loadFnoDirectory();
  const cleanKey = rawSymbol
    .trim()
    .toUpperCase()
    .replace(/\.(NS|BO)$/i, "");
  const dirEntry = bySymbol.get(cleanKey);
  const resolved = dirEntry
    ? { yahooSymbol: dirEntry.yahooSymbol, displayName: dirEntry.name }
    : resolveTicker(rawSymbol);

  try {
    const chart = await fetchStockChart(resolved.yahooSymbol, "5d", "5m");
    if (!chart.bars.length) return null;
    const days = groupBarsByIstDay(chart.bars);
    const latest = days[days.length - 1];
    if (!latest || latest.tuples.length < 3) return null;

    const tuples = latest.tuples;
    const lastBar = tuples[tuples.length - 1];
    const ltp = chart.quote.price > 0 ? chart.quote.price : lastBar[4];
    const prevDay = days.length >= 2 ? days[days.length - 2] : null;
    const previousClose =
      prevDay && prevDay.tuples.length
        ? prevDay.tuples[prevDay.tuples.length - 1][4]
        : chart.quote.previousClose > 0
          ? chart.quote.previousClose
          : tuples[0][1];
    const chgPct =
      previousClose > 0
        ? Math.round(((ltp - previousClose) / previousClose) * 10000) / 100
        : chart.quote.changePct;

    const tail = tuples.slice(-14);
    const volPct =
      tail.reduce(
        (s, c) => s + (c[4] > 0 ? ((c[2] - c[3]) / c[4]) * 100 : 0),
        0
      ) / Math.max(1, tail.length);

    return {
      symbol: dirEntry ? dirEntry.symbol : cleanKey,
      yahooSymbol: resolved.yahooSymbol,
      name: dirEntry?.name ?? chart.quote.displayName ?? resolved.displayName,
      sector: dirEntry?.sector ?? "Global / Other",
      currency: chart.quote.currency || "INR",
      ltp,
      previousClose,
      chgPct,
      sessionDate: latest.date,
      sessionTuples: tuples,
      volPct: volPct > 0 ? volPct : 0.3,
    };
  } catch {
    return null;
  }
}

function buildCandidatesFromSnapshots(
  snapshots: RawStockSnapshot[],
  marketOpen: boolean
): {
  candidates: OrderBlockCandidate[];
  sectors: OrderBlockFunnelResponse["sectors"];
} {
  // 1. Compute tape flow profile first for each snapshot
  const tapeBySym = new Map(
    snapshots.map(s => [
      s.symbol,
      buildTapeFlowProfile(s.sessionTuples, { bins: 24, minBars: 3 }),
    ])
  );

  // 2. Score & rank full scanned universe with P90 relative scaling
  const volPctBySymbol: Record<string, number> = {};
  const flowInputs = snapshots.map(s => {
    volPctBySymbol[s.symbol] = s.volPct;
    const tape = tapeBySym.get(s.symbol);
    return {
      symbol: s.symbol,
      sector: s.sector,
      ltp: s.ltp,
      chg_pct: s.chgPct,
      vwap: tape?.vwap ?? null,
      poc: tape?.poc ?? null,
      buy_pct: tape?.buyPct ?? null,
      cvd: tape?.cvd ?? 0,
      volume: tape?.volume ?? 0,
      imb: null,
      tv: (tape?.volume ?? 1) * s.ltp,
    };
  });

  const { bySymbol, sectors } = scoreAndRankUniverse(flowInputs, {
    volPctBySymbol,
  });

  // 3. Locate actionable Order Blocks + backtested OB_RULES quality + Volume Profile OB overlays
  const nowMs = marketOpen ? Date.now() : undefined;
  const candidates: OrderBlockCandidate[] = snapshots.map(s => {
    const flow = bySymbol[s.symbol];
    const tape = tapeBySym.get(s.symbol);
    const obLoc = locateActionableOB({
      ltp: s.ltp,
      candles: s.sessionTuples,
      candleMin: 5,
      flowSide: flow.side,
      vwap: tape?.vwap ?? null,
      poc: tape?.poc ?? null,
      vah: tape?.vah ?? null,
      val: tape?.val ?? null,
      currency: s.currency,
      nowMs,
    });

    const profileWithOB = buildTapeFlowProfile(s.sessionTuples, {
      bins: 20,
      minBars: 3,
      bullOB: obLoc.bestBullOB,
      bearOB: obLoc.bestBearOB,
    });

    const base: OrderBlockCandidate = {
      symbol: s.symbol,
      yahooSymbol: s.yahooSymbol,
      name: s.name,
      sector: s.sector,
      currency: s.currency,
      ltp: s.ltp,
      previousClose: s.previousClose,
      chgPct: s.chgPct,
      vwap: tape?.vwap ?? null,
      poc: tape?.poc ?? null,
      vah: tape?.vah ?? null,
      val: tape?.val ?? null,
      cvd: tape?.cvd ?? 0,
      buyPct: tape?.buyPct ?? null,
      volume: tape?.volume ?? 0,
      rupeeFlowCr: flow.rupeeFlowCr,
      atr: obLoc.atr,
      buildup: inferBuildupFromFlow(s.chgPct, tape?.cvd ?? 0),
      buildupSource: "PRICE_CVD_INFERRED",
      flow,
      setupScore: 0,
      primaryOB: obLoc.primaryOB,
      bestBullOB: obLoc.bestBullOB,
      bestBearOB: obLoc.bestBearOB,
      allOBs: obLoc.allOBs,
      referencePlan: obLoc.referencePlan,
      profileBins: profileWithOB?.bins ?? tape?.bins ?? [],
      eventRisk: s.chgPct <= -10,
      surge10Pct: s.chgPct >= 10,
      sessionDate: s.sessionDate,
      barCount: s.sessionTuples.length,
    };

    const isBull =
      flow.side === "BULL"
        ? true
        : flow.side === "BEAR"
          ? false
          : s.chgPct >= 0;
    base.setupScore = computeSetupScore(base, isBull);
    return base;
  });

  return { candidates, sectors };
}

export async function getOrderBlockFunnel(params: {
  sort?: OrderBlockSortMode;
  side?: "ALL" | "BULL" | "BEAR";
  sector?: string;
  limit?: number;
} = {}): Promise<OrderBlockFunnelResponse> {
  const sort: OrderBlockSortMode = params.sort ?? "SETUP_SCORE";
  const side = params.side ?? "ALL";
  const sectorFilter = params.sector && params.sector !== "ALL" ? params.sector : null;
  const limit = Math.max(6, Math.min(24, params.limit ?? 16));

  const { list, sectors: availableSectors } = {
    list: loadFnoDirectory().list,
    sectors: getFnoUniverse().sectors,
  };

  let targetSymbols: string[];
  if (sectorFilter) {
    targetSymbols = list
      .filter(e => e.sector.toLowerCase() === sectorFilter.toLowerCase())
      .slice(0, limit)
      .map(e => e.symbol);
  } else {
    targetSymbols = DEFAULT_FNO_LEADERS.slice(0, limit);
  }

  const cacheKey = `funnel:${sectorFilter ?? "DEFAULT"}:${targetSymbols.join(",")}`;
  const cached = funnelScanCache.get(cacheKey);
  let snapshots: RawStockSnapshot[];
  if (cached && cached.expiresAt > Date.now()) {
    snapshots = cached.snapshots;
  } else {
    const out: RawStockSnapshot[] = [];
    for (const sym of targetSymbols) {
      const snap = await scanSymbolSnapshot(sym);
      if (snap) out.push(snap);
    }
    snapshots = out;
    funnelScanCache.set(cacheKey, {
      expiresAt: Date.now() + 120_000,
      snapshots,
    });
  }

  const marketStatus = getNseMarketStatus();
  const { candidates, sectors } = buildCandidatesFromSnapshots(
    snapshots,
    marketStatus.open
  );

  const eventRisks = candidates.filter(c => c.eventRisk);
  const tradable = candidates.filter(c => !c.eventRisk);

  const rawBulls = tradable
    .filter(c => c.flow.side === "BULL" || (c.flow.side === "FLAT" && c.chgPct >= 0))
    .sort((a, b) => compareOrderBlockCandidates(a, b, true, sort));

  const rawBears = tradable
    .filter(c => c.flow.side === "BEAR" || (c.flow.side === "FLAT" && c.chgPct < 0))
    .sort((a, b) => compareOrderBlockCandidates(a, b, false, sort));

  const bulls = side === "BEAR" ? [] : rawBulls;
  const bears = side === "BULL" ? [] : rawBears;

  const advancers = candidates.filter(c => c.chgPct > 0).length;
  const decliners = candidates.filter(c => c.chgPct < 0).length;
  const unchanged = candidates.length - advancers - decliners;

  const buildupMix = {
    longBuildup: candidates.filter(c => c.buildup === "LONG BUILD-UP").length,
    shortCovering: candidates.filter(c => c.buildup === "SHORT COVERING").length,
    shortBuildup: candidates.filter(c => c.buildup === "SHORT BUILD-UP").length,
    longUnwinding: candidates.filter(c => c.buildup === "LONG UNWINDING").length,
  };

  const alerts = evaluateOrderFlowAlerts([...rawBulls, ...rawBears], {
    minAgree: 3,
    obProximityPct: 0.75,
  });

  return {
    marketStatus,
    sort,
    source: "Yahoo Finance 5m NSE Intraday Tape · Tredye OB Engine",
    fetchedAt: Date.now(),
    universeTotal: list.length,
    scannedCount: candidates.length,
    breadth: {
      advancers,
      decliners,
      unchanged,
      ratioPct:
        candidates.length > 0
          ? Math.round((advancers / candidates.length) * 100)
          : 50,
    },
    buildupMix,
    bulls,
    bears,
    eventRisks,
    sectors,
    alerts,
    availableSectors,
  };
}

export async function inspectOrderBlockStock(
  rawSymbol: string
): Promise<OrderBlockInspectResponse> {
  const snap = await scanSymbolSnapshot(rawSymbol);
  if (!snap) {
    throw new Error(`No recent 5-minute intraday candles found for ${rawSymbol}`);
  }
  const marketStatus = getNseMarketStatus();
  const { candidates } = buildCandidatesFromSnapshots([snap], marketStatus.open);
  const candidate = candidates[0];

  let cumPV = 0;
  let cumV = 0;
  const bars = snap.sessionTuples.map(c => {
    const vol = c[5] > 0 ? c[5] : 1;
    cumPV += ((c[2] + c[3] + c[4]) / 3) * vol;
    cumV += vol;
    return {
      t: c[0],
      timeIST: formatISTTime(c[0]),
      open: Math.round(c[1] * 100) / 100,
      high: Math.round(c[2] * 100) / 100,
      low: Math.round(c[3] * 100) / 100,
      close: Math.round(c[4] * 100) / 100,
      volume: Math.round(c[5]),
      vwap: Math.round((cumPV / cumV) * 100) / 100,
    };
  });

  return {
    candidate,
    bars,
    marketStatus,
    source: "Yahoo Finance 5m Intraday Tape · Tredye OB Engine",
    fetchedAt: Date.now(),
  };
}

export async function runLiveOrderBlockBacktest(params: {
  symbol: string;
  zoneKind?: "wick" | "body";
  stopKind?: "atr50" | "zone25";
  costPct?: number;
}): Promise<OrderBlockBacktestResponse> {
  const { bySymbol } = loadFnoDirectory();
  const cleanKey = params.symbol
    .trim()
    .toUpperCase()
    .replace(/\.(NS|BO)$/i, "");
  const dirEntry = bySymbol.get(cleanKey);
  const resolved = dirEntry
    ? { yahooSymbol: dirEntry.yahooSymbol }
    : resolveTicker(params.symbol);

  const chart = await fetchStockChart(resolved.yahooSymbol, "5d", "5m");
  if (!chart.bars.length) {
    throw new Error(`No intraday 5m candles available for ${resolved.yahooSymbol}`);
  }
  const days = groupBarsByIstDay(chart.bars).map(d => ({
    date: d.date,
    bars: d.tuples,
  }));

  return runCausalOrderBlockBacktest({
    symbol: dirEntry ? dirEntry.symbol : cleanKey,
    yahooSymbol: resolved.yahooSymbol,
    sessions: days,
    zoneKind: params.zoneKind ?? "wick",
    stopKind: params.stopKind ?? "atr50",
    costPct: params.costPct ?? 0.05,
    source: "Yahoo Finance 5d/5m Intraday · Causal OB Retest Engine",
  });
}
