import { callDataApi, type DataApiCallOptions } from "../_core/dataApi";
import type {
  ChartInterval,
  ChartPayload,
  ChartRange,
  CompanyProfileData,
  ComparePayload,
  CompareSeries,
  CurrencyConversionResult,
  DeepDivePayload,
  EarningsAndFilingsPayload,
  EarningsEventRecord,
  FilingRecord,
  FinancialRatiosSummary,
  FinancialStatementRow,
  FinancialStatementsPayload,
  HoldersData,
  InsightsData,
  LiveSignalRow,
  MacroPayload,
  MarketOverviewPayload,
  OhlcvBar,
  OptionContractRow,
  OptionsChainPayload,
  QuoteSnapshot,
  ScreenerPayload,
  ScreenerRow,
} from "../../shared/financialResearch";
import {
  buildChartOverlaySeries,
  computeQuantTechnicals,
} from "./quantMetrics";
import {
  INDIAN_BENCHMARKS,
  NSE_BLUECHIPS,
  US_LEADERS,
  lookupQuartrCompany,
  resolveTicker,
  type CuratedInstrument,
} from "./tickerResolver";

export type DataApiCaller = (
  apiId: string,
  options?: DataApiCallOptions
) => Promise<unknown>;

type CacheEntry<T> = { value: T; expiresAt: number };

const cache = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();

const YAHOO_MIN_SPACING_MS = 560;
let yahooQueue: Promise<void> = Promise.resolve();
let lastYahooCallAt = 0;

const CIRCUIT_TTL_MS = 10 * 60 * 1000;
let massiveUnavailableUntil = 0;
let quartrUnavailableUntil = 0;

const SEC_USER_AGENT = "ZEE-BOT-Trade-Pro/1.0 (research@zeebot.local)";

function getCached<T>(key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCached<T>(key: string, value: T, ttlMs: number): T {
  cache.set(key, value ? { value, expiresAt: Date.now() + ttlMs } : { value, expiresAt: Date.now() + Math.min(ttlMs, 30_000) });
  return value;
}

export function clearFinancialApiCache(): void {
  cache.clear();
  inflight.clear();
  massiveUnavailableUntil = 0;
  quartrUnavailableUntil = 0;
}

function isApiNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("api not found") ||
    msg.includes("failed_precondition") ||
    msg.includes("404") ||
    msg.includes("not configured")
  );
}

function stringifyQuery(
  query?: Record<string, string | number | boolean | undefined>
): Record<string, string> | undefined {
  if (!query) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null) out[k] = String(v);
  }
  return out;
}

async function callYahooRateLimited(
  apiId: string,
  options: DataApiCallOptions,
  cacheKey: string,
  ttlMs: number,
  caller: DataApiCaller = callDataApi
): Promise<{ data: unknown; cached: boolean }> {
  const hit = getCached<unknown>(cacheKey);
  if (hit !== null) return { data: hit, cached: true };

  const existing = inflight.get(cacheKey);
  if (existing) {
    const data = await existing;
    return { data, cached: true };
  }

  const run = (async () => {
    // Only pace when using the real network caller
    if (caller === callDataApi) {
      const waitTurn = yahooQueue.then(async () => {
        const elapsed = Date.now() - lastYahooCallAt;
        if (elapsed < YAHOO_MIN_SPACING_MS) {
          await new Promise(res => setTimeout(res, YAHOO_MIN_SPACING_MS - elapsed));
        }
        lastYahooCallAt = Date.now();
      });
      yahooQueue = waitTurn.catch(() => {});
      await waitTurn;
    }
    const result = await caller(apiId, options);
    setCached(cacheKey, result, ttlMs);
    return result;
  })();

  inflight.set(cacheKey, run);
  try {
    const data = await run;
    return { data, cached: false };
  } finally {
    inflight.delete(cacheKey);
  }
}

async function callMassiveSafe(
  apiId: string,
  options: {
    query?: Record<string, string | number | boolean | undefined>;
    pathParams?: Record<string, string | number>;
  },
  cacheKey: string,
  ttlMs: number,
  caller: DataApiCaller = callDataApi
): Promise<unknown | null> {
  if (caller === callDataApi && Date.now() < massiveUnavailableUntil) {
    return null;
  }
  const hit = getCached<unknown>(cacheKey);
  if (hit !== null) return hit;

  try {
    const res = await caller(apiId, {
      query: stringifyQuery(options.query),
      pathParams: options.pathParams,
    });
    if (res && typeof res === "object" && "code" in res && (res as { code?: string }).code === "failed_precondition") {
      if (caller === callDataApi) massiveUnavailableUntil = Date.now() + CIRCUIT_TTL_MS;
      return null;
    }
    setCached(cacheKey, res, ttlMs);
    return res;
  } catch (err) {
    if (isApiNotFoundError(err) && caller === callDataApi) {
      massiveUnavailableUntil = Date.now() + CIRCUIT_TTL_MS;
    }
    return null;
  }
}

async function callQuartrSafe(
  apiId: string,
  options: {
    query?: Record<string, string | number | boolean | undefined>;
    pathParams?: Record<string, string | number>;
  },
  cacheKey: string,
  ttlMs: number,
  caller: DataApiCaller = callDataApi
): Promise<unknown | null> {
  if (caller === callDataApi && Date.now() < quartrUnavailableUntil) {
    return null;
  }
  const hit = getCached<unknown>(cacheKey);
  if (hit !== null) return hit;

  try {
    const res = await caller(apiId, {
      query: stringifyQuery(options.query),
      pathParams: options.pathParams,
    });
    if (res && typeof res === "object" && "code" in res && (res as { code?: string }).code === "failed_precondition") {
      if (caller === callDataApi) quartrUnavailableUntil = Date.now() + CIRCUIT_TTL_MS;
      return null;
    }
    setCached(cacheKey, res, ttlMs);
    return res;
  } catch (err) {
    if (isApiNotFoundError(err) && caller === callDataApi) {
      quartrUnavailableUntil = Date.now() + CIRCUIT_TTL_MS;
    }
    return null;
  }
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (v && typeof v === "object" && "raw" in v) {
    const raw = (v as { raw?: unknown }).raw;
    return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  }
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(v: unknown): string | null {
  if (typeof v === "string" && v.trim().length > 0) return v.trim();
  if (v && typeof v === "object" && "fmt" in v) {
    const fmt = (v as { fmt?: unknown }).fmt;
    return typeof fmt === "string" && fmt.trim().length > 0 ? fmt.trim() : null;
  }
  return null;
}

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function formatEpoch(sec: number, isIntraday: boolean): string {
  const d = new Date(sec * 1000);
  if (isIntraday) {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
  return d.toISOString().slice(0, 10);
}

type ParsedYahooChart = {
  quote: QuoteSnapshot;
  bars: OhlcvBar[];
  dividends: Array<{ exDate: string; amount: number; currency: string }>;
  splits: Array<{ executionDate: string; splitFrom: number; splitTo: number }>;
};

function parseYahooChartResponse(
  raw: unknown,
  inputSymbol: string,
  interval: ChartInterval,
  cached: boolean
): ParsedYahooChart {
  const resolved = resolveTicker(inputSymbol);
  const chart = rec(rec(raw).chart);
  const result = rec(arr(chart.result)[0]);
  const meta = rec(result.meta);

  const timestamps = arr(result.timestamp)
    .map(t => (typeof t === "number" ? t : null))
    .filter((t): t is number => t !== null);

  const indicators = rec(result.indicators);
  const quoteObj = rec(arr(indicators.quote)[0]);
  const adjObj = rec(arr(indicators.adjclose)[0]);

  const opens = arr(quoteObj.open);
  const highs = arr(quoteObj.high);
  const lows = arr(quoteObj.low);
  const closes = arr(quoteObj.close);
  const volumes = arr(quoteObj.volume);
  const adjCloses = arr(adjObj.adjclose);

  const isIntraday = ["1m", "5m", "15m", "1h"].includes(interval);
  const bars: OhlcvBar[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const c = num(closes[i]);
    if (c === null) continue;
    const o = num(opens[i]) ?? c;
    const h = num(highs[i]) ?? Math.max(o, c);
    const l = num(lows[i]) ?? Math.min(o, c);
    const vol = num(volumes[i]) ?? 0;
    const adj = num(adjCloses[i]) ?? undefined;
    bars.push({
      at: timestamps[i] * 1000,
      date: formatEpoch(timestamps[i], isIntraday),
      open: Math.round(o * 100) / 100,
      high: Math.round(h * 100) / 100,
      low: Math.round(l * 100) / 100,
      close: Math.round(c * 100) / 100,
      volume: Math.max(0, Math.round(vol)),
      ...(adj !== undefined ? { adjClose: Math.round(adj * 100) / 100 } : {}),
    });
  }

  const lastBar = bars[bars.length - 1];
  const prevBar = bars.length >= 2 ? bars[bars.length - 2] : lastBar;

  const price =
    num(meta.regularMarketPrice) ?? (lastBar ? lastBar.close : 0);
  const isDailyBars = interval === "1d";
  const previousClose =
    num(meta.regularMarketPreviousClose) ??
    num(meta.previousClose) ??
    (isDailyBars && prevBar ? prevBar.close : null) ??
    num(meta.chartPreviousClose) ??
    (prevBar ? prevBar.close : price);
  const change = Math.round((price - previousClose) * 100) / 100;
  const changePct =
    previousClose > 0
      ? Math.round(((price - previousClose) / previousClose) * 10000) / 100
      : 0;

  const currency = str(meta.currency) ?? resolved.currency;
  const displayName =
    str(meta.shortName) ?? str(meta.longName) ?? resolved.displayName;
  const exchange = str(meta.exchangeName) ?? resolved.exchange;
  const marketTimeSec = num(meta.regularMarketTime);

  // Extract dividends & splits from Yahoo chart events
  const events = rec(result.events);
  const divMap = rec(events.dividends);
  const dividends = Object.values(divMap)
    .map(d => {
      const o = rec(d);
      const amount = num(o.amount);
      const dt = num(o.date);
      if (amount === null || dt === null) return null;
      return {
        exDate: new Date(dt * 1000).toISOString().slice(0, 10),
        amount: Math.round(amount * 10000) / 10000,
        currency,
      };
    })
    .filter((x): x is { exDate: string; amount: number; currency: string } => x !== null)
    .sort((a, b) => b.exDate.localeCompare(a.exDate));

  const splitMap = rec(events.splits);
  const splits = Object.values(splitMap)
    .map(s => {
      const o = rec(s);
      const numer = num(o.numerator);
      const denom = num(o.denominator);
      const dt = num(o.date);
      if (numer === null || denom === null || dt === null) return null;
      return {
        executionDate: new Date(dt * 1000).toISOString().slice(0, 10),
        splitFrom: denom,
        splitTo: numer,
      };
    })
    .filter((x): x is { executionDate: string; splitFrom: number; splitTo: number } => x !== null)
    .sort((a, b) => b.executionDate.localeCompare(a.executionDate));

  const quote: QuoteSnapshot = {
    symbol: resolved.yahooSymbol,
    baseTicker: resolved.baseTicker,
    displayName,
    market: resolved.market,
    exchange,
    currency,
    price: Math.round(price * 100) / 100,
    previousClose: Math.round(previousClose * 100) / 100,
    change,
    changePct,
    dayHigh: num(meta.regularMarketDayHigh) ?? (lastBar ? lastBar.high : null),
    dayLow: num(meta.regularMarketDayLow) ?? (lastBar ? lastBar.low : null),
    volume: num(meta.regularMarketVolume) ?? (lastBar ? lastBar.volume : null),
    fiftyTwoWeekHigh: num(meta.fiftyTwoWeekHigh),
    fiftyTwoWeekLow: num(meta.fiftyTwoWeekLow),
    marketTime: marketTimeSec ? marketTimeSec * 1000 : lastBar ? lastBar.at : null,
    source: "Yahoo Finance",
    cached,
  };

  return { quote, bars, dividends, splits };
}

export async function fetchStockChart(
  rawSymbol: string,
  range: ChartRange = "6mo",
  interval: ChartInterval = "1d",
  caller: DataApiCaller = callDataApi
): Promise<ChartPayload & { dividends: ParsedYahooChart["dividends"]; splits: ParsedYahooChart["splits"] }> {
  const ticker = resolveTicker(rawSymbol);
  const ttl = ["1d", "5d"].includes(range) ? 60_000 : 5 * 60_000;
  const cacheKey = `yf:chart:${ticker.yahooSymbol}:${range}:${interval}`;

  const { data, cached } = await callYahooRateLimited(
    "YahooFinance/get_stock_chart",
    {
      query: {
        symbol: ticker.yahooSymbol,
        range,
        interval,
        includeAdjustedClose: "true",
        events: "div,split",
      },
    },
    cacheKey,
    ttl,
    caller
  );

  const parsed = parseYahooChartResponse(data, rawSymbol, interval, cached);
  const overlayBars = buildChartOverlaySeries(parsed.bars);
  const technicals = computeQuantTechnicals(parsed.bars, {
    livePrice: parsed.quote.price,
    previousClose: parsed.quote.previousClose,
    fiftyTwoWeekHigh: parsed.quote.fiftyTwoWeekHigh,
    fiftyTwoWeekLow: parsed.quote.fiftyTwoWeekLow,
  });

  return {
    ticker: { ...ticker, displayName: parsed.quote.displayName, currency: parsed.quote.currency },
    range,
    interval,
    quote: parsed.quote,
    bars: overlayBars,
    technicals,
    dividends: parsed.dividends,
    splits: parsed.splits,
    source: "Yahoo Finance + Quant Engine",
    fetchedAt: Date.now(),
  };
}

export async function fetchQuoteSnapshot(
  rawSymbol: string,
  caller: DataApiCaller = callDataApi
): Promise<QuoteSnapshot | null> {
  try {
    const res = await fetchStockChart(rawSymbol, "5d", "1d", caller);
    return res.quote;
  } catch {
    return null;
  }
}

export async function fetchMarketOverview(
  caller: DataApiCaller = callDataApi
): Promise<MarketOverviewPayload> {
  const cacheKey = "overview:v1";
  const hit = getCached<MarketOverviewPayload>(cacheKey);
  if (hit) return hit;

  const benchTargets = INDIAN_BENCHMARKS.slice(0, 4);
  const watchTargets = [...NSE_BLUECHIPS.slice(0, 8), ...US_LEADERS.slice(0, 2)];

  const benchmarks: QuoteSnapshot[] = [];
  for (const item of benchTargets) {
    const q = await fetchQuoteSnapshot(item.yahooSymbol, caller);
    if (q) benchmarks.push({ ...q, displayName: item.displayName });
  }

  const watchlist: QuoteSnapshot[] = [];
  for (const item of watchTargets) {
    const q = await fetchQuoteSnapshot(item.yahooSymbol, caller);
    if (q) watchlist.push({ ...q, displayName: item.displayName });
  }

  const payload: MarketOverviewPayload = {
    fetchedAt: Date.now(),
    benchmarks,
    watchlist,
    providerStatus: {
      yahooFinance: benchmarks.length > 0 || watchlist.length > 0 ? "live" : "degraded",
      massive: Date.now() < massiveUnavailableUntil ? "fallback" : "live",
      quartr: Date.now() < quartrUnavailableUntil ? "fallback" : "live",
      secEdgar: "live",
    },
  };

  return setCached(cacheKey, payload, 90_000);
}

export async function fetchStockComparison(
  rawSymbols: string[],
  range: ChartRange = "6mo",
  interval: ChartInterval = "1d",
  caller: DataApiCaller = callDataApi
): Promise<ComparePayload> {
  const cleanSymbols = rawSymbols.slice(0, 4);
  const series: CompareSeries[] = [];

  for (const sym of cleanSymbols) {
    try {
      const chart = await fetchStockChart(sym, range, interval, caller);
      if (chart.bars.length === 0) continue;
      const baseClose = chart.bars[0].close || 1;
      const points = chart.bars.map(b => ({
        date: b.date,
        at: b.at,
        close: b.close,
        indexedPct: Math.round(((b.close - baseClose) / baseClose) * 10000) / 100,
      }));
      const lastPt = points[points.length - 1];
      series.push({
        symbol: chart.ticker.yahooSymbol,
        displayName: chart.quote.displayName,
        currency: chart.quote.currency,
        lastPrice: chart.quote.price,
        totalReturnPct: lastPt ? lastPt.indexedPct : 0,
        points,
      });
    } catch {
      // Skip failing symbol while keeping remaining series intact
    }
  }

  return {
    range,
    interval,
    fetchedAt: Date.now(),
    source: "Yahoo Finance",
    series,
  };
}

export async function fetchCompanyProfile(
  rawSymbol: string,
  caller: DataApiCaller = callDataApi
): Promise<CompanyProfileData | null> {
  const ticker = resolveTicker(rawSymbol);
  if (!ticker.isEquity) return null;

  try {
    const { data } = await callYahooRateLimited(
      "YahooFinance/get_stock_profile",
      { query: { symbol: ticker.yahooSymbol } },
      `yf:profile:${ticker.yahooSymbol}`,
      15 * 60_000,
      caller
    );

    const summary = rec(
      rec(arr(rec(rec(data).quoteSummary).result)[0]).summaryProfile
    );
    if (Object.keys(summary).length === 0) return null;

    const officers = arr(summary.companyOfficers)
      .slice(0, 8)
      .map(o => {
        const obj = rec(o);
        return {
          name: str(obj.name) ?? "Unknown",
          title: str(obj.title) ?? "",
          age: num(obj.age),
          totalPay: num(obj.totalPay),
        };
      });

    return {
      longBusinessSummary: str(summary.longBusinessSummary),
      sector: str(summary.sector),
      industry: str(summary.industry),
      website: str(summary.website),
      city: str(summary.city),
      state: str(summary.state),
      country: str(summary.country),
      fullTimeEmployees: num(summary.fullTimeEmployees),
      officers,
      source: "Yahoo Finance",
    };
  } catch {
    return null;
  }
}

export async function fetchStockInsights(
  rawSymbol: string,
  caller: DataApiCaller = callDataApi
): Promise<InsightsData | null> {
  const ticker = resolveTicker(rawSymbol);
  if (!ticker.isEquity) return null;

  try {
    // Confirmed rule: pass ONLY symbol (never region/lang)
    const { data } = await callYahooRateLimited(
      "YahooFinance/get_stock_insights",
      { query: { symbol: ticker.yahooSymbol } },
      `yf:insights:${ticker.yahooSymbol}`,
      5 * 60_000,
      caller
    );

    const finResult = rec(rec(rec(data).finance).result);
    if (Object.keys(finResult).length === 0) return null;

    const instr = rec(finResult.instrumentInfo);
    const te = rec(instr.technicalEvents);
    const st = rec(te.shortTermOutlook);
    const it = rec(te.intermediateTermOutlook);
    const lt = rec(te.longTermOutlook);
    const kt = rec(instr.keyTechnicals);
    const val = rec(instr.valuation);
    const recObj = rec(finResult.recommendation);
    const snap = rec(finResult.companySnapshot);
    const snapCo = rec(snap.company);

    const sigDevs = arr(finResult.sigDevs)
      .slice(0, 8)
      .map(d => {
        const o = rec(d);
        return {
          headline: str(o.headline) ?? "",
          date: str(o.date) ?? "",
        };
      })
      .filter(d => d.headline.length > 0);

    const reports = arr(finResult.reports)
      .slice(0, 6)
      .map(r => {
        const o = rec(r);
        return {
          title: str(o.reportTitle) ?? str(o.title) ?? "Research Report",
          provider: str(o.provider) ?? "Analyst",
          reportDate: str(o.reportDate) ?? "",
          investmentRating: str(o.investmentRating),
          targetPrice: num(o.targetPrice),
          summary: str(o.summary),
        };
      });

    return {
      technicalEvents: {
        shortTerm: str(st.direction),
        shortTermScore: num(st.score),
        shortTermDescription: str(st.scoreDescription) ?? str(st.stateDescription),
        intermediateTerm: str(it.direction),
        intermediateTermScore: num(it.score),
        longTerm: str(lt.direction),
        longTermScore: num(lt.score),
      },
      keyTechnicals: {
        support: num(kt.support),
        resistance: num(kt.resistance),
        stopLoss: num(kt.stopLoss),
      },
      valuation: {
        description: str(val.description),
        discount: str(val.discount),
        relativeValue: str(val.relativeValue),
      },
      recommendation: {
        targetPrice: num(recObj.targetPrice),
        rating: str(recObj.rating),
        provider: str(recObj.provider),
      },
      companySnapshot: {
        sectorInfo: str(snap.sectorInfo),
        innovativeness: num(snapCo.innovativeness),
        hiring: num(snapCo.hiring),
        sustainability: num(snapCo.sustainability),
        insiderSentiments: num(snapCo.insiderSentiments),
        earningsReports: num(snapCo.earningsReports),
        dividends: num(snapCo.dividends),
      },
      sigDevs,
      reports,
      source: "Yahoo Finance",
    };
  } catch {
    return null;
  }
}

export async function fetchStockHolders(
  rawSymbol: string,
  caller: DataApiCaller = callDataApi
): Promise<HoldersData | null> {
  const ticker = resolveTicker(rawSymbol);
  if (!ticker.isEquity) return null;

  try {
    const { data } = await callYahooRateLimited(
      "YahooFinance/get_stock_holders",
      { query: { symbol: ticker.yahooSymbol } },
      `yf:holders:${ticker.yahooSymbol}`,
      15 * 60_000,
      caller
    );

    const res = rec(arr(rec(rec(data).quoteSummary).result)[0]);
    if (Object.keys(res).length === 0) return null;

    const major = rec(res.majorHoldersBreakdown);
    const insiderPct = num(major.insidersPercentHeld);
    const instPct = num(major.institutionsPercentHeld);
    const instFloatPct = num(major.institutionsFloatPercentHeld);
    const instCount = num(major.institutionsCount);

    const insiderHolders = arr(rec(res.insiderHolders).holders)
      .slice(0, 10)
      .map(h => {
        const o = rec(h);
        return {
          name: str(o.name) ?? "Insider",
          relation: str(o.relation) ?? "",
          positionDirect: num(o.positionDirect),
          latestTransDate: str(o.latestTransDate),
          transactionDescription: str(o.transactionDescription),
        };
      });

    const insiderTransactions = arr(rec(res.insiderTransactions).transactions)
      .slice(0, 10)
      .map(t => {
        const o = rec(t);
        return {
          filerName: str(o.filerName) ?? "Insider",
          filerRelation: str(o.filerRelation) ?? "",
          transactionText: str(o.transactionText) ?? "Transaction",
          shares: num(o.shares),
          value: num(o.value),
          startDate: str(o.startDate),
        };
      });

    return {
      insiderPercentHeld: insiderPct !== null ? Math.round(insiderPct * 10000) / 100 : null,
      institutionsPercentHeld: instPct !== null ? Math.round(instPct * 10000) / 100 : null,
      institutionsFloatPercentHeld: instFloatPct !== null ? Math.round(instFloatPct * 10000) / 100 : null,
      institutionsCount: instCount,
      insiderHolders,
      insiderTransactions,
      source: "Yahoo Finance",
    };
  } catch {
    return null;
  }
}

export async function fetchStockDeepDive(
  rawSymbol: string,
  caller: DataApiCaller = callDataApi
): Promise<DeepDivePayload> {
  const chart = await fetchStockChart(rawSymbol, "1y", "1d", caller);
  const sources = ["Yahoo Finance", "Deterministic Quant Engine"];

  const profile = await fetchCompanyProfile(rawSymbol, caller);
  const insights = await fetchStockInsights(rawSymbol, caller);
  const holders = await fetchStockHolders(rawSymbol, caller);

  return {
    ticker: {
      ...chart.ticker,
      sector: profile?.sector ?? chart.ticker.sector,
    },
    quote: chart.quote,
    technicals: chart.technicals,
    bars: chart.bars,
    profile,
    insights,
    holders,
    fetchedAt: Date.now(),
    sources,
  };
}

// ============================================================================
// SEC EDGAR PUBLIC XBRL FALLBACK (US EQUITIES)
// ============================================================================

let secTickerMapCache: Map<string, { cik: string; title: string }> | null = null;

async function resolveSecCik(
  usTicker: string
): Promise<{ cik: string; title: string } | null> {
  if (!secTickerMapCache) {
    try {
      const resp = await fetch("https://www.sec.gov/files/company_tickers.json", {
        headers: { "User-Agent": SEC_USER_AGENT, accept: "application/json" },
      });
      if (!resp.ok) return null;
      const json = rec(await resp.json());
      const map = new Map<string, { cik: string; title: string }>();
      for (const entry of Object.values(json)) {
        const o = rec(entry);
        const sym = str(o.ticker)?.toUpperCase();
        const cikNum = num(o.cik_str);
        const title = str(o.title) ?? sym ?? "";
        if (sym && cikNum !== null) {
          map.set(sym, { cik: String(Math.trunc(cikNum)).padStart(10, "0"), title });
        }
      }
      secTickerMapCache = map;
    } catch {
      return null;
    }
  }
  return secTickerMapCache.get(usTicker.toUpperCase()) ?? null;
}

type XbrlUnitEntry = {
  end?: string;
  val?: number;
  form?: string;
  fy?: number;
  fp?: string;
  filed?: string;
};

function extractXbrlSeries(
  usGaap: Record<string, unknown>,
  tags: string[],
  unitKey: "USD" | "USD/shares" | "shares",
  periodType: "annual" | "quarterly"
): Map<string, { val: number; fy?: number; fp?: string }> {
  const allowedForms = periodType === "annual" ? new Set(["10-K", "20-F"]) : new Set(["10-Q"]);
  const out = new Map<string, { val: number; fy?: number; fp?: string }>();

  for (const tag of tags) {
    const fact = rec(usGaap[tag]);
    const units = rec(fact.units);
    const entries = arr(units[unitKey]) as XbrlUnitEntry[];
    if (entries.length === 0) continue;

    // Sort newest filed first so restatements win
    const filtered = entries
      .filter(
        e =>
          typeof e.end === "string" &&
          typeof e.val === "number" &&
          typeof e.form === "string" &&
          allowedForms.has(e.form)
      )
      .sort((a, b) => (b.filed ?? "").localeCompare(a.filed ?? ""));

    for (const e of filtered) {
      const end = e.end as string;
      if (!out.has(end)) {
        out.set(end, { val: e.val as number, fy: e.fy, fp: e.fp });
      }
    }
    if (out.size >= 4) break;
  }
  return out;
}

async function fetchSecEdgarFinancials(
  usTicker: string,
  periodType: "annual" | "quarterly",
  spotPrice: number
): Promise<{
  statements: FinancialStatementRow[];
  ratios: FinancialRatiosSummary;
} | null> {
  const cacheKey = `sec:xbrl:${usTicker}:${periodType}`;
  const hit = getCached<{ statements: FinancialStatementRow[]; ratios: FinancialRatiosSummary }>(cacheKey);
  if (hit) return hit;

  const info = await resolveSecCik(usTicker);
  if (!info) return null;

  try {
    const resp = await fetch(
      `https://data.sec.gov/api/xbrl/companyfacts/CIK${info.cik}.json`,
      { headers: { "User-Agent": SEC_USER_AGENT, accept: "application/json" } }
    );
    if (!resp.ok) return null;
    const data = rec(await resp.json());
    const usGaap = rec(rec(data.facts)["us-gaap"]);
    if (Object.keys(usGaap).length === 0) return null;

    const revMap = extractXbrlSeries(
      usGaap,
      [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "Revenues",
        "SalesRevenueNet",
        "RevenueFromContractWithCustomerIncludingAssessedTax",
      ],
      "USD",
      periodType
    );
    const corMap = extractXbrlSeries(
      usGaap,
      ["CostOfGoodsAndServicesSold", "CostOfRevenue", "CostOfGoodsSold"],
      "USD",
      periodType
    );
    const gpMap = extractXbrlSeries(usGaap, ["GrossProfit"], "USD", periodType);
    const opIncMap = extractXbrlSeries(
      usGaap,
      ["OperatingIncomeLoss"],
      "USD",
      periodType
    );
    const niMap = extractXbrlSeries(
      usGaap,
      ["NetIncomeLoss", "ProfitLoss"],
      "USD",
      periodType
    );
    const epsMap = extractXbrlSeries(
      usGaap,
      ["EarningsPerShareDiluted", "EarningsPerShareBasic"],
      "USD/shares",
      periodType
    );
    const assetsMap = extractXbrlSeries(usGaap, ["Assets"], "USD", periodType);
    const liabMap = extractXbrlSeries(usGaap, ["Liabilities"], "USD", periodType);
    const eqMap = extractXbrlSeries(
      usGaap,
      ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
      "USD",
      periodType
    );
    const cashMap = extractXbrlSeries(
      usGaap,
      ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
      "USD",
      periodType
    );
    const debtMap = extractXbrlSeries(
      usGaap,
      ["LongTermDebtNoncurrent", "LongTermDebt"],
      "USD",
      periodType
    );
    const ocfMap = extractXbrlSeries(
      usGaap,
      ["NetCashProvidedByUsedInOperatingActivities"],
      "USD",
      periodType
    );
    const capexMap = extractXbrlSeries(
      usGaap,
      ["PaymentsToAcquirePropertyPlantAndEquipment"],
      "USD",
      periodType
    );
    const sharesMap = extractXbrlSeries(
      usGaap,
      ["WeightedAverageNumberOfDilutedSharesOutstanding", "CommonStockSharesOutstanding"],
      "shares",
      periodType
    );

    const allDates = Array.from(
      new Set([...revMap.keys(), ...niMap.keys(), ...assetsMap.keys()])
    )
      .sort((a, b) => b.localeCompare(a))
      .slice(0, 6);

    const statements: FinancialStatementRow[] = allDates.map(endDate => {
      const revenue = revMap.get(endDate)?.val ?? null;
      const costOfRevenue = corMap.get(endDate)?.val ?? null;
      const grossProfit =
        gpMap.get(endDate)?.val ??
        (revenue !== null && costOfRevenue !== null ? revenue - costOfRevenue : null);
      const operatingIncome = opIncMap.get(endDate)?.val ?? null;
      const netIncome = niMap.get(endDate)?.val ?? null;
      const epsDiluted = epsMap.get(endDate)?.val ?? null;
      const totalAssets = assetsMap.get(endDate)?.val ?? null;
      const totalLiabilities = liabMap.get(endDate)?.val ?? null;
      const stockholdersEquity = eqMap.get(endDate)?.val ?? null;
      const cashAndEquivalents = cashMap.get(endDate)?.val ?? null;
      const longTermDebt = debtMap.get(endDate)?.val ?? null;
      const operatingCashFlow = ocfMap.get(endDate)?.val ?? null;
      const capexRaw = capexMap.get(endDate)?.val ?? null;
      const capitalExpenditure = capexRaw !== null ? -Math.abs(capexRaw) : null;
      const freeCashFlow =
        operatingCashFlow !== null && capitalExpenditure !== null
          ? operatingCashFlow + capitalExpenditure
          : null;

      const metaEntry = revMap.get(endDate) ?? niMap.get(endDate) ?? assetsMap.get(endDate);
      const fiscalPeriod =
        metaEntry?.fy && metaEntry?.fp
          ? `${metaEntry.fp} FY${metaEntry.fy}`
          : endDate.slice(0, 4);

      return {
        fiscalPeriod,
        endDate,
        currency: "USD",
        revenue,
        costOfRevenue,
        grossProfit,
        operatingIncome,
        netIncome,
        epsDiluted,
        totalAssets,
        totalLiabilities,
        stockholdersEquity,
        cashAndEquivalents,
        longTermDebt,
        operatingCashFlow,
        capitalExpenditure,
        freeCashFlow,
      };
    });

    const latest = statements[0];
    const latestShares = allDates.length > 0 ? sharesMap.get(allDates[0])?.val ?? null : null;
    const marketCapEstimate =
      latestShares && spotPrice > 0 ? latestShares * spotPrice : null;

    const pct = (a: number | null, b: number | null) =>
      a !== null && b !== null && b !== 0 ? Math.round((a / b) * 10000) / 100 : null;
    const ratio = (a: number | null, b: number | null) =>
      a !== null && b !== null && b !== 0 ? Math.round((a / b) * 100) / 100 : null;

    const ratios: FinancialRatiosSummary = {
      priceToEarnings:
        latest?.epsDiluted && latest.epsDiluted > 0 && spotPrice > 0
          ? ratio(spotPrice, latest.epsDiluted)
          : null,
      priceToBook: ratio(marketCapEstimate, latest?.stockholdersEquity ?? null),
      priceToSales: ratio(marketCapEstimate, latest?.revenue ?? null),
      grossMarginPct: pct(latest?.grossProfit ?? null, latest?.revenue ?? null),
      operatingMarginPct: pct(latest?.operatingIncome ?? null, latest?.revenue ?? null),
      netMarginPct: pct(latest?.netIncome ?? null, latest?.revenue ?? null),
      roePct: pct(latest?.netIncome ?? null, latest?.stockholdersEquity ?? null),
      roaPct: pct(latest?.netIncome ?? null, latest?.totalAssets ?? null),
      debtToEquity: ratio(latest?.longTermDebt ?? null, latest?.stockholdersEquity ?? null),
      freeCashFlowMarginPct: pct(latest?.freeCashFlow ?? null, latest?.revenue ?? null),
      dividendYieldPct: null,
      marketCapEstimate,
      sharesOutstanding: latestShares,
    };

    const result = { statements, ratios };
    return setCached(cacheKey, result, 30 * 60_000);
  } catch {
    return null;
  }
}

async function fetchSecEdgarFilings(usTicker: string): Promise<FilingRecord[]> {
  const cacheKey = `sec:filings:${usTicker}`;
  const hit = getCached<FilingRecord[]>(cacheKey);
  if (hit) return hit;

  const info = await resolveSecCik(usTicker);
  if (!info) return [];

  try {
    const resp = await fetch(
      `https://data.sec.gov/submissions/CIK${info.cik}.json`,
      { headers: { "User-Agent": SEC_USER_AGENT, accept: "application/json" } }
    );
    if (!resp.ok) return [];
    const json = rec(await resp.json());
    const recent = rec(rec(json.filings).recent);
    const forms = arr(recent.form);
    const dates = arr(recent.filingDate);
    const accessions = arr(recent.accessionNumber);
    const primaryDocs = arr(recent.primaryDocument);
    const descriptions = arr(recent.primaryDocDescription);

    const out: FilingRecord[] = [];
    const cikInt = String(Number(info.cik));
    for (let i = 0; i < forms.length && out.length < 15; i++) {
      const form = str(forms[i]);
      if (!form || !["10-K", "10-Q", "8-K", "20-F", "6-K", "DEF 14A"].includes(form)) continue;
      const acc = str(accessions[i]);
      const doc = str(primaryDocs[i]);
      const edgarUrl =
        acc && doc
          ? `https://www.sec.gov/Archives/edgar/data/${cikInt}/${acc.replace(/-/g, "")}/${doc}`
          : null;
      out.push({
        type: form,
        title: str(descriptions[i]) ?? `${form} Filing (${info.title})`,
        date: str(dates[i]) ?? "",
        edgarUrl,
        source: "SEC EDGAR",
      });
    }
    return setCached(cacheKey, out, 30 * 60_000);
  } catch {
    return [];
  }
}

export async function fetchFinancialStatements(
  rawSymbol: string,
  periodType: "annual" | "quarterly" = "annual",
  caller: DataApiCaller = callDataApi
): Promise<FinancialStatementsPayload> {
  const ticker = resolveTicker(rawSymbol);
  const chart = await fetchStockChart(rawSymbol, "2y", "1d", caller);

  // Compute trailing 12M dividend yield from live Yahoo chart events
  const oneYearAgo = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const ttmDiv = chart.dividends
    .filter(d => d.exDate >= oneYearAgo)
    .reduce((sum, d) => sum + d.amount, 0);
  const divYieldPct =
    chart.quote.price > 0 && ttmDiv > 0
      ? Math.round((ttmDiv / chart.quote.price) * 10000) / 100
      : null;

  // 1. Try Massive first (confirmed endpoints with string query values)
  const massiveSym = ticker.baseTicker;
  const [incRaw, balRaw, cfRaw, ratioRaw] = await Promise.all([
    callMassiveSafe(
      "Massive/get_income_statements",
      { query: { tickers: massiveSym, timeframe: periodType, limit: "6" } },
      `massive:inc:${massiveSym}:${periodType}`,
      30 * 60_000,
      caller
    ),
    callMassiveSafe(
      "Massive/get_balance_sheets",
      { query: { tickers: massiveSym, timeframe: periodType, limit: "6" } },
      `massive:bal:${massiveSym}:${periodType}`,
      30 * 60_000,
      caller
    ),
    callMassiveSafe(
      "Massive/get_cash_flow_statements",
      { query: { tickers: massiveSym, timeframe: periodType, limit: "6" } },
      `massive:cf:${massiveSym}:${periodType}`,
      30 * 60_000,
      caller
    ),
    callMassiveSafe(
      "Massive/get_financial_ratios",
      { query: { ticker: massiveSym, limit: "1" } },
      `massive:ratios:${massiveSym}`,
      30 * 60_000,
      caller
    ),
  ]);

  const incRows = arr(rec(incRaw).results);
  const balRows = arr(rec(balRaw).results);
  const cfRows = arr(rec(cfRaw).results);

  if (incRows.length > 0 || balRows.length > 0) {
    const byDate = new Map<string, FinancialStatementRow>();
    const ensure = (endDate: string, fp: string, currency: string) => {
      let row = byDate.get(endDate);
      if (!row) {
        row = {
          fiscalPeriod: fp,
          endDate,
          currency,
          revenue: null,
          costOfRevenue: null,
          grossProfit: null,
          operatingIncome: null,
          netIncome: null,
          epsDiluted: null,
          totalAssets: null,
          totalLiabilities: null,
          stockholdersEquity: null,
          cashAndEquivalents: null,
          longTermDebt: null,
          operatingCashFlow: null,
          capitalExpenditure: null,
          freeCashFlow: null,
        };
        byDate.set(endDate, row);
      }
      return row;
    };

    for (const r of incRows) {
      const o = rec(r);
      const end = str(o.period_end) ?? str(o.end_date) ?? "";
      if (!end) continue;
      const fp = `${str(o.fiscal_quarter) ? `Q${o.fiscal_quarter} ` : ""}FY${str(o.fiscal_year) ?? end.slice(0, 4)}`;
      const row = ensure(end, fp, str(o.currency) ?? ticker.currency);
      row.revenue = num(o.revenue) ?? num(o.revenues);
      row.costOfRevenue = num(o.cost_of_revenue);
      row.grossProfit = num(o.gross_profit);
      row.operatingIncome = num(o.operating_income);
      row.netIncome = num(o.consolidated_net_income_loss) ?? num(o.net_income_loss);
      row.epsDiluted = num(o.diluted_earnings_per_share);
    }

    for (const r of balRows) {
      const o = rec(r);
      const end = str(o.period_end) ?? str(o.end_date) ?? "";
      if (!end) continue;
      const row = ensure(end, end.slice(0, 4), str(o.currency) ?? ticker.currency);
      row.totalAssets = num(o.total_assets);
      row.totalLiabilities = num(o.total_liabilities);
      row.stockholdersEquity = num(o.total_equity) ?? num(o.stockholders_equity);
      row.cashAndEquivalents = num(o.cash_and_equivalents);
      row.longTermDebt = num(o.long_term_debt_and_capital_lease_obligations) ?? num(o.long_term_debt);
    }

    for (const r of cfRows) {
      const o = rec(r);
      const end = str(o.period_end) ?? str(o.end_date) ?? "";
      if (!end) continue;
      const row = ensure(end, end.slice(0, 4), str(o.currency) ?? ticker.currency);
      row.operatingCashFlow = num(o.net_cash_from_operating_activities);
      row.capitalExpenditure = num(o.purchase_of_property_plant_and_equipment);
      row.freeCashFlow =
        num(o.free_cash_flow) ??
        (row.operatingCashFlow !== null && row.capitalExpenditure !== null
          ? row.operatingCashFlow - Math.abs(row.capitalExpenditure)
          : null);
    }

    const statements = Array.from(byDate.values()).sort((a, b) =>
      b.endDate.localeCompare(a.endDate)
    );
    const ratioObj = rec(arr(rec(ratioRaw).results)[0]);

    return {
      symbol: ticker.yahooSymbol,
      periodType,
      source: "Massive Fundamentals API",
      fallbackNotice: null,
      fetchedAt: Date.now(),
      statements,
      ratios: {
        priceToEarnings: num(ratioObj.price_to_earnings),
        priceToBook: num(ratioObj.price_to_book),
        priceToSales: num(ratioObj.price_to_sales),
        grossMarginPct: num(ratioObj.gross_margin),
        operatingMarginPct: num(ratioObj.operating_margin),
        netMarginPct: num(ratioObj.net_margin),
        roePct: num(ratioObj.return_on_equity),
        roaPct: num(ratioObj.return_on_assets),
        debtToEquity: num(ratioObj.debt_to_equity),
        freeCashFlowMarginPct: num(ratioObj.free_cash_flow_margin),
        dividendYieldPct: num(ratioObj.dividend_yield) ?? divYieldPct,
        marketCapEstimate: num(ratioObj.market_cap),
        sharesOutstanding: null,
      },
      corporateActions: {
        dividends: chart.dividends.slice(0, 12),
        splits: chart.splits.slice(0, 8),
      },
    };
  }

  // 2. Live SEC EDGAR XBRL fallback for US equities
  if (ticker.market === "US") {
    const edgar = await fetchSecEdgarFinancials(
      ticker.baseTicker,
      periodType,
      chart.quote.price
    );
    if (edgar && edgar.statements.length > 0) {
      return {
        symbol: ticker.yahooSymbol,
        periodType,
        source: "SEC EDGAR XBRL (Live Fallback)",
        fallbackNotice:
          "Massive API is inactive in this environment; displaying audited SEC EDGAR XBRL financial statements and deterministic ratios.",
        fetchedAt: Date.now(),
        statements: edgar.statements,
        ratios: {
          ...edgar.ratios,
          dividendYieldPct: edgar.ratios.dividendYieldPct ?? divYieldPct,
        },
        corporateActions: {
          dividends: chart.dividends.slice(0, 12),
          splits: chart.splits.slice(0, 8),
        },
      };
    }
  }

  // 3. Non-US equities (e.g. Indian NSE/BSE): return verified Yahoo corporate actions + dividend yield
  return {
    symbol: ticker.yahooSymbol,
    periodType,
    source: "Yahoo Finance Corporate Actions",
    fallbackNotice:
      ticker.market === "IN_NSE" || ticker.market === "IN_BSE"
        ? "Line-item IND-AS financial statements require Massive/BSE filings API access; showing live Yahoo Finance dividend yield, split history, valuation insights, and quantitative telemetry. Try US equities (e.g., AAPL, MSFT, NVDA) for full live SEC EDGAR XBRL statements."
        : "Structured statement provider unavailable for this listing; displaying verified Yahoo Finance corporate actions.",
    fetchedAt: Date.now(),
    statements: [],
    ratios: {
      priceToEarnings: null,
      priceToBook: null,
      priceToSales: null,
      grossMarginPct: null,
      operatingMarginPct: null,
      netMarginPct: null,
      roePct: null,
      roaPct: null,
      debtToEquity: null,
      freeCashFlowMarginPct: null,
      dividendYieldPct: divYieldPct,
      marketCapEstimate: null,
      sharesOutstanding: null,
    },
    corporateActions: {
      dividends: chart.dividends.slice(0, 12),
      splits: chart.splits.slice(0, 8),
    },
  };
}

export async function fetchEarningsAndFilings(
  rawSymbol: string,
  caller: DataApiCaller = callDataApi
): Promise<EarningsAndFilingsPayload> {
  const ticker = resolveTicker(rawSymbol);
  const quartrEntry = lookupQuartrCompany(ticker.yahooSymbol, ticker.displayName);
  let quartrCompanyId: number | null = quartrEntry?.id ?? null;
  let companyName = quartrEntry?.name ?? ticker.displayName;

  const events: EarningsEventRecord[] = [];
  let source = "Yahoo Finance + SEC EDGAR";
  let fallbackNotice: string | null = null;

  // 1. Quartr Events-First Workflow
  if (!quartrCompanyId) {
    const compRes = await callQuartrSafe(
      "Quartr/list_companies",
      { query: { tickers: ticker.baseTicker, limit: "5" } },
      `quartr:co:${ticker.baseTicker}`,
      60 * 60_000,
      caller
    );
    const first = rec(arr(rec(compRes).data)[0]);
    const cid = num(first.id);
    if (cid !== null) {
      quartrCompanyId = cid;
      companyName = str(first.displayName) ?? companyName;
    }
  }

  if (quartrCompanyId !== null) {
    const eventsRaw = await callQuartrSafe(
      "Quartr/list_events",
      {
        query: {
          companyIds: String(quartrCompanyId),
          sortBy: "date",
          direction: "desc",
          limit: "6",
        },
      },
      `quartr:events:${quartrCompanyId}`,
      30 * 60_000,
      caller
    );
    const eventList = arr(rec(eventsRaw).data);
    if (eventList.length > 0) {
      source = "Quartr + SEC Filings";
      const eventIds = eventList
        .map(e => num(rec(e).id))
        .filter((id): id is number => id !== null);

      const [trRaw, slRaw, repRaw] =
        eventIds.length > 0
          ? await Promise.all([
              callQuartrSafe(
                "Quartr/list_transcripts",
                { query: { eventIds: eventIds.join(","), expand: "event", limit: "10" } },
                `quartr:tr:${eventIds.join(",")}`,
                30 * 60_000,
                caller
              ),
              callQuartrSafe(
                "Quartr/list_slides",
                { query: { eventIds: eventIds.join(","), expand: "event", limit: "10" } },
                `quartr:sl:${eventIds.join(",")}`,
                30 * 60_000,
                caller
              ),
              callQuartrSafe(
                "Quartr/list_reports",
                { query: { eventIds: eventIds.join(","), expand: "event", limit: "10" } },
                `quartr:rep:${eventIds.join(",")}`,
                30 * 60_000,
                caller
              ),
            ])
          : [null, null, null];

      const transcriptsByEvent = new Map<number, Record<string, unknown>>();
      for (const t of arr(rec(trRaw).data)) {
        const obj = rec(t);
        const eid = num(obj.eventId) ?? num(rec(obj.event).id);
        if (eid !== null && !transcriptsByEvent.has(eid)) transcriptsByEvent.set(eid, obj);
      }
      const slidesByEvent = new Map<number, Record<string, unknown>>();
      for (const s of arr(rec(slRaw).data)) {
        const obj = rec(s);
        const eid = num(obj.eventId) ?? num(rec(obj.event).id);
        if (eid !== null && !slidesByEvent.has(eid)) slidesByEvent.set(eid, obj);
      }
      const reportsByEvent = new Map<number, Record<string, unknown>>();
      for (const r of arr(rec(repRaw).data)) {
        const obj = rec(r);
        const eid = num(obj.eventId) ?? num(rec(obj.event).id);
        if (eid !== null && !reportsByEvent.has(eid)) reportsByEvent.set(eid, obj);
      }

      for (const ev of eventList) {
        const eo = rec(ev);
        const eid = num(eo.id);
        if (eid === null) continue;
        const tr = transcriptsByEvent.get(eid);
        const sl = slidesByEvent.get(eid);
        const rep = reportsByEvent.get(eid);

        let chapters: Array<{ title: string; summary: string | null }> = [];
        const trDocId = tr ? num(tr.id) : null;
        if (trDocId !== null && events.length === 0) {
          const chRaw = await callQuartrSafe(
            "Quartr/list_transcript_chapters",
            { pathParams: { id: trDocId } },
            `quartr:chapters:${trDocId}`,
            60 * 60_000,
            caller
          );
          chapters = arr(rec(chRaw).data)
            .slice(0, 8)
            .map(c => {
              const co = rec(c);
              return {
                title: str(co.title) ?? "Chapter",
                summary: str(co.summary),
              };
            });
        }

        events.push({
          eventId: String(eid),
          title: str(eo.title) ?? "Earnings Event",
          date: str(eo.date) ?? "",
          fiscalPeriod: str(eo.fiscalPeriod),
          fiscalYear: num(eo.fiscalYear),
          hasTranscript: Boolean(tr),
          hasSlides: Boolean(sl),
          hasReport: Boolean(rep),
          transcriptExcerpt: tr ? str(tr.summary) ?? str(tr.text)?.slice(0, 500) ?? null : null,
          chapters,
          slidesUrl: sl ? str(sl.url) ?? str(sl.fileUrl) : null,
          reportUrl: rep ? str(rep.url) ?? str(rep.fileUrl) : null,
          source: "Quartr",
        });
      }
    } else {
      fallbackNotice =
        "Quartr API is inactive in this sandbox tier; displaying verified Yahoo Finance developments, analyst reports, and SEC EDGAR filings.";
    }
  } else {
    fallbackNotice =
      "Quartr company coverage not active for this symbol; displaying Yahoo Finance developments and regulatory filings.";
  }

  // 2. Yahoo Finance SEC filings + Insights developments
  const filings: FilingRecord[] = [];
  if (ticker.isEquity) {
    try {
      const { data } = await callYahooRateLimited(
        "YahooFinance/get_stock_sec_filing",
        { query: { symbol: ticker.yahooSymbol } },
        `yf:sec:${ticker.yahooSymbol}`,
        15 * 60_000,
        caller
      );
      const list = arr(
        rec(rec(arr(rec(rec(data).quoteSummary).result)[0]).secFilings).filings
      );
      for (const f of list.slice(0, 15)) {
        const fo = rec(f);
        filings.push({
          type: str(fo.type) ?? "Filing",
          title: str(fo.title) ?? "Regulatory Filing",
          date: str(fo.date) ?? "",
          edgarUrl: str(fo.edgarUrl),
          source: "Yahoo Finance",
        });
      }
    } catch {
      // Fallback below
    }
  }

  // Supplement US filings via live SEC EDGAR if Yahoo returned none
  if (filings.length === 0 && ticker.market === "US") {
    const edgarFilings = await fetchSecEdgarFilings(ticker.baseTicker);
    filings.push(...edgarFilings);
  }

  const insights = await fetchStockInsights(rawSymbol, caller);
  const developments = (insights?.sigDevs ?? []).map(d => ({
    headline: d.headline,
    date: d.date,
    source: "Yahoo Finance Insights",
  }));

  return {
    symbol: ticker.yahooSymbol,
    companyName,
    quartrCompanyId,
    source,
    fallbackNotice,
    fetchedAt: Date.now(),
    events,
    filings,
    developments,
  };
}

export async function fetchScreener(
  universe: "all" | "IN_NSE" | "US" = "all",
  caller: DataApiCaller = callDataApi
): Promise<ScreenerPayload> {
  const cacheKey = `screener:v1:${universe}`;
  const hit = getCached<ScreenerPayload>(cacheKey);
  if (hit) return hit;

  const targets: CuratedInstrument[] =
    universe === "IN_NSE"
      ? NSE_BLUECHIPS
      : universe === "US"
        ? US_LEADERS
        : [...NSE_BLUECHIPS, ...US_LEADERS];

  const rows: ScreenerRow[] = [];
  for (const item of targets) {
    try {
      const chart = await fetchStockChart(item.yahooSymbol, "1y", "1d", caller);
      const t = chart.technicals;
      rows.push({
        symbol: item.yahooSymbol,
        baseTicker: item.baseTicker,
        displayName: item.displayName,
        market: item.market,
        sector: item.sector,
        currency: chart.quote.currency,
        price: chart.quote.price,
        changePct: chart.quote.changePct,
        return1mPct: t.returns.m1,
        return3mPct: t.returns.m3,
        rsi14: t.rsi14,
        rsiZone: t.rsiZone,
        aboveEma50: t.ema50 !== null ? chart.quote.price > t.ema50 : null,
        aboveEma200: t.ema200 !== null ? chart.quote.price > t.ema200 : null,
        annualizedVolatilityPct: t.annualizedVolatilityPct,
        range52wPositionPct: t.range52wPositionPct,
        relativeVolume: t.relativeVolume,
        bias: t.bias,
        biasScore: t.biasScore,
        analystRating: null,
        targetPrice: null,
        valuationNote: null,
        source: "Yahoo Finance + Quant Engine",
      });
    } catch {
      // Skip individual failures gracefully
    }
  }

  const payload: ScreenerPayload = {
    fetchedAt: Date.now(),
    universe,
    source: "Yahoo Finance + Quant Engine",
    rows,
  };

  return setCached(cacheKey, payload, 5 * 60_000);
}

export async function fetchMacroDashboard(
  caller: DataApiCaller = callDataApi
): Promise<MacroPayload> {
  const cacheKey = "macro:v1";
  const hit = getCached<MacroPayload>(cacheKey);
  if (hit) return hit;

  // Try Massive Treasury / Inflation / Labor first
  const [tyRaw, infRaw, labRaw] = await Promise.all([
    callMassiveSafe("Massive/get_treasury_yields", { query: { limit: "1" } }, "massive:ty", 30 * 60_000, caller),
    callMassiveSafe("Massive/get_inflation", { query: { limit: "1" } }, "massive:inf", 60 * 60_000, caller),
    callMassiveSafe("Massive/get_labor_market", { query: { limit: "1" } }, "massive:lab", 60 * 60_000, caller),
  ]);

  const treasuryYields: MacroPayload["treasuryYields"] = [];
  const tyRow = rec(arr(rec(tyRaw).results)[0]);
  let fallbackNotice: string | null = null;

  if (Object.keys(tyRow).length > 0) {
    const asOf = str(tyRow.date);
    const map: Array<[string, string, string]> = [
      ["3M", "^IRX", "yield_3_month"],
      ["2Y", "US2Y", "yield_2_year"],
      ["5Y", "^FVX", "yield_5_year"],
      ["10Y", "^TNX", "yield_10_year"],
      ["30Y", "^TYX", "yield_30_year"],
    ];
    for (const [tenor, sym, key] of map) {
      treasuryYields.push({
        tenor,
        symbol: sym,
        yieldPct: num(tyRow[key]),
        changeBps: null,
        asOf,
        source: "Massive Macro API",
      });
    }
  } else {
    fallbackNotice =
      "Massive Macro API is inactive in this environment; live Treasury yield curve, Forex, Crypto, and Commodities are streamed via Yahoo Finance.";
    const yahooYieldTargets: Array<[string, string]> = [
      ["3M US Treasury", "^IRX"],
      ["5Y US Treasury", "^FVX"],
      ["10Y US Treasury", "^TNX"],
      ["30Y US Treasury", "^TYX"],
    ];
    for (const [tenor, sym] of yahooYieldTargets) {
      const q = await fetchQuoteSnapshot(sym, caller);
      treasuryYields.push({
        tenor,
        symbol: sym,
        yieldPct: q ? Math.round(q.price * 100) / 100 : null,
        changeBps: q ? Math.round(q.change * 100) : null,
        asOf: q?.marketTime ? new Date(q.marketTime).toISOString().slice(0, 10) : null,
        source: "Yahoo Finance",
      });
    }
  }

  const infRow = rec(arr(rec(infRaw).results)[0]);
  const inflation: MacroPayload["inflation"] =
    Object.keys(infRow).length > 0
      ? [
          { metric: "US CPI", value: num(infRow.cpi), unit: "Index", date: str(infRow.date), source: "Massive" },
          { metric: "CPI YoY", value: num(infRow.cpi_year_over_year), unit: "%", date: str(infRow.date), source: "Massive" },
          { metric: "Core PCE", value: num(infRow.pce_core), unit: "Index", date: str(infRow.date), source: "Massive" },
        ]
      : [];

  const labRow = rec(arr(rec(labRaw).results)[0]);
  const laborMarket: MacroPayload["laborMarket"] =
    Object.keys(labRow).length > 0
      ? [
          { metric: "Unemployment Rate", value: num(labRow.unemployment_rate), unit: "%", date: str(labRow.date), source: "Massive" },
          { metric: "Avg Hourly Earnings", value: num(labRow.avg_hourly_earnings), unit: "USD", date: str(labRow.date), source: "Massive" },
        ]
      : [];

  const fxSymbols = [
    ["INR=X", "USD / INR"],
    ["EURINR=X", "EUR / INR"],
    ["GBPINR=X", "GBP / INR"],
    ["EURUSD=X", "EUR / USD"],
    ["JPY=X", "USD / JPY"],
  ];
  const forexPairs: QuoteSnapshot[] = [];
  for (const [sym, label] of fxSymbols) {
    const q = await fetchQuoteSnapshot(sym, caller);
    if (q) forexPairs.push({ ...q, displayName: label });
  }

  const cryptoSymbols = [
    ["BTC-USD", "Bitcoin (BTC)"],
    ["ETH-USD", "Ethereum (ETH)"],
    ["SOL-USD", "Solana (SOL)"],
  ];
  const cryptoSnapshots: QuoteSnapshot[] = [];
  for (const [sym, label] of cryptoSymbols) {
    const q = await fetchQuoteSnapshot(sym, caller);
    if (q) cryptoSnapshots.push({ ...q, displayName: label });
  }

  const commSymbols = [
    ["GC=F", "Gold Futures"],
    ["CL=F", "WTI Crude Oil"],
    ["DX-Y.NYB", "US Dollar Index (DXY)"],
  ];
  const commodities: QuoteSnapshot[] = [];
  for (const [sym, label] of commSymbols) {
    const q = await fetchQuoteSnapshot(sym, caller);
    if (q) commodities.push({ ...q, displayName: label });
  }

  const payload: MacroPayload = {
    fetchedAt: Date.now(),
    source: Object.keys(tyRow).length > 0 ? "Massive + Yahoo Finance" : "Yahoo Finance Live Cross-Asset",
    fallbackNotice,
    treasuryYields,
    inflation,
    laborMarket,
    forexPairs,
    cryptoSnapshots,
    commodities,
  };

  return setCached(cacheKey, payload, 3 * 60_000);
}

export async function convertCurrencyLive(
  fromRaw: string,
  toRaw: string,
  amount: number,
  caller: DataApiCaller = callDataApi
): Promise<CurrencyConversionResult> {
  const from = fromRaw.trim().toUpperCase();
  const to = toRaw.trim().toUpperCase();
  if (from === to) {
    return { from, to, amount, rate: 1, converted: amount, asOf: Date.now(), source: "Identity" };
  }

  const massiveRes = await callMassiveSafe(
    "Massive/convert_currency",
    { pathParams: { from, to }, query: { amount: String(amount) } },
    `massive:fx:${from}:${to}:${amount}`,
    60_000,
    caller
  );
  const mObj = rec(massiveRes);
  const mConverted = num(mObj.converted);
  if (mConverted !== null) {
    const rate = amount > 0 ? mConverted / amount : 0;
    return {
      from,
      to,
      amount,
      rate: Math.round(rate * 10000) / 10000,
      converted: Math.round(mConverted * 100) / 100,
      asOf: Date.now(),
      source: "Massive FX API",
    };
  }

  // Live Yahoo Finance FX fallback
  const pairSym = from === "USD" ? `${to}=X` : `${from}${to}=X`;
  let q = await fetchQuoteSnapshot(pairSym, caller);
  let rate: number | null = q?.price ?? null;

  if (rate === null) {
    // Try inverse pair
    const invSym = to === "USD" ? `${from}=X` : `${to}${from}=X`;
    q = await fetchQuoteSnapshot(invSym, caller);
    if (q && q.price > 0) rate = 1 / q.price;
  }

  if (rate === null) {
    throw new Error(`Unable to fetch live exchange rate for ${from}/${to}`);
  }

  return {
    from,
    to,
    amount,
    rate: Math.round(rate * 10000) / 10000,
    converted: Math.round(amount * rate * 100) / 100,
    asOf: q?.marketTime ?? Date.now(),
    source: "Yahoo Finance FX",
  };
}

export async function fetchOptionsChain(
  rawUnderlying: string,
  contractType?: "call" | "put",
  caller: DataApiCaller = callDataApi
): Promise<OptionsChainPayload> {
  const ticker = resolveTicker(rawUnderlying);
  const spot = await fetchQuoteSnapshot(ticker.yahooSymbol, caller);

  const raw = await callMassiveSafe(
    "Massive/get_option_contracts_list",
    {
      query: {
        underlying_ticker: ticker.baseTicker,
        ...(contractType ? { contract_type: contractType } : {}),
        limit: "25",
      },
    },
    `massive:opt:${ticker.baseTicker}:${contractType ?? "all"}`,
    5 * 60_000,
    caller
  );

  const results = arr(rec(raw).results);
  if (results.length > 0) {
    const contracts: OptionContractRow[] = results.map(r => {
      const o = rec(r);
      return {
        ticker: str(o.ticker) ?? "",
        contractType: str(o.contract_type)?.toLowerCase() === "put" ? "put" : "call",
        strikePrice: num(o.strike_price) ?? 0,
        expirationDate: str(o.expiration_date) ?? "",
        exerciseStyle: str(o.exercise_style),
        sharesPerContract: num(o.shares_per_contract) ?? 100,
      };
    });
    return {
      underlying: ticker.baseTicker,
      spotPrice: spot?.price ?? null,
      source: "Massive Options API",
      available: true,
      notice: null,
      fetchedAt: Date.now(),
      contracts,
    };
  }

  return {
    underlying: ticker.baseTicker,
    spotPrice: spot?.price ?? null,
    source: "Massive Options API (Standby)",
    available: false,
    notice:
      ticker.market === "IN_NSE" || ticker.market === "IN_BSE"
        ? "US options chains are supported via Massive Options API (Indian NSE F&O chains require an Upstox broker feed). Spot price shown live via Yahoo Finance."
        : "Massive Options API is inactive in this environment; live underlying spot price is displayed via Yahoo Finance.",
    fetchedAt: Date.now(),
    contracts: [],
  };
}

export async function fetchLiveQuantSignals(
  caller: DataApiCaller = callDataApi
): Promise<LiveSignalRow[]> {
  const cacheKey = "signals:live:v1";
  const hit = getCached<LiveSignalRow[]>(cacheKey);
  if (hit) return hit;

  const targets = NSE_BLUECHIPS.slice(0, 8);
  const out: LiveSignalRow[] = [];

  for (const item of targets) {
    try {
      const chart = await fetchStockChart(item.yahooSymbol, "6mo", "1d", caller);
      const t = chart.technicals;
      let suggestedRule: LiveSignalRow["suggestedRule"] = "wait";
      if (t.bias === "bullish" && t.trendAlignment === "bullish" && (t.rsi14 ?? 50) < 70) {
        suggestedRule =
          (t.range52wPositionPct ?? 0) >= 85 && (t.relativeVolume ?? 0) >= 1.2
            ? "breakout"
            : "trend";
      } else if (t.rsiZone === "oversold" && (t.ema200 === null || chart.quote.price >= t.ema200 * 0.95)) {
        suggestedRule = "reversion";
      }

      out.push({
        symbol: item.yahooSymbol,
        displayName: item.displayName,
        currency: chart.quote.currency,
        price: chart.quote.price,
        changePct: chart.quote.changePct,
        rsi14: t.rsi14,
        macdCrossover: t.macd.crossover,
        trendAlignment: t.trendAlignment,
        bias: t.bias,
        biasScore: t.biasScore,
        support: t.pivots.support1,
        resistance: t.pivots.resistance1,
        suggestedRule,
        rationale: t.signals.slice(0, 2).join(" · ") || "Neutral technical profile",
        source: "Yahoo Finance + Quant Engine",
        asOf: chart.quote.marketTime,
      });
    } catch {
      // Skip failing symbol
    }
  }

  return setCached(cacheKey, out, 3 * 60_000);
}
