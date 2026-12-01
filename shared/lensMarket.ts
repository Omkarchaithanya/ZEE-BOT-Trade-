export type Instrument = {
  symbol: string;
  name: string;
  key: string;
  kind: "equity" | "index";
  casEligible: boolean;
};

export const INSTRUMENTS: readonly Instrument[] = Object.freeze(
  [
    {
      symbol: "NIFTY",
      name: "Nifty 50",
      key: "NSE_INDEX|Nifty 50",
      kind: "index",
      casEligible: false,
    },
    {
      symbol: "BANKNIFTY",
      name: "Nifty Bank",
      key: "NSE_INDEX|Nifty Bank",
      kind: "index",
      casEligible: false,
    },
    {
      symbol: "INDIA VIX",
      name: "India VIX",
      key: "NSE_INDEX|India VIX",
      kind: "index",
      casEligible: false,
    },
    {
      symbol: "RELIANCE",
      name: "Reliance Industries",
      key: "NSE_EQ|INE002A01018",
      kind: "equity",
      casEligible: true,
    },
    {
      symbol: "TCS",
      name: "Tata Consultancy Services",
      key: "NSE_EQ|INE467B01029",
      kind: "equity",
      casEligible: true,
    },
    {
      symbol: "INFY",
      name: "Infosys",
      key: "NSE_EQ|INE009A01021",
      kind: "equity",
      casEligible: true,
    },
    {
      symbol: "HDFCBANK",
      name: "HDFC Bank",
      key: "NSE_EQ|INE040A01034",
      kind: "equity",
      casEligible: true,
    },
    {
      symbol: "ICICIBANK",
      name: "ICICI Bank",
      key: "NSE_EQ|INE090A01021",
      kind: "equity",
      casEligible: true,
    },
    {
      symbol: "SBIN",
      name: "State Bank of India",
      key: "NSE_EQ|INE062A01020",
      kind: "equity",
      casEligible: true,
    },
    {
      symbol: "BHARTIARTL",
      name: "Bharti Airtel",
      key: "NSE_EQ|INE397D01024",
      kind: "equity",
      casEligible: true,
    },
    {
      symbol: "LT",
      name: "Larsen & Toubro",
      key: "NSE_EQ|INE018A01030",
      kind: "equity",
      casEligible: true,
    },
  ].map(instrument => Object.freeze(instrument)) as Instrument[]
);

export type MarketState =
  | "unconfigured"
  | "connecting"
  | "live"
  | "stale"
  | "closed"
  | "disconnected"
  | "restricted";
export type Candle = {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
};
export type BrokerCandle = Candle & { confirmedAt: number | null };
export type DepthLevel = {
  bid: number | null;
  bidQty: number | null;
  ask: number | null;
  askQty: number | null;
};
export type Quote = {
  symbol: string;
  state: MarketState;
  price: number | null;
  previousClose: number | null;
  exchangeAt: number | null;
  providerAt: number | null;
  receivedAt: number | null;
  volume: number | null;
  depth: DepthLevel[];
  spreadBps: number | null;
};
export type MarketSnapshot = {
  serverAt: number;
  source: string;
  state: MarketState;
  detail: string;
  session: string;
  quotes: Quote[];
  symbol: string;
  bars: BrokerCandle[];
  /** Separate from chart observations; accepted in the active continuous stream. */
  eligibleBars: BrokerCandle[];
};

/** Calendar date in Asia/Kolkata, independent of the server's timezone. */
export function istDate(ms: number): string {
  return new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
}

/** This MVP intentionally skips specials, pre-open and auction transactions. */
export function isRegularMarketWindow(
  instrument: Instrument,
  ts: number
): boolean {
  const local = new Date(ts + 330 * 60_000);
  const day = local.getUTCDay();
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  return (
    day >= 1 &&
    day <= 5 &&
    minute >= 555 &&
    minute < (instrument.casEligible ? 915 : 930)
  );
}

/** A minute passing is insufficient: the broker must report the bucket after it closes. */
export function completedCandles(
  bars: readonly BrokerCandle[],
  now = Date.now()
): BrokerCandle[] {
  return bars
    .filter(
      bar =>
        bar.confirmedAt !== null &&
        bar.confirmedAt >= bar.ts + 60_000 &&
        bar.confirmedAt <= now &&
        istDate(bar.ts) === istDate(now)
    )
    .map(bar => ({ ...bar }));
}
