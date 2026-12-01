import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import {
  agentMarketWindow,
  agentSessionDeadline,
} from "../../shared/lensAgent";
import {
  SHADOW_FRAME_PAGE,
  SHADOW_HEARTBEAT_MS,
  SHADOW_MAX_FRAMES,
  SHADOW_RECENT_RUNS,
  SHADOW_SCAN_MS,
  type ShadowFramePage,
  type ShadowInspection,
  type ShadowReplay,
  type ShadowRun,
  type ShadowRunPage,
  type ShadowSessionDetail,
  type ShadowStatus,
  type ShadowStopReason,
} from "../../shared/lensShadow";
import type { StrategyId } from "../../shared/lensStrategy";
import type { AuthenticatedUser } from "../_core/sdk";
import {
  closeShadow,
  initializeShadow,
  replayShadow,
  SHADOW_VERSIONS,
  stepShadow,
  type ShadowInput,
  type ShadowStoredRun,
} from "./shadowEngine";
import type { ShadowControl, ShadowStore } from "./shadowStore";

type StartInput = {
  strategy: StrategyId;
  expectedRevision: number;
  attested: true;
};
type Writer = {
  runtime: string;
  run: ShadowRun;
  revision: number;
  user: AuthenticatedUser;
  timer?: ReturnType<typeof setTimeout>;
};
type Options = {
  store: ShadowStore;
  ownerAllowed: (user: AuthenticatedUser) => boolean;
  feedConfigured: () => boolean;
  capturePermitted: () => boolean;
  observe: (strategy: StrategyId, at: number) => ShadowInput;
  checkFilingSource?: () => Promise<unknown>;
  onError?: () => void;
  clock?: () => number;
};

function unavailable() {
  return new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message:
      "Shadow storage is unavailable or the outcome is uncertain. Refresh the private desk before taking another action.",
  });
}
function missing() {
  return new TRPCError({
    code: "NOT_FOUND",
    message: "No retained shadow receipt matches this run or frame.",
  });
}
function conflict() {
  return new TRPCError({
    code: "CONFLICT",
    message:
      "The capture state changed or another capture is still active. Refresh before trying again.",
  });
}
async function protect<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw error instanceof TRPCError ? error : unavailable();
  }
}

/** The owner's arm permits only read-only data capture and bounded simulation. No boot/resume path. */
export function createShadowRuntime(opts: Options) {
  const now = opts.clock ?? Date.now;
  const writers = new Map<number, Writer>();
  const replaying = new Set<number>();
  const replayAfter = new Map<number, number>();
  const allowed = (user: AuthenticatedUser) => {
    if (!opts.ownerAllowed(user))
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "A configured private owner session is required.",
      });
  };
  const archive = (user: AuthenticatedUser) => {
    allowed(user);
    if (!opts.capturePermitted())
      throw new TRPCError({
        code: "FORBIDDEN",
        message:
          "Private evidence retention and review are disabled in this environment.",
      });
  };
  const checkRevision = (control: ShadowControl, expected: number) => {
    if (control.revision !== expected || !Number.isSafeInteger(expected + 1))
      throw conflict();
  };
  function expiry(run: ShadowRun, at: number): ShadowStopReason {
    const last = run.lastFrameAt ?? run.startedAt;
    if (!Number.isSafeInteger(at) || at < last) return "clock";
    if (at >= run.expiresAt || !agentMarketWindow(at)) return "deadline";
    if (at - last >= SHADOW_HEARTBEAT_MS) return "worker-lost";
    if (run.sequence >= SHADOW_MAX_FRAMES) return "frame-limit";
    return null;
  }
  const close = (
    current: ShadowStoredRun,
    at: number,
    reason: Exclude<ShadowStopReason, null>
  ) => ({
    ...current,
    run: closeShadow(
      current.run,
      reason === "deadline"
        ? current.run.expiresAt
        : Math.max(current.run.lastFrameAt ?? current.run.startedAt, at),
      reason
    ),
  });

  function retire(writer: Writer) {
    if (writer.timer) clearTimeout(writer.timer);
    if (writers.get(writer.user.id) === writer) writers.delete(writer.user.id);
  }
  function schedule(writer: Writer, ms: number) {
    if (writers.get(writer.user.id) !== writer) return;
    writer.timer = setTimeout(() => {
      void tick(writer);
    }, ms);
    writer.timer.unref?.();
  }
  async function tick(writer: Writer) {
    if (writers.get(writer.user.id) !== writer) return;
    const user = writer.user;
    const sampledAt = now();
    const blocked = () =>
      !opts.ownerAllowed(user) ||
      !opts.capturePermitted() ||
      !opts.feedConfigured();
    try {
      let initialReason: ShadowStopReason = expiry(writer.run, sampledAt);
      if (!initialReason && blocked()) initialReason = "data-disabled";
      const input = initialReason
        ? undefined
        : opts.observe(writer.run.strategy, sampledAt);
      const resultingRun = await opts.store.mutate<ShadowRun | null>(
        user.id,
        false,
        (control, current) => {
          if (
            !current ||
            current.writer !== writer.runtime ||
            current.run.id !== writer.run.id ||
            current.run.state !== "running" ||
            current.run.sequence !== writer.run.sequence ||
            control.revision !== writer.revision ||
            writers.get(user.id) !== writer
          )
            return { result: null };
          const at = now();
          const reason =
            initialReason ??
            (at < sampledAt ||
            (current.run.lastFrameAt !== null &&
              sampledAt <= current.run.lastFrameAt)
              ? "clock"
              : null) ??
            expiry(current.run, at) ??
            (blocked() ? "data-disabled" : null);
          if (reason || !input)
            return {
              result: null,
              current: close(current, at, reason ?? "worker-lost"),
              control: { revision: control.revision + 1, activeRunId: null },
            };
          const { progress, frame } = stepShadow(current.progress, input);
          const run = {
            ...current.run,
            lastFrameAt: input.at,
            sequence: frame.output.receipt.sequence,
          };
          return { result: run, current: { ...current, progress, run }, frame };
        }
      );
      if (!resultingRun) {
        retire(writer);
        return;
      }
      writer.run = resultingRun;
      if (writers.get(user.id) === writer && !blocked())
        void opts.checkFilingSource?.().catch(() => undefined);
      schedule(writer, Math.max(1, SHADOW_SCAN_MS - (now() - sampledAt)));
    } catch {
      // Never retry an uncertain write. The last durable heartbeat bounds the lease.
      retire(writer);
      opts.onError?.();
    }
  }

  async function status(user: AuthenticatedUser): Promise<ShadowStatus> {
    allowed(user);
    let saved: Awaited<ReturnType<ShadowStore["status"]>> | undefined;
    try {
      saved = await opts.store.status(user.id);
    } catch {
      /* readiness only; never expose driver data */
    }
    const serverAt = now();
    const feedConfigured = opts.feedConfigured();
    const capturePermitted = opts.capturePermitted();
    const active = saved?.active;
    const reason = active ? expiry(active, serverAt) : null;
    const current = active?.state === "running" && !reason ? active : null;
    const visible = capturePermitted
      ? (saved?.recent.slice(0, SHADOW_RECENT_RUNS) ?? [])
      : [];
    const recent = visible.filter(run => run.id !== active?.id);
    const nextBeforeRunId =
      capturePermitted && (saved?.recent.length ?? 0) > SHADOW_RECENT_RUNS
        ? visible.at(-1)!.id
        : null;
    if (active && reason && capturePermitted)
      recent.unshift(
        closeShadow(
          active,
          reason === "deadline"
            ? active.expiresAt
            : Math.max(active.lastFrameAt ?? active.startedAt, serverAt),
          reason
        )
      );
    return {
      ownerId: user.id,
      serverAt,
      revision: saved?.control.revision ?? 0,
      storageReady: Boolean(saved),
      feedConfigured,
      capturePermitted,
      cashWindow: agentMarketWindow(serverAt),
      active: capturePermitted ? current : null,
      recent,
      nextBeforeRunId,
    };
  }

  async function start(user: AuthenticatedUser, input: StartInput) {
    archive(user);
    const runtime = randomUUID();
    const started = await protect(() =>
      opts.store.mutate(user.id, true, (control, current) => {
        allowed(user);
        checkRevision(control, input.expectedRevision);
        const at = now();
        if (
          !input.attested ||
          !opts.feedConfigured() ||
          !opts.capturePermitted() ||
          !agentMarketWindow(at) ||
          agentSessionDeadline(at) <= at
        )
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message:
              "Capture requires permitted retention, a configured read-only feed, and the regular NSE cash window.",
          });
        const stale = current ? expiry(current.run, at) : null;
        if (current && !stale) throw conflict();
        const run: ShadowRun = {
          id: randomUUID(),
          strategy: input.strategy,
          state: "running",
          reason: null,
          startedAt: at,
          expiresAt: agentSessionDeadline(at),
          endedAt: null,
          lastFrameAt: null,
          sequence: 0,
          ...SHADOW_VERSIONS,
        };
        const next = { run, progress: initializeShadow(run), writer: runtime };
        const revision = control.revision + 1;
        return {
          result: { run, revision },
          next,
          current: current && stale ? close(current, at, stale) : undefined,
          control: { revision, activeRunId: run.id },
        };
      })
    );
    const prior = writers.get(user.id);
    if (prior) retire(prior);
    const writer = { ...started, user, runtime };
    writers.set(user.id, writer);
    schedule(writer, 0);
    return {
      ownerId: user.id,
      serverAt: now(),
      active: started.run,
      revision: started.revision,
    };
  }

  async function stop(user: AuthenticatedUser, expectedRevision: number) {
    allowed(user);
    const ownWriter = writers.get(user.id);
    let receipt;
    try {
      receipt = await protect(() =>
        opts.store.mutate(user.id, true, (control, current) => {
          allowed(user);
          checkRevision(control, expectedRevision);
          const at = now();
          const revision = control.revision + 1;
          return {
            result: { ownerId: user.id, serverAt: at, active: null, revision },
            current: current
              ? close(current, at, expiry(current.run, at) ?? "owner")
              : undefined,
            control: { revision, activeRunId: null },
          };
        })
      );
    } catch (error) {
      if (
        (error as TRPCError).code === "INTERNAL_SERVER_ERROR" &&
        ownWriter?.revision === expectedRevision
      )
        retire(ownWriter);
      throw error;
    }
    if (ownWriter && ownWriter.revision <= expectedRevision) retire(ownWriter);
    return receipt;
  }

  async function requireRun(user: AuthenticatedUser, id: string) {
    archive(user);
    const row = await protect(() => opts.store.get(user.id, id));
    archive(user);
    if (!row) throw missing();
    return row;
  }
  function archivedRun(row: ShadowStoredRun) {
    if (row.run.state !== "running") return row.run;
    const at = now();
    const reason = expiry(row.run, at);
    return reason ? close(row, at, reason).run : row.run;
  }
  async function session(
    user: AuthenticatedUser,
    runId: string
  ): Promise<ShadowSessionDetail> {
    const row = await requireRun(user, runId);
    return {
      ownerId: user.id,
      run: archivedRun(row),
      report: row.progress.report,
    };
  }
  async function older(
    user: AuthenticatedUser,
    beforeRunId: string
  ): Promise<ShadowRunPage> {
    archive(user);
    const rows = await protect(() => opts.store.older(user.id, beforeRunId));
    archive(user);
    if (!rows) throw missing();
    const page = rows.slice(0, SHADOW_RECENT_RUNS);
    return {
      ownerId: user.id,
      beforeRunId,
      runs: page,
      nextBeforeRunId:
        rows.length > SHADOW_RECENT_RUNS ? page.at(-1)!.id : null,
    };
  }
  async function frames(
    user: AuthenticatedUser,
    runId: string,
    before?: number
  ): Promise<ShadowFramePage> {
    await requireRun(user, runId);
    const page = await protect(() =>
      opts.store.receipts(user.id, runId, before ?? SHADOW_MAX_FRAMES + 1)
    );
    archive(user);
    const frames = page.slice(0, SHADOW_FRAME_PAGE);
    return {
      ownerId: user.id,
      runId,
      frames,
      nextBefore:
        page.length > SHADOW_FRAME_PAGE ? frames.at(-1)!.sequence : null,
    };
  }
  async function inspect(
    user: AuthenticatedUser,
    runId: string,
    sequence: number
  ): Promise<ShadowInspection> {
    await requireRun(user, runId);
    const row = await protect(() =>
      opts.store.inspect(user.id, runId, sequence)
    );
    archive(user);
    if (!row) throw missing();
    return { ownerId: user.id, runId, ...row.output };
  }
  async function replay(
    user: AuthenticatedUser,
    runId: string
  ): Promise<ShadowReplay> {
    let row = await requireRun(user, runId);
    const at = now();
    if (archivedRun(row).state === "running") throw conflict();
    if (replaying.has(user.id) || (replayAfter.get(user.id) ?? 0) > at)
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "Wait before starting another replay.",
      });
    replaying.add(user.id);
    replayAfter.set(user.id, at + 10_000);
    try {
      if (row.run.state === "running") {
        await protect(() =>
          opts.store.mutate(user.id, false, (control, current) => {
            archive(user);
            if (!current || current.run.id !== runId)
              return { result: undefined };
            const at = now();
            const reason = expiry(current.run, at);
            if (!reason) throw conflict();
            return {
              result: undefined,
              current: close(current, at, reason),
              control: { revision: control.revision + 1, activeRunId: null },
            };
          })
        );
        row = await requireRun(user, runId);
        if (row.run.state === "running") throw conflict();
      }
      const result = await protect(() =>
        replayShadow(row.run, opts.store.replay(user.id, runId), row.progress)
      );
      archive(user);
      return { ownerId: user.id, ...result };
    } finally {
      replaying.delete(user.id);
    }
  }

  return { status, start, stop, session, older, frames, inspect, replay };
}
