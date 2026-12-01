import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import {
  AGENT_LIMITS,
  agentMarketWindow,
  agentSessionDeadline,
  isAgentSessionCurrent,
  type AgentSession,
  type AgentStatus,
} from "../../shared/lensAgent";
import { istDate, type Quote } from "../../shared/lensMarket";
import type { StrategyId } from "../../shared/lensStrategy";
import type { AgentLedgerState } from "../../drizzle/schema";
import type { AuthenticatedUser } from "../_core/sdk";
import {
  createAgentState,
  scanAgent,
  type AgentObservation,
} from "./agentEngine";
import { observedExitReferences, summarizeExecution } from "./executionAudit";
import { evaluatePaperOverview } from "./paper";

export type AgentStartInput = {
  strategy: StrategyId;
  expectedRevision: number;
};
export type AgentStore = {
  read(userId: number): Promise<AgentLedgerState | undefined>;
  update<R>(
    userId: number,
    create: boolean,
    apply: (state: AgentLedgerState | undefined) => {
      state: AgentLedgerState | undefined;
      result: R;
    }
  ): Promise<R>;
};
type Timer = ReturnType<typeof setTimeout>;
type Dependencies = {
  store: AgentStore;
  ownerAllowed: (user: AuthenticatedUser) => boolean;
  tokenConfigured: () => boolean;
  observe: (
    strategy: StrategyId,
    now: number
  ) => ReadonlyMap<string, AgentObservation>;
  quotes: (now: number) => ReadonlyMap<string, Quote>;
  now?: () => number;
  after?: (fn: () => void, ms: number) => Timer;
  clear?: (handle: Timer) => void;
  runtimeId?: string;
  onError?: () => void;
};
type Worker = { id: string; timer?: Timer };

export function createAgentRuntime(deps: Dependencies) {
  const now = deps.now ?? Date.now;
  const runtimeId = deps.runtimeId ?? randomUUID();
  const workers = new Map<number, Worker>();
  const commandRevision = new Map<number, number>();
  const after = deps.after ?? ((fn, ms) => setTimeout(fn, ms).unref());
  const clear = deps.clear ?? clearTimeout;
  function admit(user: AuthenticatedUser) {
    if (
      !deps.ownerAllowed(user) ||
      !Number.isSafeInteger(user.id) ||
      user.id <= 0
    )
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Only the configured owner can control this desk.",
      });
  }
  function cancel(ownerId: number, onlyId?: string) {
    const worker = workers.get(ownerId);
    if (!worker || (onlyId !== undefined && worker.id !== onlyId)) return;
    workers.delete(ownerId);
    if (worker.timer !== undefined) clear(worker.timer);
  }
  function launch(user: AuthenticatedUser, run: AgentSession) {
    cancel(user.id);
    const worker: Worker = { id: run.id };
    workers.set(user.id, worker);
    async function cycle() {
      if (workers.get(user.id) !== worker) return;
      try {
        const again = await deps.store.update(user.id, false, state => {
          const ts = now();
          if (
            workers.get(user.id) !== worker ||
            !deps.ownerAllowed(user) ||
            !deps.tokenConfigured() ||
            !state ||
            state.paused ||
            state.run?.id !== run.id ||
            state.run.runtimeId !== runtimeId ||
            !isAgentSessionCurrent(state.run, ts)
          )
            return { state, result: false };
          // The data snapshot and modelled fill are synchronous, after the row lock.
          const result = scanAgent(state, deps.observe(run.strategy, ts), ts);
          return { state: result, result: true };
        });
        if (again && workers.get(user.id) === worker) {
          worker.timer = after(() => void cycle(), AGENT_LIMITS.scanMs);
          return;
        }
      } catch {
        // A write outcome may be unknown. Do not automatically arm or retry it.
        deps.onError?.();
      }
      cancel(user.id, worker.id);
    }
    worker.timer = after(() => void cycle(), 0);
  }
  async function start(user: AuthenticatedUser, input: AgentStartInput) {
    admit(user);
    const { revision, run } = await deps.store.update(
      user.id,
      true,
      current => {
        admit(user);
        const ts = now();
        const state = current ?? createAgentState(ts);
        if (state.revision !== input.expectedRevision)
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "Desk state changed. Review the current controls before starting again.",
          });
        if (!deps.tokenConfigured())
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Read-only market data is not configured yet.",
          });
        if (!agentMarketWindow(ts))
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Start is available only during the NSE cash window.",
          });
        if (!state.paused && state.run && isAgentSessionCurrent(state.run, ts))
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "One paper session is already active or settling. Pause or wait for expiry.",
          });
        if (
          Object.keys(state.book.positions).length &&
          state.portfolioStrategy !== input.strategy
        )
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message:
              "Continue with the strategy that opened the existing virtual positions. Switch strategies when flat.",
          });
        const run = {
          id: randomUUID(),
          strategy: input.strategy,
          startedAt: ts,
          heartbeatAt: ts,
          expiresAt: agentSessionDeadline(ts),
          runtimeId,
        };
        const revision = state.revision + 1;
        return {
          state: {
            ...state,
            revision,
            run,
            paused: false,
            freshUntil: null,
            decisions: [],
          },
          result: { revision, run },
        };
      }
    );
    // Command responses can arrive in a different order than their commits.
    if (revision > (commandRevision.get(user.id) ?? 0)) {
      commandRevision.set(user.id, revision);
      launch(user, run);
    }
    return { ownerId: user.id, revision };
  }
  async function pause(user: AuthenticatedUser) {
    admit(user);
    const { revision, runId } = await deps.store.update(
      user.id,
      true,
      current => {
        admit(user);
        const state = current ?? createAgentState(now());
        // Bump the revision even when idle so any in-flight stale Start remains invalid.
        const revision = state.revision + 1;
        return {
          state: { ...state, revision, paused: true, run: null },
          result: { revision, runId: state.run?.id },
        };
      }
    );
    commandRevision.set(
      user.id,
      Math.max(revision, commandRevision.get(user.id) ?? 0)
    );
    if (runId !== undefined) cancel(user.id, runId);
    return { ownerId: user.id, revision };
  }
  async function status(user: AuthenticatedUser) {
    admit(user);
    const saved = await deps.store.read(user.id);
    admit(user);
    const ts = now();
    const state = saved ?? createAgentState(ts);
    const tokenConfigured = deps.tokenConfigured();
    const marketWindow = agentMarketWindow(ts);
    const oldRun = state.run;
    const localWorkerGone =
      oldRun?.runtimeId === runtimeId && workers.get(user.id)?.id !== oldRun.id;
    const active = Boolean(
      tokenConfigured &&
        oldRun &&
        !state.paused &&
        !localWorkerGone &&
        isAgentSessionCurrent(oldRun, ts)
    );
    const observed =
      (state.freshUntil ?? 0) > ts &&
      state.decisions.some(
        d => d.action !== "abstain" && (d.evidenceUntil ?? 0) > ts
      );
    let status: AgentStatus;
    let detail: string;
    if (!tokenConfigured) {
      status = "setup";
      detail =
        "A read-only Upstox token is not configured. No feed-dependent decisions or fills can run.";
    } else if (state.paused) {
      status = "paused";
      detail =
        "Paused by the owner. Both buys and sells are off; virtual holdings are retained.";
    } else if (oldRun && !active) {
      status = "expired";
      detail =
        "The run ended, lost its heartbeat, or is no longer attached to this process. Review the journal before starting again.";
    } else if (active) {
      status = observed ? "scanning" : "waiting";
      detail = observed
        ? "Scanning confirmed closes and monitoring fresh-bid risk. Decisions and simulated fills are saved together."
        : "Run armed. Waiting for verified market evidence or the strategy’s candle warm-up.";
    } else {
      status = "ready";
      detail = marketWindow
        ? "Idle until you approve a virtual session. No strategy is trading."
        : "The cash window is closed. No virtual session can start now.";
    }
    const quotes =
      tokenConfigured &&
      marketWindow &&
      Object.keys(state.book.positions).length
        ? deps.quotes(ts)
        : new Map<string, Quote>();
    const { overview: paper } = evaluatePaperOverview(
      state.book,
      symbol => quotes.get(symbol),
      ts
    );
    paper.paused = state.paused;
    // Day locks are persisted by the worker, not by opening or refreshing this page.
    paper.dayLocked = state.book.dayKey === istDate(ts) && state.book.dayLocked;
    const session: AgentSession | null = oldRun
      ? {
          id: oldRun.id,
          strategy: oldRun.strategy,
          startedAt: oldRun.startedAt,
          expiresAt: oldRun.expiresAt,
          heartbeatAt: oldRun.heartbeatAt,
        }
      : null;
    return {
      ownerId: user.id,
      serverAt: ts,
      revision: state.revision,
      status,
      detail,
      tokenConfigured,
      marketWindow,
      session,
      lockedStrategy: state.portfolioStrategy,
      decisions: state.decisions,
      journal: state.journal,
      counts: state.counts,
      executionReview: summarizeExecution(state.journal),
      paper: {
        ...paper,
        positions: paper.positions.map(position => {
          const refs = observedExitReferences(
            state.book.positions[position.symbol]
          );
          return {
            ...position,
            referenceStop: refs.stop,
            referenceTakeProfit: refs.target,
          };
        }),
      },
    };
  }
  return { start, pause, status };
}
