import { describe, expect, it, vi } from "vitest";
import type { AgentLedgerState } from "../../drizzle/schema";
import { AGENT_LIMITS } from "../../shared/lensAgent";
import type { AuthenticatedUser } from "../_core/sdk";
import { createAgentRuntime, type AgentStore } from "./agent";
import { createAgentState } from "./agentEngine";

const active = Date.parse("2026-11-30T04:29:58Z");
const owner: AuthenticatedUser = {
  id: 10,
  email: "owner@example.invalid",
  openId: "owner-fixture",
  name: null,
  role: "user",
  loginMethod: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  lastSignedIn: new Date(0),
  isCron: false,
};
const tick = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

function harness() {
  let clock = active;
  let saved: AgentLedgerState | undefined;
  let token = true;
  let auth = true;
  let fail = false;
  let pending: Promise<unknown> = Promise.resolve();
  let holdReply: Promise<void> | undefined;
  const timers = new Map<number, { fn: () => void; delay: number }>();
  let next = 1;
  const after = (fn: () => void, delay: number) => {
    const id = next++;
    timers.set(id, { fn, delay });
    return id as unknown as ReturnType<typeof setTimeout>;
  };
  const clear = (id: ReturnType<typeof setTimeout>) =>
    timers.delete(id as unknown as number);
  const store: AgentStore = {
    read: vi.fn(async () => (saved ? structuredClone(saved) : undefined)),
    update<R>(
      _owner: number,
      _create: boolean,
      apply: (state: AgentLedgerState | undefined) => {
        state: AgentLedgerState | undefined;
        result: R;
      }
    ) {
      const responseGate = holdReply;
      holdReply = undefined;
      const command = pending.then(() => {
        if (fail) throw new Error("fixture unavailable");
        const changed = apply(saved ? structuredClone(saved) : undefined);
        saved = changed.state ? structuredClone(changed.state) : undefined;
        return changed.result;
      });
      pending = command.catch(() => {});
      return responseGate
        ? command.then(async result => {
            await responseGate;
            return result;
          })
        : command;
    },
  };
  const observe = vi.fn(
    (strategy: "trend" | "breakout" | "reversion", now: number) =>
      new Map([
        [
          "RELIANCE",
          {
            quote: {
              symbol: "RELIANCE",
              state: "live" as const,
              price: 100,
              previousClose: 90,
              exchangeAt: now - 50,
              providerAt: now - 40,
              receivedAt: now - 20,
              volume: 1000,
              depth: [{ bid: 100, ask: 100.1, bidQty: 1000, askQty: 1000 }],
              spreadBps: 10,
            },
            signal: {
              strategy,
              status: "enter" as const,
              rule: "test",
              reason: "test-only",
              asOf: Math.floor(now / 60_000) * 60_000,
            },
            meanRangeBps: 40,
            confirmedAt: Math.floor(now / 60_000) * 60_000,
          },
        ],
      ])
  );
  const onError = vi.fn();
  const deps = {
    store,
    now: () => clock,
    tokenConfigured: () => token,
    ownerAllowed: (u: AuthenticatedUser) =>
      auth && u.id === owner.id && !u.isCron,
    after,
    clear,
    observe,
    quotes: () => new Map(),
    onError,
  };
  return {
    runtime: createAgentRuntime({ ...deps, runtimeId: "first" }),
    restarted: () => createAgentRuntime({ ...deps, runtimeId: "replacement" }),
    seed: (state: AgentLedgerState) => {
      saved = structuredClone(state);
    },
    holdNextReply: (gate: Promise<void>) => {
      holdReply = gate;
    },
    advance: (ms: number) => {
      clock += ms;
    },
    setToken: (next: boolean) => {
      token = next;
    },
    setOwner: (next: boolean) => {
      auth = next;
    },
    setFailure: () => {
      fail = true;
    },
    timers,
    observe,
    onError,
    store,
    async run(ms?: number) {
      const first = timers.entries().next().value;
      if (!first) return;
      const [id, { delay, fn }] = first;
      timers.delete(id);
      clock += ms ?? delay;
      fn();
      await tick();
    },
  };
}

const input = { strategy: "trend" as const, expectedRevision: 0 };

describe("autonomous paper worker", () => {
  it("never starts on status, missing token, after the cash window or under a different owner", async () => {
    const h = harness();
    h.setToken(false);
    expect(await h.runtime.status(owner)).toMatchObject({
      status: "setup",
      session: null,
      revision: 0,
    });
    expect(h.observe).not.toHaveBeenCalled();
    await expect(h.runtime.start(owner, input)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(
      h.runtime.pause({ ...owner, isCron: true })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(h.runtime.status({ ...owner, id: 11 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    h.setToken(true);
    h.advance(6 * 60 * 60_000);
    await expect(h.runtime.start(owner, input)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(h.timers.size).toBe(0);
  });

  it("continues while navigation is absent, records one paper entry, and pauses without liquidating", async () => {
    const h = harness();
    await expect(h.runtime.start(owner, input)).resolves.toMatchObject({
      revision: 1,
    });
    expect(h.timers.size).toBe(1);
    await h.run();
    expect(h.observe).toHaveBeenCalledTimes(1);
    await h.run();
    let current = await h.runtime.status(owner);
    expect(current).toMatchObject({
      status: "scanning",
      lockedStrategy: "trend",
      counts: { buys: 1 },
    });
    expect(current.paper.positions).toHaveLength(1);
    await h.run();
    expect((await h.runtime.status(owner)).counts.buys).toBe(1);
    await expect(h.runtime.pause(owner)).resolves.toMatchObject({
      revision: 2,
    });
    expect(h.timers.size).toBe(0);
    current = await h.runtime.status(owner);
    expect(current).toMatchObject({
      status: "paused",
      session: null,
      lockedStrategy: "trend",
    });
    expect(current.paper.positions).toHaveLength(1);
    await expect(
      h.runtime.start(owner, { strategy: "breakout", expectedRevision: 2 })
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("serializes competing starts, and rejects an older Start after a newer pause", async () => {
    const h = harness();
    const outcomes = await Promise.allSettled([
      h.runtime.start(owner, input),
      h.runtime.start(owner, input),
    ]);
    expect(outcomes.map(r => r.status)).toEqual(["fulfilled", "rejected"]);
    await h.runtime.pause(owner);
    await expect(
      h.runtime.start(owner, { ...input, expectedRevision: 1 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.timers.size).toBe(0);
  });

  it("does not let a delayed committed Start response replace a newer run", async () => {
    const h = harness();
    let release!: () => void;
    h.holdNextReply(
      new Promise<void>(resolve => {
        release = resolve;
      })
    );
    const first = h.runtime.start(owner, input);
    await tick();
    await h.runtime.pause(owner);
    await h.runtime.start(owner, { ...input, expectedRevision: 2 });
    const latest = (await h.runtime.status(owner)).session?.id;
    release();
    await first;
    expect((await h.runtime.status(owner)).session?.id).toBe(latest);
    await h.run(4_000);
    expect((await h.runtime.status(owner)).counts.buys).toBe(1);
  });

  it("does not restore a worker after process restart, waits out the bounded old lease and permits manual re-arm", async () => {
    const h = harness();
    const prior = createAgentState(active);
    prior.revision = 1;
    prior.run = {
      id: "old",
      strategy: "trend",
      runtimeId: "retired",
      startedAt: active - 8_000,
      heartbeatAt: active,
      expiresAt: active + AGENT_LIMITS.maxRunMs - 8_000,
    };
    h.seed(prior);
    const next = h.restarted();
    await next.status(owner);
    expect(h.timers.size).toBe(0);
    await expect(
      next.start(owner, { ...input, expectedRevision: 1 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    h.advance(AGENT_LIMITS.heartbeatGapMs);
    expect(await next.status(owner)).toMatchObject({ status: "expired" });
    await expect(
      next.start(owner, { ...input, expectedRevision: 1 })
    ).resolves.toMatchObject({ revision: 2 });
    expect(h.timers.size).toBe(1);
  });

  it.each([
    "removed token",
    "revoked owner",
    "heartbeat gap",
    "database error",
  ])("stops without automatic retry on %s", async why => {
    const h = harness();
    await h.runtime.start(owner, input);
    if (why === "removed token") h.setToken(false);
    if (why === "revoked owner") h.setOwner(false);
    if (why === "heartbeat gap") h.advance(AGENT_LIMITS.heartbeatGapMs);
    if (why === "database error") h.setFailure();
    await h.run();
    expect(h.observe).not.toHaveBeenCalled();
    expect(h.timers.size).toBe(0);
    expect(h.onError).toHaveBeenCalledTimes(why === "database error" ? 1 : 0);
  });
});
