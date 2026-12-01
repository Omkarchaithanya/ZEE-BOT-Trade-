import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import {
  SHADOW_FRAME_PAGE,
  SHADOW_HEARTBEAT_MS,
  SHADOW_RECENT_RUNS,
  SHADOW_SCAN_MS,
  type ShadowRun,
} from "../../shared/lensShadow";
import type { AuthenticatedUser } from "../_core/sdk";
import type { ShadowFrame, ShadowInput, ShadowStoredRun } from "./shadowEngine";
import { createShadowRuntime } from "./shadowRuntime";
import {
  EMPTY_SHADOW_CONTROL,
  type ShadowControl,
  type ShadowMutation,
  type ShadowStore,
} from "./shadowStore";

function isolatedHarness() {
  const accounts = new Map<number, ShadowControl>();
  const rows = new Map<string, ShadowStoredRun>();
  const journal = new Map<string, ShadowFrame[]>();
  const key = (ownerId: number, runId: string) => `${ownerId}:${runId}`;
  const ownerRuns = (ownerId: number) =>
    [...rows.entries()]
      .filter(([id]) => id.startsWith(`${ownerId}:`))
      .map(([, row]) => row.run)
      .sort((a, b) => b.startedAt - a.startedAt || b.id.localeCompare(a.id));
  let last = Promise.resolve<unknown>(undefined);
  let fail = false;
  const store: ShadowStore = {
    async status(ownerId) {
      if (fail) throw new Error("driver payload must not be echoed");
      const control = accounts.get(ownerId) ?? EMPTY_SHADOW_CONTROL;
      const active = control.activeRunId
        ? (rows.get(key(ownerId, control.activeRunId))?.run ?? null)
        : null;
      const recent = ownerRuns(ownerId).slice(0, SHADOW_RECENT_RUNS + 1);
      return structuredClone({ control, active, recent });
    },
    async older(ownerId, beforeRunId) {
      const runs = ownerRuns(ownerId);
      const at = runs.findIndex(run => run.id === beforeRunId);
      return at < 0
        ? undefined
        : structuredClone(runs.slice(at + 1, at + 1 + SHADOW_RECENT_RUNS + 1));
    },
    mutate<T>(
      ownerId: number,
      create: boolean,
      apply: (
        control: ShadowControl,
        current: ShadowStoredRun | undefined
      ) => ShadowMutation<T>
    ) {
      const task = last.then(() => {
        if (fail) throw new Error("driver payload must not be echoed");
        const control = accounts.get(ownerId) ?? EMPTY_SHADOW_CONTROL;
        const current = control.activeRunId
          ? rows.get(key(ownerId, control.activeRunId))
          : undefined;
        const change = apply(
          structuredClone(control),
          structuredClone(current)
        );
        if (create && !accounts.has(ownerId))
          accounts.set(ownerId, { ...control });
        if (change.control)
          accounts.set(ownerId, structuredClone(change.control));
        if (change.current)
          rows.set(
            key(ownerId, change.current.run.id),
            structuredClone(change.current)
          );
        if (change.next)
          rows.set(
            key(ownerId, change.next.run.id),
            structuredClone(change.next)
          );
        if (change.frame && change.current) {
          const id = key(ownerId, change.current.run.id);
          journal.set(id, [
            ...(journal.get(id) ?? []),
            structuredClone(change.frame),
          ]);
        }
        return change.result;
      });
      last = task.catch(() => undefined);
      return task;
    },
    async get(ownerId, runId) {
      return structuredClone(rows.get(key(ownerId, runId)));
    },
    async receipts(ownerId, runId, before) {
      return (journal.get(key(ownerId, runId)) ?? [])
        .map(frame => frame.output.receipt)
        .filter(entry => entry.sequence < before)
        .reverse()
        .slice(0, SHADOW_FRAME_PAGE + 1);
    },
    async inspect(ownerId, runId, sequence) {
      return journal.get(key(ownerId, runId))?.[sequence - 1];
    },
    async *replay(ownerId, runId) {
      yield* structuredClone(journal.get(key(ownerId, runId)) ?? []);
    },
  };
  return {
    store,
    journal,
    failNextWrites: (value: boolean) => {
      fail = value;
    },
  };
}
const owner = (id: number) =>
  ({
    id,
    isCron: false,
    email: "fixture-owner@example.invalid",
  }) as AuthenticatedUser;
const start = {
  strategy: "trend",
  expectedRevision: 0,
  attested: true,
} as const;
function setup() {
  const harness = isolatedHarness();
  let permitted = true;
  let feed = true;
  const observe = vi.fn(
    (strategy: ShadowRun["strategy"], at: number): ShadowInput => ({
      at,
      observations: AGENT_UNIVERSE.map(({ key, symbol }) => ({
        symbol,
        instrumentKey: key,
        marketState: "disconnected",
        streamEpoch: null,
        quote: null,
        signal: {
          strategy,
          status: "unavailable",
          rule: "No fixture quotes",
          reason: "Offline test",
          asOf: null,
        },
        meanRangeBps: null,
        confirmedAt: null,
        contiguousBars: 0,
        indicators: null,
        completedBar: null,
      })),
      disclosures: {
        status: "not-configured",
        fetchedAt: null,
        validUntil: null,
        attemptedAt: null,
        items: [],
      },
    })
  );
  const checkFilingSource = vi.fn(async () => {});
  const onError = vi.fn();
  const make = () =>
    createShadowRuntime({
      store: harness.store,
      ownerAllowed: user => !user.isCron && user.email === owner(0).email,
      feedConfigured: () => feed,
      capturePermitted: () => permitted,
      observe,
      onError,
      checkFilingSource,
    });
  return {
    ...harness,
    runtime: make(),
    make,
    observe,
    onError,
    checkFilingSource,
    setPermission: (v: boolean) => {
      permitted = v;
    },
    setFeed: (v: boolean) => {
      feed = v;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T10:00:00+05:30"));
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("owner-gated shadow runtime and revision fence", () => {
  it("makes status passive and requires configuration, permission and a current weekday cash window", async () => {
    const x = setup();
    const u = owner(1);
    expect(await x.runtime.status(u)).toMatchObject({
      active: null,
      revision: 0,
      storageReady: true,
    });
    expect(x.observe).not.toHaveBeenCalled();
    expect(x.checkFilingSource).not.toHaveBeenCalled();
    x.setPermission(false);
    await expect(x.runtime.start(u, start)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    x.setPermission(true);
    x.setFeed(false);
    await expect(x.runtime.start(u, start)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    x.setFeed(true);
    vi.setSystemTime(new Date("2026-12-01T15:15:00+05:30"));
    await expect(x.runtime.start(u, start)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(
      x.runtime.status({ ...u, isCron: true })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("fences parallel starts and confirms Stop by a newer durable receipt; replay remains offline", async () => {
    const x = setup();
    const u = owner(1);
    const both = await Promise.allSettled([
      x.runtime.start(u, start),
      x.make().start(u, start),
    ]);
    expect(both.map(row => row.status)).toEqual(["fulfilled", "rejected"]);
    const ack = await x.runtime.status(u);
    expect(ack).toMatchObject({
      ownerId: 1,
      revision: 1,
      active: { sequence: 0 },
    });
    const runId = ack.active!.id;
    await vi.advanceTimersByTimeAsync(SHADOW_SCAN_MS);
    expect(await x.runtime.session(u, runId)).toMatchObject({
      run: { sequence: 2 },
      report: { scans: 2, quoteAgeSamples: 0 },
    });
    await expect(x.runtime.replay(u, runId)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(await x.make().stop(u, 1)).toMatchObject({
      revision: 2,
      active: null,
    });
    await vi.advanceTimersByTimeAsync(SHADOW_SCAN_MS * 2);
    expect(x.journal.get(`1:${runId}`)).toHaveLength(2);
    x.setFeed(false);
    const checks = x.checkFilingSource.mock.calls.length;
    expect(await x.runtime.replay(u, runId)).toMatchObject({
      status: "match",
      checkedFrames: 2,
    });
    expect(x.checkFilingSource).toHaveBeenCalledTimes(checks);
    expect(await x.runtime.session(u, runId)).toMatchObject({
      run: { state: "stopped" },
    });
  });

  it("uses an explicit Stop with no capture to invalidate an uncertain stale Start", async () => {
    const { runtime, observe } = setup();
    const u = owner(1);
    expect(await runtime.stop(u, 0)).toMatchObject({
      ownerId: 1,
      active: null,
      revision: 1,
    });
    await expect(runtime.start(u, start)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await vi.advanceTimersByTimeAsync(SHADOW_SCAN_MS * 3);
    expect(observe).not.toHaveBeenCalled();
  });

  it("retains past receipts after losing a worker, without silently replaying or rearming", async () => {
    const x = setup();
    const u = owner(1);
    const { active } = await x.runtime.start(u, start);
    await vi.advanceTimersByTimeAsync(0);
    expect(x.observe).toHaveBeenCalledTimes(1);
    const restartAt = Date.now();
    vi.clearAllTimers(); // Model a process exit, leaving only already committed rows.
    vi.setSystemTime(restartAt);
    const restarted = x.make();
    expect(await restarted.status(u)).toMatchObject({
      active: { id: active.id },
    });
    await vi.advanceTimersByTimeAsync(SHADOW_HEARTBEAT_MS);
    expect(await restarted.status(u)).toMatchObject({
      active: null,
      recent: [{ id: active.id, state: "interrupted", reason: "worker-lost" }],
    });
    expect(x.observe).toHaveBeenCalledTimes(1);
    expect(await restarted.replay(u, active.id)).toMatchObject({
      status: "match",
      checkedFrames: 1,
    });
    expect(await restarted.status(u)).toMatchObject({
      active: null,
      revision: 2,
    });
  });

  it("never retries an uncertain persistence failure and masks storage details", async () => {
    const x = setup();
    const u = owner(1);
    const { active } = await x.runtime.start(u, start);
    await vi.advanceTimersByTimeAsync(0);
    x.failNextWrites(true);
    await vi.advanceTimersByTimeAsync(SHADOW_SCAN_MS);
    expect(x.onError).toHaveBeenCalledTimes(1);
    expect(await x.runtime.status(u)).toMatchObject({
      storageReady: false,
      active: null,
      recent: [],
    });
    await expect(x.runtime.stop(u, 1)).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: expect.not.stringContaining("driver payload"),
    });
    x.failNextWrites(false);
    await vi.advanceTimersByTimeAsync(SHADOW_HEARTBEAT_MS);
    expect(x.journal.get(`1:${active.id}`)).toHaveLength(1);
    expect(await x.runtime.session(u, active.id)).toMatchObject({
      run: { state: "interrupted", reason: "worker-lost" },
    });
  });

  it("masks another owner’s run and archive data after permission is disabled, with an exclusive cursor", async () => {
    const x = setup();
    const u = owner(1);
    const { active } = await x.runtime.start(u, start);
    await vi.advanceTimersByTimeAsync(SHADOW_SCAN_MS * (SHADOW_FRAME_PAGE + 1));
    const page = await x.runtime.frames(u, active.id);
    expect(page.frames).toHaveLength(SHADOW_FRAME_PAGE);
    expect(page.nextBefore).toBe(3);
    expect(
      (await x.runtime.frames(u, active.id, page.nextBefore!)).frames.map(
        row => row.sequence
      )
    ).toEqual([2, 1]);
    expect(await x.runtime.inspect(u, active.id, 1)).toMatchObject({
      ownerId: 1,
      runId: active.id,
    });
    await expect(x.runtime.session(owner(2), active.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      x.runtime.inspect(owner(2), active.id, 1)
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    x.setPermission(false);
    await expect(x.runtime.inspect(u, active.id, 1)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(await x.runtime.status(u)).toMatchObject({
      active: null,
      recent: [],
      capturePermitted: false,
    });
    await vi.advanceTimersByTimeAsync(SHADOW_SCAN_MS);
    expect(await x.runtime.status(u)).toMatchObject({
      revision: 2,
      active: null,
    });
  });

  it("discovers the first capture after 24 newer sessions, with an owner-scoped older cursor", async () => {
    const { runtime } = setup();
    const u = owner(1);
    let oldest: string | undefined;
    for (let i = 0; i < SHADOW_RECENT_RUNS + 1; i++) {
      const opened = await runtime.start(u, {
        ...start,
        expectedRevision: i * 2,
      });
      oldest ??= opened.active.id;
      await runtime.stop(u, opened.revision);
      vi.setSystemTime(Date.now() + 1_000);
    }
    const status = await runtime.status(u);
    expect(status.recent).toHaveLength(SHADOW_RECENT_RUNS);
    expect(status.recent.some(run => run.id === oldest)).toBe(false);
    expect(await runtime.older(u, status.nextBeforeRunId!)).toMatchObject({
      ownerId: 1,
      runs: [{ id: oldest }],
      nextBeforeRunId: null,
    });
    await expect(
      runtime.older(owner(2), status.nextBeforeRunId!)
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
