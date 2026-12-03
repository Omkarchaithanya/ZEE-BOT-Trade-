import type { Signal, StrategyId } from "./lensStrategy";

export type PaperAnalystProposal = {
  stance: "long" | "flat";
  preferredRule: StrategyId | "none";
  abstain: boolean;
  reason: string;
  citations: string[];
};

export const PAPER_ANALYST_NOTE_VERSION = "grounded/1" as const;

export type PaperAnalystReceipt = {
  status:
    | "unavailable"
    | "not-reviewed"
    | "pending"
    | "agrees"
    | "disagrees"
    | "abstained"
    | "invalid"
    | "timeout"
    | "error";
  /** The completed minute the proposal reviewed, never a fresh-quote clock. */
  completedAt: number | null;
  proposal: PaperAnalystProposal | null;
  /** Local audit metadata, not part of the model's JSON. */
  reviewedRuleStatus?: Signal["status"];
  /** Written only by the server after validating the reason against its packet. */
  noteVersion?: typeof PAPER_ANALYST_NOTE_VERSION;
};

const labels: Record<PaperAnalystReceipt["status"], string> = {
  unavailable: "Model unavailable",
  "not-reviewed": "Model not reviewed",
  pending: "Model pending",
  agrees: "Model agrees",
  disagrees: "Model abstained: disagreement",
  abstained: "Model abstained",
  invalid: "Model abstained: invalid proposal",
  timeout: "Model abstained: deadline exceeded",
  error: "Model abstained: request failed",
};

export function paperAnalystLabel(receipt: PaperAnalystReceipt) {
  return labels[receipt.status];
}

/** Do not quote old or unbound prose in a chart or a saved-tape answer. */
export function paperAnalystNote(
  review: PaperAnalystReceipt | undefined,
  barAt: number | null
): string | null {
  if (
    review?.noteVersion !== PAPER_ANALYST_NOTE_VERSION ||
    barAt === null ||
    !Number.isSafeInteger(barAt) ||
    barAt <= 0 ||
    barAt % 60_000 !== 0 ||
    review.completedAt !== barAt ||
    (review.status !== "agrees" &&
      review.status !== "disagrees" &&
      review.status !== "abstained")
  )
    return null;
  const reason = review.proposal?.reason;
  return typeof reason === "string" && reason.length > 0 && reason.length <= 400
    ? reason
    : null;
}

export function emptyPaperAnalystReceipt(
  status: "unavailable" | "not-reviewed" | "error" = "unavailable",
  completedAt: number | null = null
): PaperAnalystReceipt {
  return { status, completedAt, proposal: null };
}
