import type { AgentDecision } from "../../shared/lensAgent";
import {
  PAPER_POLICY_VERSION,
  PROFIT_TARGET_BPS,
  type ExecutionAudit,
  type ExecutionReview,
  type TradeEvidence,
} from "../../shared/lensEvidence";
import type { DepthLevel } from "../../shared/lensMarket";
import { STRATEGY_RULESET_VERSION } from "../../shared/lensStrategy";
import { PAPER_LIMITS } from "./paper";

type Position = { quantity: number; costBasisPaise: number };
type References = { stop: number; target: number };

/** Fee-inclusive entry-cost references, not orders or modeled maximum payouts. */
export function observedExitReferences(position: Position): References {
  const average = position.costBasisPaise / (position.quantity * 100);
  return {
    stop: (average * (10_000 - PAPER_LIMITS.referenceStopDistanceBps)) / 10_000,
    target: (average * (10_000 + PROFIT_TARGET_BPS)) / 10_000,
  };
}

export function observedExitTrigger(
  position: Position,
  markedBid: number
): "loss" | "target" | null {
  const marked =
    BigInt(Math.round(markedBid * 100)) * BigInt(position.quantity) * 10_000n;
  const cost = BigInt(position.costBasisPaise);
  if (marked <= cost * BigInt(10_000 - PAPER_LIMITS.referenceStopDistanceBps))
    return "loss";
  if (marked >= cost * BigInt(10_000 + PROFIT_TARGET_BPS)) return "target";
  return null;
}

export function recordExecution(input: {
  decision: AgentDecision;
  wanted: number | null;
  top: DepthLevel | undefined;
  times: TradeEvidence;
  stopAndTarget: References | null;
}): ExecutionAudit {
  const { decision, wanted, top, times, stopAndTarget } = input;
  const filledShares =
    decision.fillPrice === null ? 0 : (decision.quantity ?? 0);
  const reference = (decision.side === "buy" ? top?.ask : top?.bid) ?? null;
  const midpoint =
    top?.bid != null && top?.ask != null
      ? top.bid + (top.ask - top.bid) / 2
      : null;
  const remainder = wanted === null ? null : Math.max(0, wanted - filledShares);
  const adversePrice =
    decision.fillPrice !== null && reference !== null
      ? decision.side === "buy"
        ? decision.fillPrice - reference
        : reference - decision.fillPrice
      : null;
  return {
    policy: PAPER_POLICY_VERSION,
    ruleset: decision.ruleset ?? STRATEGY_RULESET_VERSION,
    requestedShares: wanted,
    filledShares,
    unfilledShares: remainder,
    outcome: !filledShares ? "rejected" : remainder ? "sliced" : "filled",
    referencePrice: reference,
    estimatedSpreadCost:
      filledShares && reference !== null && midpoint !== null
        ? Math.abs(reference - midpoint) * filledShares
        : null,
    estimatedSlippageBps: filledShares ? PAPER_LIMITS.adverseSlippageBps : null,
    estimatedSlippageCost:
      adversePrice !== null ? Math.max(0, adversePrice) * filledShares : null,
    estimatedFee: decision.fee,
    referenceStop: stopAndTarget?.stop ?? null,
    referenceTakeProfit: stopAndTarget?.target ?? null,
    receiptAt: times.receiptAt,
    providerToReceiptMs: times.providerToReceiptMs,
    receiptToDecisionMs: decision.at - times.receiptAt,
  };
}

/** New-version attempts only. Quantiles are nearest observed rank, even for small samples. */
export function summarizeExecution(
  journal: readonly AgentDecision[]
): ExecutionReview {
  const attempts = journal.flatMap(row =>
    row.execution?.policy === PAPER_POLICY_VERSION ? [row.execution] : []
  );
  const delays = attempts
    .flatMap(row =>
      row.receiptToDecisionMs === null ? [] : [row.receiptToDecisionMs]
    )
    .sort((a, b) => a - b);
  const quantile = (p: number) =>
    delays.length ? delays[Math.ceil(p * delays.length) - 1] : null;
  const total = (
    key: "estimatedFee" | "estimatedSlippageCost" | "estimatedSpreadCost"
  ) => {
    const values = attempts.flatMap(row =>
      row[key] === null ? [] : [row[key]]
    );
    return values.length ? values.reduce((sum, n) => sum + n, 0) : null;
  };
  return {
    auditedAttempts: attempts.length,
    modeledFull: attempts.filter(row => row.outcome === "filled").length,
    modeledSliced: attempts.filter(row => row.outcome === "sliced").length,
    rejected: attempts.filter(row => row.outcome === "rejected").length,
    totalEstimatedFees: total("estimatedFee"),
    totalEstimatedSlippage: total("estimatedSlippageCost"),
    totalEstimatedSpreadCost: total("estimatedSpreadCost"),
    decisionDelaySamples: delays.length,
    receiptToDecisionP50Ms: quantile(0.5),
    receiptToDecisionP95Ms: quantile(0.95),
  };
}
