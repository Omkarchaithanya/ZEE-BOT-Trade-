import {
  AGENT_UNIVERSE,
  agentHeartbeatLimit,
  agentMarketWindow,
  type AgentDecision,
  type AgentSession,
  type AgentStatus,
} from "@shared/lensAgent";
import type { PaperChartEvidence } from "@shared/lensPaperCockpit";
import type { StrategyId } from "@shared/lensStrategy";
import {
  PAPER_TRADER_BOOK_VERSION,
  TRADER_BOOK_VERSION,
  traderSessionRows,
  type TraderSessionRecord,
  type TraderSessionSummary,
} from "@shared/traderPlaybook";
import { money } from "./format";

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
  bookSession?: TraderSessionRecord | null;
  bookSummary?: TraderSessionSummary | null;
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

/** Chart inspection follows the next Start only until the owner pins an equity. */
export function paperEntrySymbol(inspected: string, selected: string | null) {
  const requested = selected ?? inspected;
  return AGENT_UNIVERSE.some(item => item.symbol === requested)
    ? requested
    : AGENT_UNIVERSE[0].symbol;
}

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

/** All modeled amounts carry their boundary; genuine chart quotes do not. */
export function paperModeledMoney(value: number | null | undefined) {
  return value != null && Number.isFinite(value)
    ? `Hypothetical ${money(value)}`
    : "Not recorded";
}

export function paperBookJournal(receipt: PaperReceipt | undefined) {
  if (!receipt?.bookSession) return [];
  return traderSessionRows(receipt.journal, receipt.bookSession).filter(
    row => row.at <= receipt.serverAt
  );
}

/** No borrowing another equity or an older session when this equity has no row. */
export function paperBookDecision(
  receipt: PaperReceipt | undefined,
  symbol: string,
  now: number
) {
  const session = receipt?.bookSession;
  if (!receipt || !session) return null;
  const row = paperBookJournal(receipt).find(
    row => row.symbol === symbol && row.at <= now
  );
  if (!row) return null;
  const state = paperSessionState(receipt, now);
  const matchesCurrent = receipt.decisions.some(
    current =>
      current.symbol === symbol &&
      current.sessionId === row.sessionId &&
      current.minuteAt === row.minuteAt &&
      current.action === row.action &&
      current.at === row.at &&
      current.playbook?.version === row.playbook?.version
  );
  return {
    row,
    historical:
      !matchesCurrent ||
      receipt.session?.id !== session.id ||
      (state !== "scanning" && state !== "in position"),
  };
}

/** A saved check is factual, but its numeric readings must not masquerade as quotes. */
export function paperBookReadingsCurrent(
  receipt: PaperReceipt | undefined,
  row: AgentDecision | undefined,
  symbol: string,
  now: number
) {
  if (
    !receipt ||
    !row ||
    row.symbol !== symbol ||
    !receipt.bookSession ||
    row.sessionId !== receipt.bookSession.id ||
    row.at < receipt.bookSession.startedAt ||
    row.at >= receipt.bookSession.expiresAt ||
    row.at > receipt.serverAt
  )
    return false;
  const state = paperSessionState(receipt, now);
  return Boolean(
    receipt.tokenConfigured &&
      receipt.marketWindow &&
      agentMarketWindow(now) &&
      receipt.bookSession.pausedAt === null &&
      receipt.session?.id === receipt.bookSession.id &&
      (state === "scanning" || state === "in position") &&
      row.at <= now &&
      (row.playbook?.version === TRADER_BOOK_VERSION ||
        row.playbook?.version === PAPER_TRADER_BOOK_VERSION) &&
      receipt.decisions.some(
        current =>
          current.symbol === symbol &&
          current.sessionId === row.sessionId &&
          current.minuteAt === row.minuteAt &&
          current.action === row.action &&
          current.at === row.at &&
          current.playbook?.version === row.playbook?.version
      ) &&
      row.evidenceUntil != null &&
      now < row.evidenceUntil &&
      row.playbook?.validUntil != null &&
      now < row.playbook.validUntil
  );
}

export function paperSavedFill(row: AgentDecision) {
  return (
    (row.action === "buy" || row.action === "sell") &&
    row.quantity != null &&
    Number.isSafeInteger(row.quantity) &&
    row.quantity > 0 &&
    row.fillPrice != null &&
    Number.isFinite(row.fillPrice) &&
    row.fillPrice > 0
  );
}
