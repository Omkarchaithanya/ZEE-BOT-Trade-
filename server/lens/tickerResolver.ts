import fs from "fs";
import path from "path";
import type {
  MarketRegion,
  NormalizedTicker,
} from "../../shared/financialResearch";

export type CuratedInstrument = {
  yahooSymbol: string;
  baseTicker: string;
  displayName: string;
  market: MarketRegion;
  exchange: string;
  currency: string;
  sector: string;
  isEquity: boolean;
};

export const INDIAN_BENCHMARKS: CuratedInstrument[] = [
  {
    yahooSymbol: "^NSEI",
    baseTicker: "NIFTY50",
    displayName: "NIFTY 50",
    market: "INDEX",
    exchange: "NSE",
    currency: "INR",
    sector: "Index",
    isEquity: false,
  },
  {
    yahooSymbol: "^NSEBANK",
    baseTicker: "BANKNIFTY",
    displayName: "BANK NIFTY",
    market: "INDEX",
    exchange: "NSE",
    currency: "INR",
    sector: "Index",
    isEquity: false,
  },
  {
    yahooSymbol: "^INDIAVIX",
    baseTicker: "INDIAVIX",
    displayName: "INDIA VIX",
    market: "INDEX",
    exchange: "NSE",
    currency: "INR",
    sector: "Volatility",
    isEquity: false,
  },
  {
    yahooSymbol: "^BSESN",
    baseTicker: "SENSEX",
    displayName: "BSE SENSEX",
    market: "INDEX",
    exchange: "BSE",
    currency: "INR",
    sector: "Index",
    isEquity: false,
  },
];

export const NSE_BLUECHIPS: CuratedInstrument[] = [
  { yahooSymbol: "RELIANCE.NS", baseTicker: "RELIANCE", displayName: "Reliance Industries", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "Energy & Telecom", isEquity: true },
  { yahooSymbol: "TCS.NS", baseTicker: "TCS", displayName: "Tata Consultancy Services", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "IT Services", isEquity: true },
  { yahooSymbol: "HDFCBANK.NS", baseTicker: "HDFCBANK", displayName: "HDFC Bank", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "Banking", isEquity: true },
  { yahooSymbol: "ICICIBANK.NS", baseTicker: "ICICIBANK", displayName: "ICICI Bank", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "Banking", isEquity: true },
  { yahooSymbol: "INFY.NS", baseTicker: "INFY", displayName: "Infosys", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "IT Services", isEquity: true },
  { yahooSymbol: "BHARTIARTL.NS", baseTicker: "BHARTIARTL", displayName: "Bharti Airtel", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "Telecom", isEquity: true },
  { yahooSymbol: "SBIN.NS", baseTicker: "SBIN", displayName: "State Bank of India", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "Banking", isEquity: true },
  { yahooSymbol: "ITC.NS", baseTicker: "ITC", displayName: "ITC Limited", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "Consumer Staples", isEquity: true },
  { yahooSymbol: "LT.NS", baseTicker: "LT", displayName: "Larsen & Toubro", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "Infrastructure", isEquity: true },
  { yahooSymbol: "HINDUNILVR.NS", baseTicker: "HINDUNILVR", displayName: "Hindustan Unilever", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "Consumer Staples", isEquity: true },
  { yahooSymbol: "BAJFINANCE.NS", baseTicker: "BAJFINANCE", displayName: "Bajaj Finance", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "NBFC", isEquity: true },
  { yahooSymbol: "TATAMOTORS.NS", baseTicker: "TATAMOTORS", displayName: "Tata Motors", market: "IN_NSE", exchange: "NSE", currency: "INR", sector: "Automobiles", isEquity: true },
];

export const US_LEADERS: CuratedInstrument[] = [
  { yahooSymbol: "AAPL", baseTicker: "AAPL", displayName: "Apple Inc.", market: "US", exchange: "NASDAQ", currency: "USD", sector: "Technology", isEquity: true },
  { yahooSymbol: "MSFT", baseTicker: "MSFT", displayName: "Microsoft Corp.", market: "US", exchange: "NASDAQ", currency: "USD", sector: "Technology", isEquity: true },
  { yahooSymbol: "NVDA", baseTicker: "NVDA", displayName: "NVIDIA Corp.", market: "US", exchange: "NASDAQ", currency: "USD", sector: "Semiconductors", isEquity: true },
  { yahooSymbol: "GOOGL", baseTicker: "GOOGL", displayName: "Alphabet Inc.", market: "US", exchange: "NASDAQ", currency: "USD", sector: "Technology", isEquity: true },
  { yahooSymbol: "AMZN", baseTicker: "AMZN", displayName: "Amazon.com Inc.", market: "US", exchange: "NASDAQ", currency: "USD", sector: "Consumer & Cloud", isEquity: true },
  { yahooSymbol: "META", baseTicker: "META", displayName: "Meta Platforms", market: "US", exchange: "NASDAQ", currency: "USD", sector: "Technology", isEquity: true },
];

const EXTRA_NSE_SYMBOLS = new Set([
  "KOTAKBANK",
  "AXISBANK",
  "MARUTI",
  "SUNPHARMA",
  "TITAN",
  "ULTRACEMCO",
  "NTPC",
  "ONGC",
  "ASIANPAINT",
  "HCLTECH",
  "WIPRO",
  "M&M",
  "ADANIENT",
  "ADANIPORTS",
  "POWERGRID",
  "TATASTEEL",
  "JSWSTEEL",
  "BAJAJFINSV",
  "COALINDIA",
  "ZOMATO",
  "ETERNAL",
  "TRENT",
  "HAL",
  "BEL",
  "IRCTC",
  "DLF",
  "JIOFIN",
  "TECHM",
  "DRREDDY",
  "CIPLA",
  "NESTLEIND",
  "INDUSINDBK",
  "GRASIM",
  "EICHERMOT",
  "HEROMOTOCO",
  "DIVISLAB",
  "BPCL",
  "BRITANNIA",
  "APOLLOHOSP",
  "TATACONSUM",
  "SBILIFE",
  "HDFCLIFE",
  "BAJAJ-AUTO",
  "SHRIRAMFIN",
  "PIDILITIND",
  "DMART",
  "VEDL",
  "BANKBARODA",
  "PNB",
  "INDIGO",
]);

const ALIAS_MAP: Record<string, CuratedInstrument> = {
  NIFTY: INDIAN_BENCHMARKS[0],
  NIFTY50: INDIAN_BENCHMARKS[0],
  "NIFTY 50": INDIAN_BENCHMARKS[0],
  "^NSEI": INDIAN_BENCHMARKS[0],
  BANKNIFTY: INDIAN_BENCHMARKS[1],
  "BANK NIFTY": INDIAN_BENCHMARKS[1],
  "^NSEBANK": INDIAN_BENCHMARKS[1],
  INDIAVIX: INDIAN_BENCHMARKS[2],
  "INDIA VIX": INDIAN_BENCHMARKS[2],
  "^INDIAVIX": INDIAN_BENCHMARKS[2],
  SENSEX: INDIAN_BENCHMARKS[3],
  "^BSESN": INDIAN_BENCHMARKS[3],
  "USD/INR": { yahooSymbol: "INR=X", baseTicker: "USDINR", displayName: "USD / INR", market: "FX", exchange: "FX", currency: "INR", sector: "Forex", isEquity: false },
  USDINR: { yahooSymbol: "INR=X", baseTicker: "USDINR", displayName: "USD / INR", market: "FX", exchange: "FX", currency: "INR", sector: "Forex", isEquity: false },
  "INR=X": { yahooSymbol: "INR=X", baseTicker: "USDINR", displayName: "USD / INR", market: "FX", exchange: "FX", currency: "INR", sector: "Forex", isEquity: false },
  "EUR/USD": { yahooSymbol: "EURUSD=X", baseTicker: "EURUSD", displayName: "EUR / USD", market: "FX", exchange: "FX", currency: "USD", sector: "Forex", isEquity: false },
  EURUSD: { yahooSymbol: "EURUSD=X", baseTicker: "EURUSD", displayName: "EUR / USD", market: "FX", exchange: "FX", currency: "USD", sector: "Forex", isEquity: false },
  "GBP/USD": { yahooSymbol: "GBPUSD=X", baseTicker: "GBPUSD", displayName: "GBP / USD", market: "FX", exchange: "FX", currency: "USD", sector: "Forex", isEquity: false },
  "USD/JPY": { yahooSymbol: "JPY=X", baseTicker: "USDJPY", displayName: "USD / JPY", market: "FX", exchange: "FX", currency: "JPY", sector: "Forex", isEquity: false },
  BTC: { yahooSymbol: "BTC-USD", baseTicker: "BTC", displayName: "Bitcoin (USD)", market: "CRYPTO", exchange: "CRYPTO", currency: "USD", sector: "Crypto", isEquity: false },
  BITCOIN: { yahooSymbol: "BTC-USD", baseTicker: "BTC", displayName: "Bitcoin (USD)", market: "CRYPTO", exchange: "CRYPTO", currency: "USD", sector: "Crypto", isEquity: false },
  ETH: { yahooSymbol: "ETH-USD", baseTicker: "ETH", displayName: "Ethereum (USD)", market: "CRYPTO", exchange: "CRYPTO", currency: "USD", sector: "Crypto", isEquity: false },
  SOL: { yahooSymbol: "SOL-USD", baseTicker: "SOL", displayName: "Solana (USD)", market: "CRYPTO", exchange: "CRYPTO", currency: "USD", sector: "Crypto", isEquity: false },
  GOLD: { yahooSymbol: "GC=F", baseTicker: "GOLD", displayName: "Gold Futures", market: "MACRO", exchange: "COMEX", currency: "USD", sector: "Commodity", isEquity: false },
  CRUDE: { yahooSymbol: "CL=F", baseTicker: "CRUDE", displayName: "WTI Crude Oil", market: "MACRO", exchange: "NYMEX", currency: "USD", sector: "Commodity", isEquity: false },
};

const CURATED_BY_SYMBOL = new Map<string, CuratedInstrument>();
for (const item of [...INDIAN_BENCHMARKS, ...NSE_BLUECHIPS, ...US_LEADERS]) {
  CURATED_BY_SYMBOL.set(item.yahooSymbol.toUpperCase(), item);
  CURATED_BY_SYMBOL.set(item.baseTicker.toUpperCase(), item);
}

export function resolveTicker(rawInput: string): NormalizedTicker {
  const cleaned = rawInput.trim().toUpperCase().replace(/^NSE:/, "").replace(/^BSE:/, "");
  if (!cleaned) {
    const def = NSE_BLUECHIPS[0];
    return { input: rawInput, ...def };
  }

  const alias = ALIAS_MAP[cleaned];
  if (alias) return { input: rawInput, ...alias };

  const curated = CURATED_BY_SYMBOL.get(cleaned);
  if (curated) return { input: rawInput, ...curated };

  // Handle explicit NSE / BSE prefixes or suffixes
  if (cleaned.endsWith(".NS")) {
    const base = cleaned.slice(0, -3);
    return {
      input: rawInput,
      yahooSymbol: cleaned,
      baseTicker: base,
      exchange: "NSE",
      market: "IN_NSE",
      currency: "INR",
      displayName: base,
      isEquity: true,
    };
  }
  if (cleaned.endsWith(".BO")) {
    const base = cleaned.slice(0, -3);
    return {
      input: rawInput,
      yahooSymbol: cleaned,
      baseTicker: base,
      exchange: "BSE",
      market: "IN_BSE",
      currency: "INR",
      displayName: base,
      isEquity: true,
    };
  }
  if (EXTRA_NSE_SYMBOLS.has(cleaned)) {
    return {
      input: rawInput,
      yahooSymbol: `${cleaned}.NS`,
      baseTicker: cleaned,
      exchange: "NSE",
      market: "IN_NSE",
      currency: "INR",
      displayName: cleaned,
      isEquity: true,
    };
  }
  if (cleaned.startsWith("^")) {
    return {
      input: rawInput,
      yahooSymbol: cleaned,
      baseTicker: cleaned.slice(1),
      exchange: "INDEX",
      market: "INDEX",
      currency: cleaned.includes("NSE") || cleaned.includes("BSE") ? "INR" : "USD",
      displayName: cleaned,
      isEquity: false,
    };
  }
  if (cleaned.endsWith("=X")) {
    return {
      input: rawInput,
      yahooSymbol: cleaned,
      baseTicker: cleaned.replace("=X", ""),
      exchange: "FX",
      market: "FX",
      currency: cleaned.startsWith("INR") ? "INR" : "USD",
      displayName: cleaned,
      isEquity: false,
    };
  }
  if (cleaned.endsWith("=F")) {
    return {
      input: rawInput,
      yahooSymbol: cleaned,
      baseTicker: cleaned.replace("=F", ""),
      exchange: "FUTURES",
      market: "MACRO",
      currency: "USD",
      displayName: cleaned,
      isEquity: false,
    };
  }
  if (cleaned.endsWith("-USD") || cleaned.endsWith("-INR")) {
    return {
      input: rawInput,
      yahooSymbol: cleaned,
      baseTicker: cleaned.split("-")[0],
      exchange: "CRYPTO",
      market: "CRYPTO",
      currency: cleaned.endsWith("-INR") ? "INR" : "USD",
      displayName: cleaned,
      isEquity: false,
    };
  }
  if (/\.[A-Z]{1,3}$/.test(cleaned)) {
    const base = cleaned.split(".")[0];
    return {
      input: rawInput,
      yahooSymbol: cleaned,
      baseTicker: base,
      exchange: cleaned.split(".")[1],
      market: "GLOBAL",
      currency: "USD",
      displayName: cleaned,
      isEquity: true,
    };
  }

  // Default bare ticker treated as US equity
  return {
    input: rawInput,
    yahooSymbol: cleaned,
    baseTicker: cleaned,
    exchange: "US",
    market: "US",
    currency: "USD",
    displayName: cleaned,
    isEquity: true,
  };
}

export type QuartrCompanyEntry = {
  id: number;
  name: string;
  country: string;
};

let quartrListCache: Array<QuartrCompanyEntry & { normName: string }> | null = null;

function normalizeCompanyName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(inc|corp|corporation|ltd|limited|plc|pjsc|co|company|holdings|group|class\s+[a-z])\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function loadQuartrList(): Array<QuartrCompanyEntry & { normName: string }> {
  if (quartrListCache) return quartrListCache;
  const list: Array<QuartrCompanyEntry & { normName: string }> = [];
  const candidates = [
    path.resolve(process.cwd(), "server/lens/data/quartr-companies.csv"),
    path.resolve(import.meta.dirname, "data/quartr-companies.csv"),
  ];
  let raw = "";
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      raw = fs.readFileSync(p, "utf8");
      break;
    }
  }
  if (!raw) {
    quartrListCache = list;
    return list;
  }

  const lines = raw.split(/\r?\n/);
  if (lines.length < 2) {
    quartrListCache = list;
    return list;
  }
  const header = parseCsvLine(lines[0]).map(h => h.toLowerCase());
  const idIdx = header.indexOf("id");
  const nameIdx = header.indexOf("displayname") >= 0 ? header.indexOf("displayname") : header.indexOf("name");
  const countryIdx = header.indexOf("country");

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = parseCsvLine(line);
    const id = Number(cols[idIdx]);
    if (!Number.isFinite(id) || id <= 0) continue;
    const name = cols[nameIdx] ?? "";
    const country = cols[countryIdx] ?? "";
    if (!name) continue;
    list.push({ id, name, country, normName: normalizeCompanyName(name) });
  }

  quartrListCache = list;
  return list;
}

export function lookupQuartrCompany(
  symbolOrName: string,
  displayNameHint?: string
): QuartrCompanyEntry | null {
  const list = loadQuartrList();
  const resolved = resolveTicker(symbolOrName);
  const candidateNames = [displayNameHint, resolved.displayName, symbolOrName]
    .filter((s): s is string => Boolean(s && s.trim().length >= 2))
    .map(normalizeCompanyName)
    .filter(s => s.length >= 2);

  const preferCountry =
    resolved.market === "IN_NSE" || resolved.market === "IN_BSE"
      ? "IN"
      : resolved.market === "US"
        ? "US"
        : null;

  for (const target of candidateNames) {
    // 1. Exact normalized match (prefer matching country)
    const exactMatches = list.filter(e => e.normName === target);
    if (exactMatches.length > 0) {
      const countryMatch = preferCountry
        ? exactMatches.find(e => e.country === preferCountry)
        : null;
      const pick = countryMatch ?? exactMatches[0];
      return { id: pick.id, name: pick.name, country: pick.country };
    }
    // 2. Prefix match for multi-word or >= 5 char names
    if (target.length >= 5) {
      const starts = list.filter(
        e => e.normName.startsWith(`${target} `) || e.normName === target
      );
      if (starts.length > 0) {
        const countryMatch = preferCountry
          ? starts.find(e => e.country === preferCountry)
          : null;
        const pick = countryMatch ?? starts[0];
        return { id: pick.id, name: pick.name, country: pick.country };
      }
    }
  }
  return null;
}

/** Extract ticker mentions from free-form Copilot questions. */
export function extractTickersFromPrompt(question: string): NormalizedTicker[] {
  const found: NormalizedTicker[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const resolved = resolveTicker(raw);
    if (!seen.has(resolved.yahooSymbol)) {
      seen.add(resolved.yahooSymbol);
      found.push(resolved);
    }
  };

  const upper = question.toUpperCase();

  // Check company name phrases first
  const nameHints: Array<[RegExp, string]> = [
    [/\bRELIANCE\b/i, "RELIANCE.NS"],
    [/\bTCS\b|TATA CONSULTANCY/i, "TCS.NS"],
    [/\bHDFC\s*BANK\b|\bHDFCBANK\b/i, "HDFCBANK.NS"],
    [/\bICICI\s*BANK\b|\bICICIBANK\b/i, "ICICIBANK.NS"],
    [/\bINFOSYS\b|\bINFY\b/i, "INFY.NS"],
    [/\bBHARTI\s*AIRTEL\b|\bAIRTEL\b|\bBHARTIARTL\b/i, "BHARTIARTL.NS"],
    [/\bSTATE\s*BANK\b|\bSBIN\b|\bSBI\b/i, "SBIN.NS"],
    [/\bITC\b/i, "ITC.NS"],
    [/\bLARSEN\b|\bL&T\b/i, "LT.NS"],
    [/\bHINDUSTAN\s*UNILEVER\b|\bHUL\b|\bHINDUNILVR\b/i, "HINDUNILVR.NS"],
    [/\bBAJAJ\s*FINANCE\b|\bBAJFINANCE\b/i, "BAJFINANCE.NS"],
    [/\bTATA\s*MOTORS\b|\bTATAMOTORS\b/i, "TATAMOTORS.NS"],
    [/\bNIFTY\s*50\b|\bNIFTY\b/i, "^NSEI"],
    [/\bBANK\s*NIFTY\b|\bBANKNIFTY\b/i, "^NSEBANK"],
    [/\bINDIA\s*VIX\b|\bINDIAVIX\b/i, "^INDIAVIX"],
    [/\bSENSEX\b/i, "^BSESN"],
    [/\bAPPLE\b|\bAAPL\b/i, "AAPL"],
    [/\bMICROSOFT\b|\bMSFT\b/i, "MSFT"],
    [/\bNVIDIA\b|\bNVDA\b/i, "NVDA"],
    [/\bALPHABET\b|\bGOOGLE\b|\bGOOGL\b/i, "GOOGL"],
    [/\bAMAZON\b|\bAMZN\b/i, "AMZN"],
    [/\bMETA\b/i, "META"],
    [/\bTESLA\b|\bTSLA\b/i, "TSLA"],
    [/\bBITCOIN\b|\bBTC\b/i, "BTC-USD"],
    [/\bETHEREUM\b|\bETH\b/i, "ETH-USD"],
    [/\bUSD\/?INR\b/i, "INR=X"],
  ];

  for (const [regex, sym] of nameHints) {
    if (regex.test(question)) add(sym);
  }

  // Explicit Yahoo-style tickers like WIPRO.NS, TATAPOWER.BO, ^TNX, SOL-USD
  const explicitMatches = upper.match(
    /\b[A-Z0-9&-]{2,14}\.(?:NS|BO|L|TO|HK|T)\b|\^[A-Z0-9]{2,10}\b|\b[A-Z]{2,6}-USD\b|\b[A-Z]{3,6}=X\b/g
  );
  if (explicitMatches) {
    for (const m of explicitMatches) add(m);
  }

  // Also check EXTRA_NSE_SYMBOLS words
  for (const word of upper.split(/[^A-Z0-9&-]+/)) {
    if (word.length >= 3 && EXTRA_NSE_SYMBOLS.has(word)) {
      add(word);
    }
  }

  return found.slice(0, 4);
}
