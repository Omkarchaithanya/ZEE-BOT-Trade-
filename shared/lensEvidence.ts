import type { DepthLevel, MarketState } from "./lensMarket";
import type {
  Signal,
  STRATEGY_RULESET_VERSION,
  STRATEGY_RULESET_VERSION_V2,
  StrategyId,
} from "./lensStrategy";

export const EVIDENCE_VERSION = "nse-evidence/1";
export const PAPER_POLICY_VERSION = "nse-paper/2";
export const FEATURE_MAX_AFTER_CLOSE_MS = 120_000;
export const PROFIT_TARGET_BPS = 400;

export type MarketFeatures = {
  sampleBars: number;
  closeAt: number;
  confirmedAt: number;
  close: number;
  ema9: number | null;
  ema21: number | null;
  rsi14: number | null;
  atr14: number | null;
  atrBps: number | null;
  latestVolume: number | null;
  relativeVolume20: number | null;
  meanRangeBps10: number | null;
};

export type EvidenceBook = {
  levels: DepthLevel[];
  spreadBps: number;
  midpoint: number;
  imbalancePct: number;
  bidShares: number;
  askShares: number;
};

export type TradeEvidence = {
  lastTradeAt: number;
  packetAt: number;
  receiptAt: number;
  providerToReceiptMs: number | null;
  tradeToReceiptMs: number | null;
};

export type EvidenceSummary = {
  version: typeof EVIDENCE_VERSION;
  symbol: string;
  currency: "INR" | null;
  venue: "NSE";
  state: MarketState;
  source: string;
  detail: string;
  validUntil: number | null;
  price: number | null;
  cumulativeVolume: number | null;
  trade: TradeEvidence | null;
  features: MarketFeatures | null;
  book: EvidenceBook | null;
  signals: Record<StrategyId, Signal> | null;
  qualifiedInputs: number;
  applicableInputs: number;
  calibratedProbability: null;
};

export type ExecutionAudit = {
  policy: typeof PAPER_POLICY_VERSION;
  ruleset: typeof STRATEGY_RULESET_VERSION | typeof STRATEGY_RULESET_VERSION_V2;
  requestedShares: number | null;
  filledShares: number;
  unfilledShares: number | null;
  outcome: "filled" | "sliced" | "rejected";
  referencePrice: number | null;
  estimatedSpreadCost: number | null;
  estimatedSlippageBps: number | null;
  estimatedSlippageCost: number | null;
  estimatedFee: number | null;
  referenceStop: number | null;
  referenceTakeProfit: number | null;
  receiptAt: number | null;
  providerToReceiptMs: number | null;
  receiptToDecisionMs: number | null;
};

export type ExecutionReview = {
  auditedAttempts: number;
  modeledFull: number;
  modeledSliced: number;
  rejected: number;
  totalEstimatedFees: number | null;
  totalEstimatedSpreadCost: number | null;
  totalEstimatedSlippage: number | null;
  decisionDelaySamples: number;
  receiptToDecisionP50Ms: number | null;
  receiptToDecisionP95Ms: number | null;
};
