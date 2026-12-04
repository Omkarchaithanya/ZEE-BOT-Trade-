import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import {
  AGENT_UNIVERSE,
  AGENT_LIMITS,
  agentHeartbeatLimit,
  agentMarketWindow,
  agentSessionDeadline,
  isAgentSessionCurrent,
  type AgentSession,
  type AgentStatus,
} from "../../shared/lensAgent";
import {
  emptyPaperAnalystReceipt,
  type PaperAnalystReceipt,
} from "../../shared/lensAnalyst";
import {
  AGENT_INPUT_MODES,
  type AgentInputMode,
  type DisclosureSnapshot,
} from "../../shared/lensDisclosures";
import { istDate, type Quote } from "../../shared/lensMarket";
import type { PaperChartEvidence } from "../../shared/lensPaperCockpit";
import {
  STRATEGY_RULESET_VERSION_V2,
  type Signal,
  type StrategyId,
} from "../../shared/lensStrategy";
import { summarizeTraderSession } from "../../shared/traderPlaybook";
import type { AgentLedgerState } from "../../drizzle/schema";
import type { AuthenticatedUser } from "../_core/sdk";
import {
  createAgentState,
  scanAgent,
  settleAgentAnalystAudit,
  type AgentObservation,
} from "./agentEngine";
import {
  withPaperAnalystBook,
  type PaperAnalyst,
  type PaperAnalystCandidate,
} from "./aiAnalyst";
import { DISCLOSURES_DISABLED, summarizeDisclosures } from "./disclosureGate";
import { observedExitReferences, summarizeExecution } from "./executionAudit";
import type { PaperActivity } from "./paperCopilot";
import {
  DATED_PAPER_DELIVERY,
  evaluatePaperOverview,
  PAPER_LIMITS,
  validatePaperQuote,
} from "./paper";

export type AgentStartInput = {
  strategy: StrategyId;
  inputMode: AgentInputMode;
  expectedRevision: number;
  entrySymbol?: string;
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
export type AgentRuntimeObservation = AgentObservation & {
  analystCandidate?: PaperAnalystCandidate | null;
};
type Dependencies = {
  store: AgentStore;
  ownerAllowed: (user: AuthenticatedUser) => boolean;
  tokenConfigured: () => boolean;
  observe: (
    strategy: StrategyId,
    now: number,
    includeAnalyst?: boolean
  ) => ReadonlyMap<string, AgentRuntimeObservation>;
  quotes: (now: number) => ReadonlyMap<string, Quote>;
  /** Synchronous analysis-cache projection only; status re-authenticates after its DB read. */
  chart?: (symbol: string, now: number) => PaperChartEvidence;
  analyst?: PaperAnalyst;
  disclosureSnapshot?: (now: number) => DisclosureSnapshot;
  refreshDisclosures?: () => Promise<void>;
  now?: () => number;
  after?: (fn: () => void, ms: number) => Timer;
  clear?: (handle: Timer) => void;
  runtimeId?: string;
  ruleset?: AgentSession["ruleset"];
  onError?: () => void;
};
type ReviewWork = {
  candidate: PaperAnalystCandidate;
  ruleStatus: Signal["status"];
  validUntil: number;
  dispatchFailed?: boolean;
};
type Worker = {
  id: string;
  timer?: Timer;
  controller: AbortController;
  requests: Map<string, ReviewWork>;
};

export function createAgentRuntime(deps: Dependencies) {
  const now = deps.now ?? Date.now;
  const runtimeId = deps.runtimeId ?? randomUUID();
  const workers = new Map<number, Worker>();
  const commandRevision = new Map<number, number>();
  const after = deps.after ?? ((fn, ms) => setTimeout(fn, ms).unref());
  const clear = deps.clear ?? clearTimeout;
  const analystConfigured = () =>
    deps.ruleset === STRATEGY_RULESET_VERSION_V2 &&
    Boolean(deps.analyst?.available());
  function disclosuresAt(ts: number): DisclosureSnapshot {
    try {
      return deps.disclosureSnapshot?.(ts) ?? DISCLOSURES_DISABLED;
    } catch {
      return {
        ...DISCLOSURES_DISABLED,
        status: "unavailable",
        detail: "The issuer context cache could not be read.",
      };
    }
  }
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
    worker.controller.abort();
    if (worker.timer !== undefined) clear(worker.timer);
  }
  function launch(user: AuthenticatedUser, run: AgentSession) {
    cancel(user.id);
    const worker: Worker = {
      id: run.id,
      controller: new AbortController(),
      requests: new Map(),
    };
    workers.set(user.id, worker);
    // Freeze analyst use for this local run. Loss of an expected client is a
    // failed review, not permission to switch a running session to rules-only.
    const analyst = analystConfigured() ? deps.analyst : undefined;
    function cachedReview(
      work: Pick<ReviewWork, "candidate" | "ruleStatus" | "dispatchFailed">
    ) {
      const { candidate, ruleStatus, dispatchFailed } = work;
      let receipt: PaperAnalystReceipt;
      try {
        receipt = dispatchFailed
          ? emptyPaperAnalystReceipt("error", candidate.completedAt)
          : analyst!.peek(run.id, candidate);
        if (
          receipt.status === "unavailable" ||
          receipt.completedAt !== candidate.completedAt
        )
          receipt = emptyPaperAnalystReceipt("error", candidate.completedAt);
      } catch {
        receipt = emptyPaperAnalystReceipt("error", candidate.completedAt);
      }
      return { ...receipt, reviewedRuleStatus: ruleStatus };
    }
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
            return { state, result: null };
          // Read the feed projection and cached reviews synchronously here.
          // Analyst requests are dispatched only after a successful commit.
          const seen = deps.observe(run.strategy, ts, Boolean(analyst));
          const observations = new Map<string, AgentObservation>();
          const settled = new Map<string, PaperAnalystReceipt>();
          const work: ReviewWork[] = [];
          if (analyst) {
            for (const [symbol, requested] of worker.requests) {
              const review = cachedReview(requested);
              if (
                review.status !== "pending" &&
                review.status !== "not-reviewed"
              )
                settled.set(symbol, review);
            }
            for (const [symbol, observation] of seen) {
              const candidate = observation.analystCandidate;
              const requested = worker.requests.get(symbol);
              observations.set(symbol, {
                ...observation,
                analyst:
                  candidate?.symbol === symbol &&
                  candidate.strategy === run.strategy
                    ? cachedReview({
                        candidate,
                        ruleStatus: observation.signal.status,
                        dispatchFailed:
                          requested?.dispatchFailed &&
                          requested.candidate.completedAt ===
                            candidate.completedAt &&
                          requested.candidate.streamEpoch ===
                            candidate.streamEpoch &&
                          requested.ruleStatus === observation.signal.status,
                      })
                    : emptyPaperAnalystReceipt("not-reviewed"),
              });
            }
          }
          const result = scanAgent(
            settleAgentAnalystAudit(state, run.id, settled),
            analyst ? observations : seen,
            ts,
            state.run.inputMode === "guarded" ? disclosuresAt(ts) : undefined
          );
          if (analyst) {
            for (const row of result.decisions) {
              const candidate = seen.get(row.symbol)?.analystCandidate;
              if (
                !candidate ||
                candidate.symbol !== row.symbol ||
                candidate.strategy !== run.strategy ||
                row.analyst?.status !== "pending" ||
                row.analyst.completedAt !== candidate.completedAt ||
                !row.ruleStatus ||
                row.barAt !== candidate.completedAt ||
                row.evidenceUntil === null ||
                (worker.requests.get(row.symbol)?.candidate.completedAt ?? 0) >=
                  candidate.completedAt
              )
                continue;
              work.push({
                candidate: withPaperAnalystBook(
                  candidate,
                  row.playbook?.checks
                ),
                ruleStatus: row.ruleStatus,
                validUntil: Math.min(
                  row.evidenceUntil,
                  candidate.facts.vixTradeAt + PAPER_LIMITS.maxQuoteAgeMs
                ),
              });
            }
          }
          return {
            state: result,
            result: { session: result.run!, work, settled },
          };
        });
        if (again && workers.get(user.id) === worker) {
          worker.timer = after(
            () => void cycle(),
            run.ruleset === STRATEGY_RULESET_VERSION_V2
              ? Math.max(
                  0,
                  Math.min(AGENT_LIMITS.scanMs, run.expiresAt - now())
                )
              : AGENT_LIMITS.scanMs
          );
          for (const symbol of again.settled.keys())
            worker.requests.delete(symbol);
          // No network while the transaction is open, no await before scheduling
          // the next heartbeat, and no work from an uncertain/failed commit.
          if (analyst && again.work.length) {
            const requestAt = now();
            if (
              !worker.controller.signal.aborted &&
              deps.ownerAllowed(user) &&
              deps.tokenConfigured() &&
              isAgentSessionCurrent(again.session, requestAt)
            )
              for (const item of again.work) {
                if (
                  requestAt >= item.validUntil ||
                  Math.floor(requestAt / 60_000) * 60_000 !==
                    item.candidate.completedAt
                )
                  continue;
                worker.requests.set(item.candidate.symbol, item);
                try {
                  analyst.request(
                    run.id,
                    item.candidate,
                    worker.controller.signal
                  );
                } catch {
                  // A synchronous transport setup failure cannot stop an exit or the worker.
                  item.dispatchFailed = true;
                }
              }
          }
          if (run.inputMode === "guarded") {
            // Refresh only after the locked cycle commits. Pending or failed HTTP
            // reads cannot delay the next scan, its warmup, or held-risk exits.
            void Promise.resolve()
              .then(() => {
                if (
                  workers.get(user.id) === worker &&
                  deps.ownerAllowed(user) &&
                  deps.tokenConfigured() &&
                  now() < run.expiresAt
                )
                  return deps.refreshDisclosures?.();
              })
              .catch(() => undefined);
          }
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
    if (!AGENT_INPUT_MODES.includes(input.inputMode))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Select an explicit paper input policy.",
      });
    // Old clients can omit the field, but every new v2 session has one frozen
    // equity. The independent chart-inspection query cannot change it.
    const entrySymbol = input.entrySymbol ?? AGENT_UNIVERSE[0].symbol;
    if (!AGENT_UNIVERSE.some(item => item.symbol === entrySymbol))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Select a supported paper cash equity.",
      });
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
          ...(deps.ruleset ? { ruleset: deps.ruleset } : {}),
          inputMode: input.inputMode,
          startedAt: ts,
          heartbeatAt: ts,
          expiresAt: agentSessionDeadline(ts, deps.ruleset),
          runtimeId,
        };
        const revision = state.revision + 1;
        return {
          state: {
            ...state,
            revision,
            run,
            ...(run.ruleset === STRATEGY_RULESET_VERSION_V2 && {
              bookSession: {
                id: run.id,
                startedAt: run.startedAt,
                expiresAt: run.expiresAt,
                pausedAt: null,
                inputMode: run.inputMode,
                entrySymbol,
              },
            }),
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
        const ts = now();
        const state = current ?? createAgentState(ts);
        const bookSession = state.bookSession;
        // Bump the revision even when idle so any in-flight stale Start remains invalid.
        const revision = state.revision + 1;
        return {
          state: {
            ...state,
            revision,
            paused: true,
            run: null,
            ...(bookSession &&
              bookSession.pausedAt === null &&
              state.run?.id === bookSession.id && {
                bookSession: {
                  ...bookSession,
                  pausedAt: Math.max(ts, bookSession.startedAt),
                },
              }),
          },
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
  async function activity(user: AuthenticatedUser): Promise<PaperActivity> {
    admit(user);
    const saved = await deps.store.read(user.id);
    admit(user);
    const serverAt = now();
    const run = saved?.run;
    let state: PaperActivity["state"];
    if (!deps.tokenConfigured()) state = "unconfigured";
    else if (saved?.paused) state = "paused";
    else if (!run) state = "idle";
    else if (serverAt >= run.expiresAt || !agentMarketWindow(serverAt))
      state = "expired";
    else if (
      run.runtimeId !== runtimeId ||
      workers.get(user.id)?.id !== run.id ||
      !isAgentSessionCurrent(run, serverAt)
    )
      state = "interrupted";
    else state = "working";
    // A read-only status question never opens a market socket or updates marks.
    return {
      serverAt,
      state,
      activeSessionId: state === "working" ? run!.id : null,
      bookSessionId: saved?.bookSession?.id ?? null,
      bookSession: saved?.bookSession ?? null,
      journal: saved?.journal ?? [],
    };
  }
  async function status(
    user: AuthenticatedUser,
    input?: { chartSymbol: string }
  ) {
    admit(user);
    if (
      input &&
      !AGENT_UNIVERSE.some(item => item.symbol === input.chartSymbol)
    )
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Select a supported paper cash equity.",
      });
    const saved = await deps.store.read(user.id);
    admit(user);
    const ts = now();
    const state = saved ?? createAgentState(ts);
    const tokenConfigured = deps.tokenConfigured();
    const marketWindow = agentMarketWindow(ts);
    const oldRun = state.run;
    // A saved lease reserves admission, but only this process can report its worker active.
    // Do not release another process's lease or resume it from a status read.
    const localWorkerAttached =
      oldRun?.runtimeId === runtimeId && workers.get(user.id)?.id === oldRun.id;
    const active = Boolean(
      tokenConfigured &&
        oldRun &&
        !state.paused &&
        localWorkerAttached &&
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
        oldRun.ruleset === STRATEGY_RULESET_VERSION_V2 &&
        ts < oldRun.expiresAt &&
        (!localWorkerAttached ||
          ts - oldRun.heartbeatAt >= agentHeartbeatLimit(oldRun))
          ? "Interrupted: the paper worker lost its heartbeat or its process. No new paper fills can run."
          : "The run ended, lost its heartbeat, or is no longer attached to this process. Review the journal before starting again.";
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
      tokenConfigured && marketWindow
        ? deps.quotes(ts)
        : new Map<string, Quote>();
    const books = AGENT_UNIVERSE.map(({ symbol }) => ({
      symbol,
      quote: quotes.get(symbol),
    }));
    const eligibleBooks = books.filter(
      ({ symbol, quote }) => validatePaperQuote(symbol, quote, ts) === null
    );
    const marketEvidence = {
      state: !tokenConfigured
        ? ("unconfigured" as const)
        : !marketWindow || books.every(({ quote }) => quote?.state === "closed")
          ? ("closed" as const)
          : eligibleBooks.length
            ? ("qualified" as const)
            : ("awaiting" as const),
      count: eligibleBooks.length,
      // Earliest expiry keeps the displayed count conservative until the next receipt.
      validUntil: eligibleBooks.length
        ? Math.min(
            ...eligibleBooks.map(
              ({ quote }) => quote!.exchangeAt! + PAPER_LIMITS.maxQuoteAgeMs
            )
          )
        : null,
    };
    const { overview: paper } = evaluatePaperOverview(
      state.book,
      symbol => quotes.get(symbol),
      ts,
      [],
      deps.ruleset === STRATEGY_RULESET_VERSION_V2
        ? DATED_PAPER_DELIVERY
        : undefined
    );
    paper.paused = state.paused;
    // Day locks are persisted by the worker, not by opening or refreshing this page.
    paper.dayLocked = state.book.dayKey === istDate(ts) && state.book.dayLocked;
    const session: AgentSession | null = oldRun
      ? {
          id: oldRun.id,
          strategy: oldRun.strategy,
          ruleset: oldRun.ruleset,
          inputMode: oldRun.inputMode,
          startedAt: oldRun.startedAt,
          expiresAt: oldRun.expiresAt,
          heartbeatAt: oldRun.heartbeatAt,
        }
      : null;
    const bookSession = state.bookSession ?? null;
    return {
      ownerId: user.id,
      serverAt: ts,
      revision: state.revision,
      // A row created by Pause alone is not evidence of a prior paper session.
      // Be conservative for old, empty records: never surface seed balances as history.
      hasSessionHistory: Boolean(
        saved &&
          (oldRun ||
            state.portfolioStrategy ||
            state.journal.length ||
            state.decisions.length ||
            Object.keys(state.book.positions).length ||
            Object.keys(state.lastBarAt).length ||
            state.counts.buys ||
            state.counts.sells ||
            state.counts.blocked)
      ),
      status,
      detail,
      tokenConfigured,
      marketWindow,
      marketEvidence,
      chart:
        input && tokenConfigured && marketWindow && (!oldRun || active)
          ? (deps.chart?.(input.chartSymbol, ts) ?? null)
          : null,
      ruleset: deps.ruleset ?? null,
      analystConfigured: analystConfigured(),
      disclosures: summarizeDisclosures(disclosuresAt(ts), ts),
      session,
      bookSession,
      bookSummary: summarizeTraderSession(bookSession, state.journal, ts),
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
  return { start, pause, status, activity };
}
