export type SourceId =
  | "nse"
  | "us-equities"
  | "crypto-spot"
  | "gold"
  | "issuer-disclosures"
  | "news"
  | "sentiment"
  | "macro"
  | "on-chain";

export type SourceReadiness = {
  id: SourceId;
  label: string;
  venue: string;
  units: string;
  clock: string;
  cadence: "Stream" | "Publication" | "Chain finality" | "Poll";
  status: "nse" | "entitlement" | "not-connected" | "on-request" | "optional";
  detail: string;
};

// Capabilities/readiness only, not feed observations or permission to convert between markets.
export const SOURCE_CATALOG = [
  {
    id: "nse",
    label: "NSE cash equities & indices",
    venue: "NSE · Upstox V3",
    units: "INR/share or index points; volume as reported by the broker",
    clock: "Asia/Kolkata · broker phase plus the regular-session gate",
    cadence: "Stream",
    status: "nse",
    detail:
      "Owner-only. Quotes must pass post-snapshot and timestamp checks. Displayed depth is not the full market.",
  },
  {
    id: "us-equities",
    label: "U.S. equities",
    venue: "Consolidated SIP or an explicitly named venue",
    units: "USD/share · report quote-size units from the chosen feed",
    clock: "America/New_York · holidays, early closes, DST and halts",
    cadence: "Stream",
    status: "entitlement",
    detail:
      "A real-time SIP entitlement is needed for consolidated top-of-book. A single exchange is not the SIP, and a delayed SIP feed is not live.",
  },
  {
    id: "crypto-spot",
    label: "Crypto spot",
    venue: "One entitled exchange and named spot pair",
    units: "Native quote currency per base unit · decimal size",
    clock: "UTC · venue uptime, maintenance and recovery",
    cadence: "Stream",
    status: "not-connected",
    detail:
      "Verify data-use rights and a timestamped trade stream plus a sequenced or checksummed book. No cross-venue depth or price proxy.",
  },
  {
    id: "gold",
    label: "Gold",
    venue: "MCX, COMEX or an identified OTC source",
    units: "Depends on the selected contract or spot feed",
    clock: "Instrument-specific calendar, sessions, holidays and pauses",
    cadence: "Stream",
    status: "entitlement",
    detail:
      "Choose the exact expiry or spot instrument. Futures, OTC XAU/USD and gold ETFs are not interchangeable.",
  },
  {
    id: "issuer-disclosures",
    label: "Company filings",
    venue: "StockInsights India · exchange-linked documents",
    units: "Document links for the eight NSE cash names",
    clock: "Provider publication · server response · observed revision",
    cadence: "Poll",
    status: "optional",
    detail:
      "Requires private API entitlement and permission. One bounded response is not evidence of full or instant exchange coverage.",
  },
  {
    id: "news",
    label: "Editorial news",
    venue: "Licensed publishers and wires",
    units: "Source-linked publications, amendments and corrections",
    clock: "Original publication and first-seen time",
    cadence: "Publication",
    status: "not-connected",
    detail:
      "No verified editorial news feed. A missing headline is not evidence that nothing happened.",
  },
  {
    id: "sentiment",
    label: "News sentiment",
    venue: "Authorized corpus and separately validated model",
    units: "No score until coverage and evaluation are established",
    clock: "Article revision, available-at time and model version",
    cadence: "Publication",
    status: "not-connected",
    detail:
      "A missing input is not neutral sentiment. This is not used in NSE rules or sent to the chat model.",
  },
  {
    id: "macro",
    label: "Macroeconomic releases",
    venue: "RBI press releases · Federal Reserve monetary policy",
    units: "Official links and headline metadata only",
    clock: "Publisher date, server fetch and first-seen time",
    cadence: "Publication",
    status: "on-request",
    detail:
      "The owner can request a bounded set of official headlines. No tick stream, consensus data, sentiment or strategy input.",
  },
  {
    id: "on-chain",
    label: "On-chain context",
    venue: "Named network and read-only node or permitted API",
    units: "Network-specific block and activity measures",
    clock: "Block time, first-seen and confirmations/finality",
    cadence: "Chain finality",
    status: "not-connected",
    detail:
      "A block timestamp is not data arrival or finality. Account for reorganizations and network-specific confirmation rules.",
  },
] as const satisfies readonly SourceReadiness[];

/** Boundary for future, separate adapters; parsed messages must still pass each venue's own gates. */
export type MarketInstrumentIdentity = {
  venue: string;
  instrumentId: string;
  instrumentType: "equity" | "spot" | "future" | "otc" | "index";
  priceUnit: string;
  sizeUnit: string;
  quoteCurrency: string | null;
  calendarId: string;
  contractExpiry?: string;
};

export type ObservationClock =
  | {
      kind: "market";
      eventAt: number;
      packetAt: number | null;
      receivedAt: number;
    }
  | {
      kind: "publication";
      publishedAt: number | null;
      publisherDateRaw: string | null;
      firstSeenAt: number;
      vintage: string;
    }
  | {
      kind: "chain";
      blockAt: number;
      firstSeenAt: number;
      finality: "observed" | "confirmed" | "finalized";
    };
