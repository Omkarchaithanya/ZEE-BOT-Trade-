import {
  agentHeartbeatLimit,
  type AgentDecision,
  type AgentSession,
  type AgentStatus,
} from "@shared/lensAgent";
import type { PaperChartEvidence } from "@shared/lensPaperCockpit";
import type { StrategyId } from "@shared/lensStrategy";

export type PaperReceipt = {
  ownerId: number;
  serverAt: number;
  revision: number;
  status: AgentStatus;
  detail: string;
  tokenConfigured: boolean;
  marketWindow: boolean;
  analystConfigured?: boolean;
  chart?: PaperChartEvidence | null;
  session: AgentSession | null;
  lockedStrategy: StrategyId | null;
  decisions: AgentDecision[];
  journal: AgentDecision[];
  counts: { buys: number; sells: number; blocked: number };
  paper: {
    valuedAt: number;
    paused?: boolean;
    cash: number;
    equity: number | null;
    realized: number;
    unrealized: number | null;
    positions: {
      symbol: string;
      quantity: number;
      avgPrice: number;
      mark: number | null;
      markValidUntil: number | null;
      unrealized: number | null;
    }[];
  };
};

export const PAPER_RECEIPT_TTL = 8_000;

export function acceptsPaperReceipt(
  receipt: PaperReceipt | undefined,
  ownerId: number | undefined,
  updatedAt: number,
  mountedAt: number,
  receiptAge: number,
  failed: boolean
) {
  return Boolean(
    receipt &&
      ownerId !== undefined &&
      receipt.ownerId === ownerId &&
      updatedAt >= mountedAt &&
      !failed &&
      Number.isFinite(receipt.serverAt) &&
      receipt.serverAt > 0 &&
      receiptAge < PAPER_RECEIPT_TTL
  );
}

export function paperSessionState(
  receipt: PaperReceipt,
  now: number
): "idle" | "scanning" | "in position" | "paused" | "expired" {
  if (receipt.status === "paused" || receipt.paper.paused) return "paused";
  const session = receipt.session;
  if (
    receipt.status === "expired" ||
    (session &&
      (now >= session.expiresAt ||
        now < session.startedAt ||
        now < session.heartbeatAt ||
        now - session.heartbeatAt >= agentHeartbeatLimit(session)))
  )
    return "expired";
  if (
    session &&
    (receipt.status === "scanning" || receipt.status === "waiting")
  )
    return receipt.paper.positions.length ? "in position" : "scanning";
  return "idle";
}

export function paperHasActivity(receipt: PaperReceipt) {
  return (
    receipt.counts.buys > 0 ||
    receipt.counts.sells > 0 ||
    receipt.paper.positions.length > 0
  );
}

/** Saved modeled equity only; neither seed balances nor present quotes fill gaps. */
export function paperFillEquity(journal: readonly AgentDecision[]) {
  const points = journal.flatMap(row => {
    const sample = row.equityAfterFill;
    return (row.action === "buy" || row.action === "sell") &&
      row.fillPrice !== null &&
      Number.isFinite(row.fillPrice) &&
      row.fillPrice > 0 &&
      row.quantity !== null &&
      Number.isSafeInteger(row.quantity) &&
      row.quantity > 0 &&
      Number.isSafeInteger(row.at) &&
      row.at > 0 &&
      sample &&
      Number.isSafeInteger(sample.sequence) &&
      sample.sequence > 0 &&
      Number.isFinite(sample.equity) &&
      sample.equity >= 0
      ? [{ ...sample, at: row.at }]
      : [];
  });
  points.sort((a, b) => a.sequence - b.sequence);
  return points.filter(
    (point, index) =>
      point.sequence !== points[index - 1]?.sequence &&
      point.sequence !== points[index + 1]?.sequence
  );
}

export function paperMarksCurrent(receipt: PaperReceipt, now: number) {
  return (
    receipt.marketWindow &&
    receipt.paper.positions.every(
      position =>
        position.mark !== null &&
        position.markValidUntil !== null &&
        now < position.markValidUntil
    )
  );
}

export function paperDecisionReason(decision: AgentDecision | undefined) {
  if (!decision) return "Awaiting a server scan; no qualified decision yet.";
  return [
    decision.reason || "No qualified entry; server supplied no further reason.",
    decision.risk,
  ]
    .filter(Boolean)
    .join(" · ");
}
