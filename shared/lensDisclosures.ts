export const DISCLOSURE_SOURCE = "StockInsights · issuer disclosures";
export const DISCLOSURE_GUARD_VERSION = "issuer-disclosure-guard/1";
export const DISCLOSURE_LIMITS = Object.freeze({
  readMs: 60_000,
  validMs: 90_000,
  holdMs: 30 * 60_000,
  displayMs: 24 * 60 * 60_000,
  pageSize: 50,
  timeoutMs: 8_000,
  maxBytes: 512 * 1024,
});

export const AGENT_INPUT_MODES = ["guarded", "market-only"] as const;
export type AgentInputMode = (typeof AGENT_INPUT_MODES)[number];

export type DisclosureStatus =
  | "not-configured"
  | "awaiting-read"
  | "checking"
  | "available"
  | "incomplete"
  | "rate-limited"
  | "unavailable"
  | "stale";

export type IssuerDisclosure = {
  /** Scope-aware fingerprints, not raw vendor identifiers or article text. */
  id: string;
  revisionId: string;
  symbol: string;
  originalUrl: string;
  publishedAt: number;
  publishedDateRaw: string;
  firstSeenAt: number;
  revisionFirstSeenAt: number;
};

export type DisclosureSnapshot = {
  status: DisclosureStatus;
  detail: string;
  attemptedAt: number | null;
  fetchedAt: number | null;
  validUntil: number | null;
  nextReadAt: number | null;
  items: IssuerDisclosure[];
};

export type DisclosureSummary = Omit<DisclosureSnapshot, "items"> & {
  itemCount: number | null;
};

export const DISCLOSURE_STATUS_LABEL: Record<DisclosureStatus, string> = {
  "not-configured": "Not connected",
  "awaiting-read": "Awaiting first check",
  checking: "Checking source",
  available: "Current response",
  incomplete: "Incomplete response",
  "rate-limited": "Provider rate limit",
  unavailable: "Source unavailable",
  stale: "Response expired",
};

export function isDisclosureCurrent(
  snapshot: Pick<DisclosureSnapshot, "status" | "fetchedAt" | "validUntil">,
  now: number
): boolean {
  const { status, fetchedAt, validUntil } = snapshot;
  return (
    status === "available" &&
    fetchedAt !== null &&
    validUntil !== null &&
    Number.isSafeInteger(fetchedAt) &&
    fetchedAt > 0 &&
    fetchedAt <= now &&
    validUntil === fetchedAt + DISCLOSURE_LIMITS.validMs &&
    now < validUntil
  );
}

export type DisclosureGuardReceipt = {
  version: typeof DISCLOSURE_GUARD_VERSION;
  status:
    | "market-only"
    | "source-not-current"
    | "recent-filing"
    | "no-recent-filing-in-response";
  evaluatedAt: number;
  sourceStatus: DisclosureStatus | null;
  fetchedAt: number | null;
  validUntil: number | null;
  filingId: string | null;
  revisionId: string | null;
  publishedAt: number | null;
  revisionFirstSeenAt: number | null;
  holdUntil: number | null;
};
