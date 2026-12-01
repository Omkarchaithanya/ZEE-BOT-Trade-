import {
  DISCLOSURE_GUARD_VERSION,
  DISCLOSURE_LIMITS,
  DISCLOSURE_STATUS_LABEL,
  isDisclosureCurrent,
  type AgentInputMode,
  type DisclosureGuardReceipt,
  type DisclosureSnapshot,
  type DisclosureSummary,
  type IssuerDisclosure,
} from "../../shared/lensDisclosures";

export const DISCLOSURES_DISABLED: DisclosureSnapshot = {
  status: "not-configured",
  detail:
    "The private India disclosures credential and plan permission are required.",
  attemptedAt: null,
  fetchedAt: null,
  validUntil: null,
  nextReadAt: null,
  items: [],
};

export function summarizeDisclosures(
  snapshot: DisclosureSnapshot,
  now: number
): DisclosureSummary {
  const { items, ...meta } = snapshot;
  if (meta.status === "available" && !isDisclosureCurrent(meta, now))
    return {
      ...meta,
      status: "stale",
      detail:
        "The last complete response has expired. New guarded buys stay blocked.",
      itemCount: null,
    };
  return {
    ...meta,
    itemCount: meta.status === "available" ? items.length : null,
  };
}

/** No network, headlines, sentiment, strategy direction, or held-position checks.
 * The caller may use this only for a new buy candidate, after the market gates.
 */
export type DisclosurePolicyInput = Pick<
  DisclosureSnapshot,
  "status" | "fetchedAt" | "validUntil"
> & {
  items: readonly Pick<
    IssuerDisclosure,
    | "id"
    | "revisionId"
    | "symbol"
    | "publishedAt"
    | "firstSeenAt"
    | "revisionFirstSeenAt"
  >[];
};

export function reviewEntryContext(
  mode: AgentInputMode | undefined,
  symbol: string,
  now: number,
  snapshot?: DisclosurePolicyInput
): { receipt?: DisclosureGuardReceipt; block: string | null } {
  if (mode !== "guarded" && mode !== "market-only")
    return {
      block:
        "No input policy was recorded for this run. Pause and explicitly start a new paper session.",
    };

  const receipt: DisclosureGuardReceipt = {
    version: DISCLOSURE_GUARD_VERSION,
    status: "market-only",
    evaluatedAt: now,
    sourceStatus: null,
    fetchedAt: null,
    validUntil: null,
    filingId: null,
    revisionId: null,
    publishedAt: null,
    revisionFirstSeenAt: null,
    holdUntil: null,
  };
  if (mode === "market-only") return { receipt, block: null };

  const source = snapshot ?? DISCLOSURES_DISABLED;
  const { fetchedAt, validUntil } = source;
  receipt.fetchedAt = fetchedAt;
  receipt.validUntil = validUntil;
  receipt.sourceStatus = source.status;
  if (!isDisclosureCurrent(source, now) || fetchedAt === null) {
    if (source.status === "available") receipt.sourceStatus = "stale";
    receipt.status = "source-not-current";
    return {
      receipt,
      block: `Filing guard · ${DISCLOSURE_STATUS_LABEL[receipt.sourceStatus]}. A current complete provider response is required for new buys.`,
    };
  }

  const matching = source.items.filter(item => item.symbol === symbol);
  if (
    matching.some(
      item =>
        ![item.publishedAt, item.firstSeenAt, item.revisionFirstSeenAt].every(
          at => Number.isSafeInteger(at) && at > 0
        ) ||
        item.publishedAt > item.revisionFirstSeenAt ||
        item.firstSeenAt > item.revisionFirstSeenAt ||
        item.revisionFirstSeenAt > fetchedAt
    )
  ) {
    // Defensive: don't infer absence from an observation that was not available yet.
    receipt.status = "source-not-current";
    receipt.sourceStatus = "incomplete";
    return {
      receipt,
      block:
        "Filing guard · unavailable publication or observation clock. No new buy.",
    };
  }

  const recent = matching
    .filter(item => now - item.publishedAt < DISCLOSURE_LIMITS.holdMs)
    .sort(
      (a, b) =>
        b.publishedAt - a.publishedAt ||
        (a.revisionId < b.revisionId ? -1 : a.revisionId > b.revisionId ? 1 : 0)
    )[0];
  if (!recent) {
    receipt.status = "no-recent-filing-in-response";
    return { receipt, block: null };
  }
  Object.assign(receipt, {
    status: "recent-filing",
    filingId: recent.id,
    revisionId: recent.revisionId,
    publishedAt: recent.publishedAt,
    revisionFirstSeenAt: recent.revisionFirstSeenAt,
    holdUntil: recent.publishedAt + DISCLOSURE_LIMITS.holdMs,
  });
  return {
    receipt,
    block: `Filing guard · an issuer disclosure for ${symbol} was published within the last ${DISCLOSURE_LIMITS.holdMs / 60_000} minutes. Stand aside on this candle.`,
  };
}
