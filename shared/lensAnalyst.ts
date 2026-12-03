import type { Signal, StrategyId } from "./lensStrategy";

export type PaperAnalystProposal = {
  stance: "long" | "flat";
  preferredRule: StrategyId | "none";
  abstain: boolean;
  reason: string;
  citations: string[];
};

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

export function emptyPaperAnalystReceipt(
  status: "unavailable" | "not-reviewed" | "error" = "unavailable",
  completedAt: number | null = null
): PaperAnalystReceipt {
  return { status, completedAt, proposal: null };
}
