import { INSTRUMENTS, isRegularMarketWindow } from "./lensMarket";
import type { AgentInputMode, DisclosureGuardReceipt } from "./lensDisclosures";
import {
  FEATURE_MAX_AFTER_CLOSE_MS,
  type ExecutionAudit,
} from "./lensEvidence";
import type { StrategyId } from "./lensStrategy";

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
  | "simulation";
export type AgentDecision = {
  symbol: string;
  strategy: StrategyId;
  inputMode?: AgentInputMode;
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

export function agentSessionDeadline(now: number): number {
  const istOffsetMs = 330 * 60_000;
  const dayMs = 86_400_000;
  const sessionEnd =
    Math.floor((now + istOffsetMs) / dayMs) * dayMs +
    (15 * 60 + 15) * 60_000 -
    istOffsetMs;
  return Math.min(now + AGENT_LIMITS.maxRunMs, sessionEnd);
}

export function isAgentSessionCurrent(run: AgentSession, now: number): boolean {
  return (
    agentMarketWindow(now) &&
    run.startedAt <= now &&
    run.heartbeatAt <= now &&
    now < run.expiresAt &&
    now - run.heartbeatAt < AGENT_LIMITS.heartbeatGapMs
  );
}
