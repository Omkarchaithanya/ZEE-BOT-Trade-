import type { AgentDecision } from "./lensAgent";
import type { AgentInputMode } from "./lensDisclosures";

export const TRADER_BOOK_VERSION = "paper-book/1" as const;
export const PAPER_TRADER_BOOK_VERSION = "paper-book/2" as const;

export const TRADER_WORKFLOW_STEPS = {
  session: "Session",
  context: "Context",
  scan: "Scan",
  setup: "Setup",
  invalidation: "Invalidation",
  cost: "Cost",
  book: "Book",
  policy: "Policy",
  action: "Action",
  watch: "Watch",
} as const;
export type TraderWorkflowStep = keyof typeof TRADER_WORKFLOW_STEPS;

export const TRADER_BOOK_STEPS = {
  sessionWindow: "Session window",
  niftyRegime: "Nifty regime",
  indiaVix: "India VIX",
  ruleStates: "Selected v2 rule",
  relativeVolume: "Relative volume",
  displayedBook: "Spread / displayed book",
  fiveMinute: "Five-minute context",
  filingGuard: "Filing guard",
} as const;

export type TraderStep = keyof typeof TRADER_BOOK_STEPS;
export type TraderCheck = "pass" | "block" | "unknown";
export type TraderScanStep = Exclude<
  TraderStep,
  "sessionWindow" | "filingGuard"
>;
export type TraderChecks = Record<
  Exclude<TraderStep, "filingGuard">,
  TraderCheck
> & {
  filingGuard?: TraderCheck;
};

const extraBlockers = {
  marketEvidence: "Current market evidence",
  completedMinute: "Completed post-Start minute",
  evidenceTiming: "Post-close evidence timing",
  cadence: "Already reviewed / attempted",
  risk: "Inventory / paper risk",
  analyst: "Model review",
} as const;
export type TraderBlocker =
  | TraderStep
  | keyof typeof extraBlockers
  | TraderWorkflowStep;
export const TRADER_BLOCKER_LABELS = {
  ...TRADER_BOOK_STEPS,
  ...extraBlockers,
  ...TRADER_WORKFLOW_STEPS,
};

/** Produced by the paper scanner; no invented price levels or alternate strategy output. */
export type TraderScanEvidence = {
  checks: Record<TraderScanStep, TraderCheck>;
  /** Only the scanner-qualified current completed bar, even on exits or blocked entries. */
  premise?: { at: number; close: number; invalidationPrice: number | null };
  firstBlocker: TraderBlocker | null;
  vix: number | null;
  relativeVolume: number | null;
  spreadBps: number | null;
  validUntil: number | null;
};

export type TraderEntrySizing = {
  budgetPaise: number;
  distancePaise: number;
  costPerSharePaise: number;
  /** Candidate size after caps, not evidence of a fill. */
  shares: number;
};

export type TraderCashCost = {
  version: string;
  effectiveFrom: string;
  reviewedOn: string;
  afterReview: boolean;
  dpCharged: boolean;
};

/** Saved with its existing action, rule, fees, model receipt and time on the same decision. */
export type TraderPlaybook = Omit<TraderScanEvidence, "checks" | "premise"> & {
  version: typeof TRADER_BOOK_VERSION | typeof PAPER_TRADER_BOOK_VERSION;
  workflow?: {
    steps: Record<TraderWorkflowStep, { status: TraderCheck; reason: string }>;
    invalidationPrice: number | null;
    costPerShare: number | null;
    sizing?: TraderEntrySizing;
    /** Saved audit value, never a current quote. Held rows use the original fill's level. */
    journalInvalidation?: {
      price: number;
      basis: "original-filled-entry" | "candidate";
    } | null;
    /** Actual failed entry gate only; excludes planned other-symbol skips and exits. */
    entryBlocker?: TraderBlocker | null;
  };
  checks: TraderChecks;
  feeNote: "no-fill" | "modeled-cash-delivery";
  cashCost?: TraderCashCost;
};

export type TraderSessionRecord = {
  id: string;
  startedAt: number;
  expiresAt: number;
  pausedAt: number | null;
  inputMode?: AgentInputMode;
  entrySymbol?: string;
};
export type TraderSessionSummary = {
  endedAt: number;
  endedBy: "pause" | "cutoff";
  scans: number;
  waits: number;
  buys: number;
  sells: number;
  topBlocker: { key: TraderBlocker; count: number } | null;
};

export function traderCheckEntries(checks: TraderChecks) {
  return (Object.keys(TRADER_BOOK_STEPS) as TraderStep[]).flatMap(key => {
    const status = checks[key];
    return status === undefined
      ? []
      : [{ key, label: TRADER_BOOK_STEPS[key], status }];
  });
}

export function firstUnpassedTraderCheck(checks: TraderChecks) {
  return (
    traderCheckEntries(checks).find(({ status }) => status !== "pass")?.key ??
    null
  );
}

export function traderAction(action: AgentDecision["action"]) {
  return action === "buy" || action === "sell" ? action : "wait";
}

export function traderActionLabel(action: AgentDecision["action"]) {
  const outcome = traderAction(action);
  return outcome === "wait" ? "Wait" : `Hypothetical ${outcome}`;
}

export function traderFeeNote(book: TraderPlaybook) {
  if (book.feeNote !== "modeled-cash-delivery")
    return "No fill · no modeled fee";
  const cost = book.cashCost;
  if (!cost) return "Modeled NSE cash-delivery charges";
  return `Modeled NSE cash-delivery charges · ${cost.version} · schedule from ${cost.effectiveFrom}, reviewed ${cost.reviewedOn}${cost.afterReview ? " (frozen estimate)" : ""} · ${cost.dpCharged ? "DP included" : "no DP on this fill"}`;
}

export function traderModelLabel(row: AgentDecision) {
  const review = row.analyst;
  if (!review || review.status === "unavailable")
    return "Model off or unavailable";
  if (review.status === "not-reviewed" || review.completedAt !== row.barAt)
    return "Model not reviewed";
  if (review.status === "pending") return "Model pending at scan";
  return review.status === "agrees" ? "Model agreed" : "Model abstained";
}

export type TraderJournalRow = AgentDecision & {
  sessionId: string;
  minuteAt: number;
  playbook: TraderPlaybook;
};

export function traderJournalRows(
  rows: readonly AgentDecision[],
  sessionId: string | null | undefined
) {
  if (!sessionId) return [];
  return rows
    .filter(
      (row): row is TraderJournalRow =>
        row.sessionId === sessionId &&
        Number.isSafeInteger(row.minuteAt) &&
        Number.isSafeInteger(row.at) &&
        row.at > 0 &&
        (row.playbook?.version === TRADER_BOOK_VERSION ||
          row.playbook?.version === PAPER_TRADER_BOOK_VERSION)
    )
    .sort((a, b) => b.at - a.at);
}

export function traderSessionRows(
  rows: readonly AgentDecision[],
  session: TraderSessionRecord
) {
  return traderJournalRows(rows, session.id).filter(
    row =>
      row.at >= session.startedAt &&
      row.at < session.expiresAt &&
      (session.pausedAt === null || row.at <= session.pausedAt)
  );
}

/** A scan is one saved symbol/minute, not a four-second worker tick. No live reads. */
export function summarizeTraderSession(
  session: TraderSessionRecord | null,
  journal: readonly AgentDecision[],
  now: number
): TraderSessionSummary | null {
  if (!session) return null;
  const endedBy =
    session.pausedAt !== null && session.pausedAt < session.expiresAt
      ? "pause"
      : "cutoff";
  const endedAt = endedBy === "pause" ? session.pausedAt! : session.expiresAt;
  if (now < endedAt) return null;
  const counts = new Map<TraderBlocker, number>();
  const seen = new Set<string>();
  let waits = 0,
    buys = 0,
    sells = 0;
  for (const row of traderSessionRows(journal, session)) {
    const key = `${row.symbol}:${row.minuteAt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const action = traderAction(row.action);
    if (action === "buy") buys++;
    else if (action === "sell") sells++;
    else {
      waits++;
      const blocker =
        row.playbook.version === PAPER_TRADER_BOOK_VERSION
          ? row.playbook.workflow?.entryBlocker
          : row.side === "sell"
            ? null
            : row.playbook.firstBlocker;
      if (blocker && Object.hasOwn(TRADER_BLOCKER_LABELS, blocker))
        counts.set(blocker, (counts.get(blocker) ?? 0) + 1);
    }
  }
  // Stable label order breaks ties, independent of row order or worker scheduling.
  let topBlocker: TraderSessionSummary["topBlocker"] = null;
  for (const key of Object.keys(TRADER_BLOCKER_LABELS) as TraderBlocker[]) {
    const count = counts.get(key) ?? 0;
    if (count > (topBlocker?.count ?? 0)) topBlocker = { key, count };
  }
  return { endedAt, endedBy, scans: seen.size, waits, buys, sells, topBlocker };
}
