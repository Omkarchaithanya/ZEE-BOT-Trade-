import { INSTRUMENTS, isRegularMarketWindow } from "./lensMarket";
import type { PaperAnalystReceipt } from "./lensAnalyst";
import type { AgentInputMode, DisclosureGuardReceipt } from "./lensDisclosures";
import type { PaperEquitySample, PaperRuleStates } from "./lensPaperCockpit";
import {
  FEATURE_MAX_AFTER_CLOSE_MS,
  type ExecutionAudit,
} from "./lensEvidence";
import {
  STRATEGY_RULESET_VERSION_V2,
  type FiveMinuteContextV2,
  type MarketRegimeV2,
  type Signal,
  type StrategyId,
} from "./lensStrategy";
import type { TraderPlaybook } from "./traderPlaybook";

export const AGENT_UNIVERSE = INSTRUMENTS.filter(
  i => i.kind === "equity" && i.casEligible
);

export const AGENT_LIMITS = Object.freeze({
  scanMs: 4_000,
  heartbeatGapMs: 16_000,
  maxRunMs: 90 * 60_000,
  journalSize: 120,
  entryAllocationBps: 500,
  highRangeBps: 100,
  highRangeAllocationBps: 250,
  maxSignalAgeMs: FEATURE_MAX_AFTER_CLOSE_MS,
});

export const PAPER_V2_HEARTBEAT_MS = 2 * AGENT_LIMITS.scanMs;
// A bounded rolling tape can retain a whole normal cash session of minute rows.
export const PAPER_V2_TAPE_LIMIT = 360 * AGENT_UNIVERSE.length;

export type AgentStatus =
  | "setup"
  | "ready"
  | "scanning"
  | "waiting"
  | "paused"
  | "expired";
export type AgentAction =
  | "abstain"
  | "hold"
  | "buy"
  | "sell"
  | "blocked"
  | "intent";
export type AgentDecisionStage =
  | "quote"
  | "book"
  | "candle"
  | "timing"
  | "rule"
  | "cadence"
  | "filings"
  | "risk"
  | "analyst"
  | "simulation";
export type AgentDecision = {
  symbol: string;
  strategy: StrategyId;
  inputMode?: AgentInputMode;
  /** Absent on legacy persisted decisions and Shadow Desk receipts. */
  ruleset?: typeof STRATEGY_RULESET_VERSION_V2;
  sessionId?: string;
  minuteAt?: number;
  ruleStatus?: Signal["status"];
  /** Entry audit for all three rules; real paper worker only, absent on legacy/Shadow. */
  ruleStates?: PaperRuleStates;
  /** Versioned Agent book; attached only to the owner-started paper journal. */
  playbook?: TraderPlaybook;
  /** Saved successful paper fill valuation only; never reconstructed from legacy rows. */
  equityAfterFill?: PaperEquitySample;
  regime?: MarketRegimeV2;
  fiveMinuteContext?: FiveMinuteContextV2["state"];
  /** Optional paper-only review. Never issued by the live or Shadow worker. */
  analyst?: PaperAnalystReceipt;
  action: AgentAction;
  side: "buy" | "sell" | null;
  rule: string;
  reason: string;
  risk: string | null;
  at: number;
  barAt: number | null;
  barConfirmedAt?: number | null;
  quoteAt: number | null;
  providerAt: number | null;
  quoteReceivedAt?: number | null;
  evidenceUntil: number | null;
  spreadBps: number | null;
  meanRangeBps: number | null;
  quantity: number | null;
  fillPrice: number | null;
  fee: number | null;
  /** Absent on records persisted before the execution audit was introduced. */
  execution?: ExecutionAudit;
  /** Optional on saved records from older versions. */
  stage?: AgentDecisionStage;
  disclosureGuard?: DisclosureGuardReceipt;
};

export type AgentSession = {
  id: string;
  strategy: StrategyId;
  ruleset?: typeof STRATEGY_RULESET_VERSION_V2;
  /** Absent only on runs recorded before input policies were introduced. */
  inputMode?: AgentInputMode;
  startedAt: number;
  expiresAt: number;
  heartbeatAt: number;
};

export function agentMarketWindow(now: number): boolean {
  const instrument = AGENT_UNIVERSE[0];
  return Boolean(instrument && isRegularMarketWindow(instrument, now));
}

export function agentSessionDeadline(
  now: number,
  ruleset?: AgentSession["ruleset"]
): number {
  const istOffsetMs = 330 * 60_000;
  const dayMs = 86_400_000;
  const sessionEnd =
    Math.floor((now + istOffsetMs) / dayMs) * dayMs +
    (15 * 60 + 15) * 60_000 -
    istOffsetMs;
  return ruleset === STRATEGY_RULESET_VERSION_V2
    ? sessionEnd
    : Math.min(now + AGENT_LIMITS.maxRunMs, sessionEnd);
}

export function agentHeartbeatLimit(run: AgentSession) {
  return run.ruleset === STRATEGY_RULESET_VERSION_V2
    ? PAPER_V2_HEARTBEAT_MS
    : AGENT_LIMITS.heartbeatGapMs;
}

export function isAgentSessionCurrent(run: AgentSession, now: number): boolean {
  return (
    agentMarketWindow(now) &&
    run.startedAt <= now &&
    run.heartbeatAt <= now &&
    now < run.expiresAt &&
    now - run.heartbeatAt < agentHeartbeatLimit(run)
  );
}
