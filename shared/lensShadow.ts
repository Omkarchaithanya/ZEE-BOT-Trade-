import type { AgentDecision } from "./lensAgent";
import type { AgentInputMode, DisclosureStatus } from "./lensDisclosures";
import type { MarketFeatures } from "./lensEvidence";
import type { DepthLevel, MarketState, Quote } from "./lensMarket";
import type { Signal, StrategyId } from "./lensStrategy";

export const SHADOW_FORMAT = "nse-shadow/1";
export const SHADOW_RISK_VERSION = "nse-paper-risk/2";
export const SHADOW_SCAN_MS = 4_000;
export const SHADOW_LATE_SCAN_MS = 10_000;
export const SHADOW_HEARTBEAT_MS = 16_000;
export const SHADOW_MAX_RUN_MS = 90 * 60_000;
export const SHADOW_MAX_FRAMES = 1_380;
export const SHADOW_FRAME_PAGE = 30;
export const SHADOW_RECENT_RUNS = 24;
export const SHADOW_WIND_DOWN_MS = 5 * 60_000;
export const SHADOW_INTENT_TIMEOUT_MS = 12_000;
export const SHADOW_PRICE_BOUND_BPS = 15;
export const SHADOW_COST_PRODUCT = "delivery" as const;

export type ShadowState = "running" | "stopped" | "ended" | "interrupted";
export type ShadowStopReason =
  | "owner"
  | "deadline"
  | "frame-limit"
  | "worker-lost"
  | "clock"
  | "data-disabled"
  | null;

export type ShadowRun = {
  id: string;
  strategy: StrategyId;
  state: ShadowState;
  reason: ShadowStopReason;
  startedAt: number;
  expiresAt: number;
  endedAt: number | null;
  lastFrameAt: number | null;
  sequence: number;
  format: string;
  ruleset: string;
  riskVersion: string;
  costVersion: string;
};

export type ShadowPaperSummary = {
  mode: AgentInputMode;
  plannedEntries: number;
  modeledBuys: number;
  modeledSells: number;
  modeledPartial: number;
  missed: number;
  workingIntents: number;
  blocked: number;
  realizedPnl: number | null;
  /** Most recent sampled equity only, not forced liquidation or exit proceeds. */
  markedPnl: number | null;
  modeledFees: number | null;
  turnover: number | null;
  maxObservedDrawdownPct: number | null;
  unpricedScans: number;
  openPositions: { symbol: string; quantity: number; mark: number | null }[];
};
export type ShadowCoverageRow = {
  symbol: string;
  scans: number;
  qualifiedBooks: number;
  qualifiedBars: number;
  staleScans: number;
  unavailableScans: number;
  discontinuities: number;
  lastQualifiedBook: {
    levels: DepthLevel[];
    tradeAt: number;
    packetAt: number;
    receiptAt: number;
    sampledAt: number;
    streamEpoch: string | null;
  } | null;
};
export type ShadowReport = {
  scans: number;
  lateScans: number;
  maxScanGapMs: number | null;
  quoteAgeSamples: number;
  quoteAgeP95Ms: number | null;
  receiptToScanP95Ms: number | null;
  /** P95 values are upper endpoints of sampled 250ms histogram bins. */
  ageBucketMs: number;
  sameEntrySignals: number;
  pairedGuardBlocks: number;
  pairedRecentFilingBlocks: number;
  pairedSourceBlocks: number;
  pairedModeledWinsMissed: number;
  pairedModeledLossesAvoided: number;
  pairedModeledEven: number;
  pairedNetCounterfactual: number | null;
  coverage: ShadowCoverageRow[];
  paper: ShadowPaperSummary[];
};

export type ShadowStatus = {
  ownerId: number;
  serverAt: number;
  revision: number;
  storageReady: boolean;
  feedConfigured: boolean;
  capturePermitted: boolean;
  cashWindow: boolean;
  active: ShadowRun | null;
  recent: ShadowRun[];
  nextBeforeRunId: string | null;
};
export type ShadowRunPage = {
  ownerId: number;
  beforeRunId: string;
  runs: ShadowRun[];
  nextBeforeRunId: string | null;
};

export type ShadowReceipt = {
  sequence: number;
  at: number;
  sampledSymbols: number;
  qualifiedBooks: number;
  qualifiedBars: number;
  timing: "normal" | "late";
  candidates: number;
  guardBlocks: number;
  modeledFills: number;
  digest: string;
};

export type ShadowObservation = {
  symbol: string;
  instrumentKey: string;
  marketState: MarketState;
  /** Opaque adapter lifetime/phase identifier; not an exchange sequence. */
  streamEpoch: string | null;
  quote: Quote | null;
  signal: Signal;
  meanRangeBps: number | null;
  confirmedAt: number | null;
  contiguousBars: number;
  indicators: Pick<
    MarketFeatures,
    "ema9" | "ema21" | "rsi14" | "atrBps" | "relativeVolume20"
  > | null;
  /** First eligible close the strategy observed, with independent application availability. */
  completedBar: {
    startAt: number;
    availableAt: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number | null;
  } | null;
};
export type ShadowIntentReceipt = {
  mode: AgentInputMode;
  symbol: string;
  side: "buy" | "sell";
  shares: number;
  at: number;
  deadline: number;
  priceBound: number;
  disposition: "queued";
};
export type ShadowFillReceipt = {
  mode: AgentInputMode;
  symbol: string;
  side: "buy" | "sell";
  requested: number;
  shares: number;
  at: number;
  intentAt: number;
  outcome: "modeled" | "partial" | "missed";
  price: number | null;
  fee: number | null;
  charges: null | {
    totalPaise: number;
    brokeragePaise: number;
    sttPaise: number;
    stampPaise: number;
    exchangePaise: number;
    ipftPaise: number;
    sebiPaise: number;
    dpPaise: number;
    gstPaise: number;
    effectiveFrom: string;
    reviewedOn: string;
    afterReview: boolean;
  };
  spreadCost: number | null;
  slippageCost: number | null;
  reason: string;
};
export type ShadowSymbolReceipt = ShadowObservation & {
  marketOnly: AgentDecision | null;
  guarded: AgentDecision | null;
};
export type ShadowInspection = {
  ownerId: number;
  runId: string;
  receipt: ShadowReceipt;
  disclosureStatus: DisclosureStatus;
  symbols: ShadowSymbolReceipt[];
  intents: ShadowIntentReceipt[];
  fills: ShadowFillReceipt[];
};
export type ShadowSessionDetail = {
  ownerId: number;
  run: ShadowRun;
  report: ShadowReport;
};
export type ShadowFramePage = {
  ownerId: number;
  runId: string;
  frames: ShadowReceipt[];
  nextBefore: number | null;
};
export type ShadowReplay = {
  ownerId: number;
  runId: string;
  checkedFrames: number;
  status: "match" | "mismatch" | "no-evidence" | "unsupported-version";
  firstMismatch: number | null;
  digest: string | null;
};
