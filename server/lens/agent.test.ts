import { describe, expect, it, vi } from "vitest";
import type { AgentLedgerState } from "../../drizzle/schema";
import {
  AGENT_LIMITS,
  AGENT_UNIVERSE,
  PAPER_V2_HEARTBEAT_MS,
  type AgentSession,
} from "../../shared/lensAgent";
import {
  PAPER_ANALYST_NOTE_VERSION,
  type PaperAnalystReceipt,
} from "../../shared/lensAnalyst";
import {
  DISCLOSURE_LIMITS,
  type DisclosureSnapshot,
} from "../../shared/lensDisclosures";
import { STRATEGY_RULESET_VERSION_V2 } from "../../shared/lensStrategy";
import {
  PAPER_TRADER_BOOK_VERSION,
  type TraderCheck,
} from "../../shared/traderPlaybook";
import type { InvokeParams, InvokeResult } from "../_core/llm";
import type { AuthenticatedUser } from "../_core/sdk";
import {
  createAgentRuntime,
  type AgentStartInput,
  type AgentStore,
} from "./agent";
import { UpstoxBrokerAdapter } from "./liveBroker";
import { createAgentState } from "./agentEngine";
import {
  createPaperAnalyst,
  type PaperAnalyst,
  type PaperAnalystCandidate,
} from "./aiAnalyst";
import { DISCLOSURES_DISABLED } from "./disclosureGate";

vi.mock("./liveBroker", () => ({
  UpstoxBrokerAdapter: vi.fn(() => {
    throw new Error("Paper must never construct a broker adapter");
  }),
}));
vi.mock("./liveExecution", () => ({
  liveExecution: new Proxy(
    {},
    {
      get() {
        throw new Error("Paper must never access live execution");
      },
    }
  ),
}));
vi.mock("./liveStore", () => ({
  liveStore: new Proxy(
    {},
    {
      get() {
        throw new Error("Paper must never access the live ledger");
      },
    }
  ),
}));
vi.mock("../db", () => ({
  getDb: vi.fn(() => {
    throw new Error("No DB in worker fixtures");
  }),
}));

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

function harness(ruleset?: AgentSession["ruleset"], analyst?: PaperAnalyst) {
  let clock = active;
  let saved: AgentLedgerState | undefined;
  let token = true;
  let auth = true;
  let fail = false;
  let bid = 100;
  let ruleStatus: "wait" | "enter" = "enter";
  let volumeCheck: TraderCheck = "pass";
  let disclosureSnapshot = (_now: number): DisclosureSnapshot =>
    DISCLOSURES_DISABLED;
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
  const writes = vi.fn();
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
      writes(_owner, _create);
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
    (
      strategy: "trend" | "breakout" | "reversion",
      now: number,
      includeAnalyst = false
    ) => {
      const completedAt = Math.floor(now / 60_000) * 60_000;
      // Only synthetic facts are provided to this isolated cache + worker fixture.
      const analystCandidate: PaperAnalystCandidate = {
        symbol: "RELIANCE",
        completedAt,
        strategy,
        streamEpoch: "fixture",
        facts: {
          close: bid,
          confirmedAt: completedAt,
          availableAt: completedAt,
          tradeAt: now - 50,
          providerAt: now - 40,
          receiptAt: now - 20,
          selectedRule: strategy,
          selectedStatus: ruleStatus,
          regime: "trend",
          niftyCloseAt: completedAt,
          niftyConfirmedAt: completedAt,
          niftyEma9: 101,
          niftyEma21: 100,
          vix: 14,
          vixTradeAt: now - 50,
          atr14: 1,
          atrBps: 100,
          rsi14: 60,
          relativeVolume20: 2,
          spreadBps: 10,
          displayedBidShares: 1000,
          displayedAskShares: 1000,
          fiveMinuteState: "bullish",
        },
      };
      return new Map([
        [
          "RELIANCE",
          {
            quote: {
              symbol: "RELIANCE",
              state: "live" as const,
              price: bid,
              previousClose: 90,
              exchangeAt: now - 50,
              providerAt: now - 40,
              receivedAt: now - 20,
              volume: 1000,
              depth: [{ bid, ask: bid + 0.1, bidQty: 1000, askQty: 1000 }],
              spreadBps: 10,
            },
            signal: {
              strategy,
              status: ruleStatus,
              rule: "test",
              reason: "test-only",
              asOf: completedAt,
            },
            regime: "trend" as const,
            fiveMinuteContext: "bullish" as const,
            meanRangeBps: 40,
            confirmedAt: completedAt,
            traderEvidence: {
              checks: {
                niftyRegime: "pass" as const,
                indiaVix: "pass" as const,
                ruleStates:
                  ruleStatus === "enter"
                    ? ("pass" as const)
                    : ("block" as const),
                relativeVolume: volumeCheck,
                displayedBook: "pass" as const,
                fiveMinute: "pass" as const,
              },
              premise: {
                at: completedAt,
                close: bid,
                invalidationPrice: bid - 2,
              },
              firstBlocker: null,
              vix: 14,
              relativeVolume: 2,
              spreadBps: 10,
              validUntil: now + 14_000,
            },
            ...(includeAnalyst && { analystCandidate }),
          },
        ],
      ]);
    }
  );
  const onError = vi.fn();
  const refreshDisclosures = vi.fn(() => new Promise<void>(() => {}));
  const deps = {
    store,
    ruleset,
    now: () => clock,
    tokenConfigured: () => token,
    ownerAllowed: (u: AuthenticatedUser) =>
      auth && u.id === owner.id && !u.isCron,
    after,
    clear,
    observe,
    analyst,
    quotes: (now: number) =>
      new Map(
        [...observe("trend", now)].map(([symbol, row]) => [symbol, row.quote])
      ),
    onError,
    refreshDisclosures,
    disclosureSnapshot: (now: number) => disclosureSnapshot(now),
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
    setBid: (next: number) => {
      bid = next;
    },
    setRuleStatus: (next: typeof ruleStatus) => {
      ruleStatus = next;
    },
    setVolumeCheck: (next: TraderCheck) => {
      volumeCheck = next;
    },
    setDisclosureSnapshot: (project: typeof disclosureSnapshot) => {
      disclosureSnapshot = project;
    },
    timers,
    observe,
    onError,
    refreshDisclosures,
    store,
    writes,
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

const input = {
  strategy: "trend",
  expectedRevision: 0,
  inputMode: "market-only",
} as const;

function analystFixture() {
  let status: PaperAnalystReceipt["status"] = "pending";
  const peek = vi.fn<PaperAnalyst["peek"]>((_session, candidate) => ({
    status,
    completedAt: candidate.completedAt,
    proposal:
      status === "agrees"
        ? {
            stance: "long",
            preferredRule: candidate.strategy,
            abstain: false,
            reason: "Selected status is enter.",
            citations: ["selectedStatus"],
          }
        : null,
  }));
  const request = vi.fn<PaperAnalyst["request"]>();
  return {
    available: () => true,
    peek,
    request,
    setStatus: (next: typeof status) => {
      status = next;
    },
  };
}

async function warmToFirstClose(
  h: ReturnType<typeof harness>,
  mode: AgentStartInput["inputMode"] = "market-only"
) {
  await h.runtime.start(owner, { ...input, inputMode: mode });
  await h.run();
  // Leave the clock at 04:30:58Z, before the first minute wholly after Start closes.
  for (let i = 0; i < 15; i++) await h.run();
}

describe("autonomous paper worker", () => {
  it("freezes only the owner-selected cash equity and does not reselect when inspecting the chart", async () => {
    const h = harness(STRATEGY_RULESET_VERSION_V2);
    await expect(
      h.runtime.start(owner, { ...input, entrySymbol: "INDIA VIX" })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).not.toHaveBeenCalled();
    await h.runtime.start(owner, { ...input, entrySymbol: "TCS" });
    await h.run();
    for (let i = 0; i <= 15; i++) await h.run();
    const receipt = await h.runtime.status(owner, { chartSymbol: "RELIANCE" });
    expect(receipt.bookSession?.entrySymbol).toBe("TCS");
    expect(receipt.counts.buys).toBe(0);
    expect(new Set(receipt.decisions.map(row => row.symbol))).toEqual(
      new Set(AGENT_UNIVERSE.map(item => item.symbol))
    );
    expect(
      (await h.runtime.status(owner, { chartSymbol: "TCS" })).bookSession
        ?.entrySymbol
    ).toBe("TCS");
  });

  it.each([
    ["wait", "disagrees", 0, "grounded"],
    ["enter", "invalid", 0, "malformed"],
    ["enter", "invalid", 0, "invented-price"],
    ["enter", "invalid", 0, "extra-key"],
    ["enter", "agrees", 1, "grounded"],
  ] as const)(
    "journals rule %s with an actual cached %s response, %d paper buys (%s)",
    async (ruleStatus, status, buys, kind) => {
      const content =
        kind === "malformed"
          ? "not JSON"
          : JSON.stringify({
              stance: "long",
              preferredRule: "trend",
              abstain: false,
              reason:
                kind === "invented-price"
                  ? "Selected status is enter; price is 105."
                  : `Selected status is ${ruleStatus}; Session window check is pass.`,
              citations: ["selectedStatus", "sessionWindow"],
              ...(kind === "extra-key" ? { quantity: 50 } : {}),
            });
      const invoke = vi.fn(
        async (_params: InvokeParams): Promise<InvokeResult> => ({
          id: "fixture-only",
          created: 1,
          model: "gpt-6-luna",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content },
              finish_reason: "stop",
            },
          ],
        })
      );
      const model = createPaperAnalyst({ configured: () => true, invoke });
      const h = harness(STRATEGY_RULESET_VERSION_V2, model);
      h.setRuleStatus(ruleStatus);
      await warmToFirstClose(h);
      await h.run();
      expect(invoke).toHaveBeenCalledTimes(1);
      const packet = JSON.parse(
        String(invoke.mock.calls[0][0].messages[1].content)
      );
      expect(packet.noteClauses.sessionWindow).toBe(
        "Session window check is pass"
      );
      expect(packet.facts).not.toHaveProperty("feeNote");
      expect((await h.runtime.status(owner)).counts.buys).toBe(0);
      await h.run();
      const latest = await h.runtime.status(owner);
      expect(latest.counts.buys).toBe(buys);
      const row = latest.journal.find(row => row.symbol === "RELIANCE");
      expect(row).toMatchObject({
        ruleStatus,
        analyst: { status },
        action: buys ? "buy" : ruleStatus === "wait" ? "hold" : "abstain",
        playbook: {
          version: PAPER_TRADER_BOOK_VERSION,
          feeNote: buys ? "modeled-cash-delivery" : "no-fill",
          checks: { sessionWindow: "pass" },
        },
      });
      if (ruleStatus === "wait")
        expect(row?.playbook?.firstBlocker).toBe("setup");
      expect(row?.playbook?.checks.filingGuard).toBeUndefined();
      if (kind === "grounded")
        expect(row?.analyst).toMatchObject({
          completedAt: row!.barAt,
          noteVersion: PAPER_ANALYST_NOTE_VERSION,
          proposal: {
            reason: `Selected status is ${ruleStatus}; Session window check is pass.`,
          },
        });
      else expect(row?.analyst?.proposal).toBeNull();
      expect(invoke).toHaveBeenCalledTimes(1);
    }
  );

  it("records a timed-out review without a hypothetical buy or a retry", async () => {
    vi.useFakeTimers();
    try {
      const invoke = vi.fn(() => new Promise<InvokeResult>(() => {}));
      const model = createPaperAnalyst({
        configured: () => true,
        invoke,
        timeoutMs: 10,
      });
      const h = harness(STRATEGY_RULESET_VERSION_V2, model);
      await warmToFirstClose(h);
      await h.run();
      expect(invoke).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(10);
      await h.run();
      const latest = await h.runtime.status(owner);
      expect(latest.counts.buys).toBe(0);
      expect(
        latest.journal.find(row => row.symbol === "RELIANCE")
      ).toMatchObject({
        action: "abstain",
        analyst: { status: "timeout", proposal: null },
      });
      expect(invoke).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a deterministic wait with the model unconfigured at Start, without asking or filling", async () => {
    const invoke = vi.fn<() => Promise<InvokeResult>>();
    const model = createPaperAnalyst({ configured: () => false, invoke });
    const h = harness(STRATEGY_RULESET_VERSION_V2, model);
    h.setRuleStatus("wait");
    await warmToFirstClose(h);
    await h.run();
    const latest = await h.runtime.status(owner);
    expect(latest).toMatchObject({
      analystConfigured: false,
      counts: { buys: 0 },
    });
    expect(latest.journal.find(row => row.symbol === "RELIANCE")).toMatchObject(
      {
        ruleStatus: "wait",
        action: "hold",
        analyst: { status: "unavailable", proposal: null },
      }
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it("does not fall back to rules-only buys if the expected analyst becomes unavailable", async () => {
    let configured = true;
    const invoke = vi.fn<() => Promise<InvokeResult>>();
    const model = createPaperAnalyst({ configured: () => configured, invoke });
    const h = harness(STRATEGY_RULESET_VERSION_V2, model);
    await warmToFirstClose(h);
    configured = false;
    await h.run();
    const latest = await h.runtime.status(owner);
    expect(latest.analystConfigured).toBe(false);
    expect(latest.counts.buys).toBe(0);
    expect(latest.journal.find(row => row.symbol === "RELIANCE")).toMatchObject(
      {
        ruleStatus: "enter",
        analyst: { status: "error" },
        action: "abstain",
      }
    );
    expect(invoke).not.toHaveBeenCalled();
    expect(h.timers.size).toBe(1);
  });

  it("dispatches an analyst review only after commit and never waits on it for heartbeats or on refresh", async () => {
    const model = analystFixture();
    const h = harness(STRATEGY_RULESET_VERSION_V2, model);
    await warmToFirstClose(h);
    expect(model.request).not.toHaveBeenCalled();
    let release!: () => void;
    h.holdNextReply(
      new Promise<void>(resolve => {
        release = resolve;
      })
    );
    await h.run();
    expect(model.request).not.toHaveBeenCalled();
    const scans = h.observe.mock.calls.length;
    expect(await h.runtime.activity(owner)).toMatchObject({
      state: "working",
      journal: expect.arrayContaining([
        expect.objectContaining({
          action: "abstain",
          analyst: {
            status: "pending",
            proposal: null,
            completedAt: expect.any(Number),
            reviewedRuleStatus: "enter",
          },
        }),
      ]),
    });
    expect(h.observe).toHaveBeenCalledTimes(scans);
    release();
    await tick();
    expect(model.request).toHaveBeenCalledTimes(1);
    await h.run();
    expect(h.timers.size).toBe(1);
    expect(await h.runtime.status(owner)).toMatchObject({
      analystConfigured: true,
      counts: { buys: 0 },
    });
    expect(model.request).toHaveBeenCalledTimes(1);
    model.setStatus("agrees");
    await h.run();
    expect(await h.runtime.status(owner)).toMatchObject({
      counts: { buys: 1 },
    });
    expect(model.request).toHaveBeenCalledTimes(1);
    const [, , signal] = model.request.mock.calls[0];
    await h.runtime.pause(owner);
    expect(signal.aborted).toBe(true);
    expect(h.timers.size).toBe(0);
  });

  it("does not dispatch on an uncertain or heartbeat-expired commit receipt", async () => {
    const first = analystFixture();
    const failed = harness(STRATEGY_RULESET_VERSION_V2, first);
    await warmToFirstClose(failed);
    failed.setFailure();
    await failed.run();
    expect(first.request).not.toHaveBeenCalled();
    expect(failed.onError).toHaveBeenCalledOnce();
    const second = analystFixture();
    const delayed = harness(STRATEGY_RULESET_VERSION_V2, second);
    await warmToFirstClose(delayed);
    let release!: () => void;
    delayed.holdNextReply(
      new Promise<void>(resolve => {
        release = resolve;
      })
    );
    await delayed.run();
    delayed.advance(PAPER_V2_HEARTBEAT_MS);
    release();
    await tick();
    expect(second.request).not.toHaveBeenCalled();
    expect((await delayed.runtime.activity(owner)).state).toBe("interrupted");
    await delayed.run();
    expect(delayed.timers.size).toBe(0);
  });

  it("reads the owner tape without scanning or writing and rechecks the owner", async () => {
    const h = harness(STRATEGY_RULESET_VERSION_V2);
    expect(await h.runtime.activity(owner)).toMatchObject({
      state: "idle",
      journal: [],
    });
    const waiting = h.runtime.activity(owner);
    h.setOwner(false);
    await expect(waiting).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.observe).not.toHaveBeenCalled();
    expect(h.writes).not.toHaveBeenCalled();
  });

  it("keeps a versioned count-only Pause recap across restarts and isolates a new empty Start", async () => {
    const h = harness(STRATEGY_RULESET_VERSION_V2);
    await warmToFirstClose(h);
    await h.run();
    h.setBid(96);
    h.setVolumeCheck("unknown");
    for (let i = 0; i < 15; i++) await h.run();

    const activeStatus = await h.runtime.status(owner);
    const session = activeStatus.bookSession!;
    expect(session.pausedAt).toBeNull();
    expect(activeStatus.bookSummary).toBeNull();
    expect(
      activeStatus.journal.filter(
        row => row.action === "buy" || row.action === "sell"
      )
    ).toMatchObject([
      {
        action: "sell",
        playbook: {
          checks: { relativeVolume: "unknown" },
          feeNote: "modeled-cash-delivery",
          workflow: {
            journalInvalidation: { price: 98, basis: "original-filled-entry" },
            entryBlocker: null,
          },
          cashCost: {
            version: "upstox-nse-cash/2026-12-01",
            effectiveFrom: "2026-03-01",
            reviewedOn: "2026-12-01",
            afterReview: false,
            dpCharged: true,
          },
        },
      },
      {
        action: "buy",
        playbook: {
          checks: { relativeVolume: "pass" },
          feeNote: "modeled-cash-delivery",
          workflow: {
            journalInvalidation: { price: 98, basis: "original-filled-entry" },
          },
          cashCost: { dpCharged: false },
        },
      },
    ]);
    expect(activeStatus.paper.positions).toEqual([]);

    h.advance(111);
    await h.runtime.pause(owner);
    const endedAt = activeStatus.serverAt + 111;
    const summary = {
      endedAt,
      endedBy: "pause",
      scans: 4 * AGENT_UNIVERSE.length,
      waits: 4 * AGENT_UNIVERSE.length - 2,
      buys: 1,
      sells: 1,
      topBlocker: {
        key: "session",
        count: 1,
      },
    };
    const writes = h.writes.mock.calls.length;
    const restarted = h.restarted();
    const paused = await restarted.status(owner);
    expect(paused.bookSession).toEqual({ ...session, pausedAt: endedAt });
    expect(paused.bookSummary).toEqual(summary);
    expect(await restarted.activity(owner)).toMatchObject({
      state: "paused",
      activeSessionId: null,
      bookSessionId: session.id,
      bookSession: { entrySymbol: "RELIANCE", pausedAt: endedAt },
    });
    expect(h.writes).toHaveBeenCalledTimes(writes);

    h.advance(500);
    await restarted.pause(owner);
    expect((await restarted.status(owner)).bookSummary).toEqual(summary);
    expect((await restarted.status(owner)).bookSession?.pausedAt).toBe(endedAt);
    await restarted.start(owner, { ...input, expectedRevision: 3 });
    const next = await restarted.status(owner);
    expect(next.bookSession?.id).not.toBe(session.id);
    expect(next.journal.some(row => row.sessionId === session.id)).toBe(true);
    expect(next.bookSummary).toBeNull();
    await restarted.pause(owner);
    expect((await restarted.status(owner)).bookSummary).toEqual({
      endedAt: next.serverAt,
      endedBy: "pause",
      scans: 0,
      waits: 0,
      buys: 0,
      sells: 0,
      topBlocker: null,
    });
  });

  it("reports the saved recap at precisely 15:15 IST without writing or starting another scan", async () => {
    const h = harness(STRATEGY_RULESET_VERSION_V2);
    const cutoff = Date.parse("2026-11-30T15:15:00+05:30");
    h.advance(cutoff - active - 10_000);
    await h.runtime.start(owner, input);
    await h.run();
    h.advance(9_999);
    expect(await h.runtime.status(owner)).toMatchObject({
      serverAt: cutoff - 1,
      bookSummary: null,
      bookSession: { expiresAt: cutoff },
    });
    const writes = h.writes.mock.calls.length;
    const scans = h.observe.mock.calls.length;
    h.advance(1);
    const finished = await h.runtime.status(owner);
    expect(finished.status).toBe("expired");
    expect(finished.bookSummary).toEqual({
      endedAt: cutoff,
      endedBy: "cutoff",
      scans: AGENT_UNIVERSE.length,
      waits: AGENT_UNIVERSE.length,
      buys: 0,
      sells: 0,
      topBlocker: { key: "session", count: 1 },
    });
    expect(h.writes).toHaveBeenCalledTimes(writes);
    expect(h.observe).toHaveBeenCalledTimes(scans);
    h.advance(1);
    await h.runtime.pause(owner);
    expect((await h.runtime.status(owner)).bookSummary).toEqual(
      finished.bookSummary
    );
  });

  it("vetoes an otherwise eligible v2 buy on an unknown required book check", async () => {
    const h = harness(STRATEGY_RULESET_VERSION_V2);
    h.setVolumeCheck("unknown");
    await warmToFirstClose(h);
    await h.run();
    const saved = await h.runtime.status(owner);
    expect(saved.counts.buys).toBe(0);
    expect(saved.journal.find(row => row.symbol === "RELIANCE")).toMatchObject({
      ruleStatus: "enter",
      action: "blocked",
      quantity: null,
      fillPrice: null,
      fee: null,
      playbook: {
        checks: { relativeVolume: "unknown" },
        firstBlocker: "setup",
        feeNote: "no-fill",
      },
    });
  });

  it.each([
    ["missing", "unknown", "source-not-current", "blocked"],
    ["recent", "block", "recent-filing", "blocked"],
    ["clear", "pass", "no-recent-filing-in-response", "buy"],
  ] as const)(
    "saves the real guarded %s outcome, not a guessed filing verdict",
    async (filings, step, receipt, action) => {
      const h = harness(STRATEGY_RULESET_VERSION_V2);
      if (filings !== "missing")
        h.setDisclosureSnapshot(now => ({
          ...DISCLOSURES_DISABLED,
          status: "available",
          fetchedAt: now - 100,
          validUntil: now - 100 + DISCLOSURE_LIMITS.validMs,
          items:
            filings === "recent"
              ? [
                  {
                    id: "fixture",
                    revisionId: "fixture-revision",
                    symbol: "RELIANCE",
                    originalUrl: "https://example.invalid",
                    publishedDateRaw: "fixture",
                    publishedAt: now - 200,
                    firstSeenAt: now - 100,
                    revisionFirstSeenAt: now - 100,
                  },
                ]
              : [],
        }));
      await warmToFirstClose(h, "guarded");
      await h.run();
      const saved = await h.runtime.status(owner);
      expect(saved.bookSession?.inputMode).toBe("guarded");
      const row = saved.journal.find(row => row.symbol === "RELIANCE");
      expect(row).toMatchObject({
        action,
        disclosureGuard: { status: receipt },
        playbook: {
          checks: { filingGuard: step },
          firstBlocker: action === "buy" ? null : "policy",
        },
      });
    }
  );

  it("keeps a new v2 session through 15:15 IST but blocks fills after two missed ticks", async () => {
    const h = harness(STRATEGY_RULESET_VERSION_V2);
    await h.runtime.start(owner, input);
    await h.run();
    expect(await h.runtime.status(owner)).toMatchObject({
      ruleset: STRATEGY_RULESET_VERSION_V2,
      session: { expiresAt: Date.parse("2026-11-30T09:45:00Z") },
      journal: expect.arrayContaining([
        expect.objectContaining({ symbol: "RELIANCE", action: "abstain" }),
      ]),
      counts: { buys: 0, sells: 0 },
    });
    await h.run(PAPER_V2_HEARTBEAT_MS);
    expect(h.timers.size).toBe(0);
    expect(await h.runtime.status(owner)).toMatchObject({
      status: "expired",
      detail: expect.stringContaining("Interrupted"),
      counts: { buys: 0, sells: 0 },
    });
    expect((await h.restarted().status(owner)).status).toBe("expired");
  });

  it("does not treat an empty or pause-only ledger as session history", async () => {
    const h = harness();
    expect(await h.runtime.status(owner)).toMatchObject({
      hasSessionHistory: false,
      status: "ready",
    });
    await h.runtime.pause(owner);
    expect(await h.runtime.status(owner)).toMatchObject({
      hasSessionHistory: false,
      status: "paused",
      revision: 1,
      bookSession: null,
      bookSummary: null,
    });
    await h.runtime.start(owner, { ...input, expectedRevision: 1 });
    expect(await h.runtime.status(owner)).toMatchObject({
      hasSessionHistory: true,
      status: "waiting",
    });
  });

  it("scans, buys and exits only the in-memory paper ledger without broker or network access", async () => {
    const network = vi.fn(() => {
      throw new Error("Network forbidden in paper scan");
    });
    vi.stubGlobal("fetch", network);
    try {
      const h = harness();
      await h.runtime.start(owner, input);
      await h.run(4_000);
      expect((await h.runtime.status(owner)).counts.buys).toBe(1);
      h.setBid(96);
      // Existing paper policy permits only one symbol attempt per minute.
      // Keep the heartbeat alive while waiting for the next eligible exit minute.
      for (let i = 0; i < 15; i++) await h.run();
      expect(await h.runtime.status(owner)).toMatchObject({
        counts: { buys: 1, sells: 1 },
        paper: { positions: [] },
      });
      await h.runtime.pause(owner);
      expect(network).not.toHaveBeenCalled();
      expect(UpstoxBrokerAdapter).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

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
      h.runtime.start(owner, {
        ...input,
        strategy: "breakout",
        expectedRevision: 2,
      })
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.refreshDisclosures).not.toHaveBeenCalled();
  });

  it("does not guess an input policy, or downgrade or wait on the provider during a guarded run", async () => {
    const h = harness();
    await expect(
      h.runtime.start(owner, {
        ...input,
        inputMode: undefined,
      } as unknown as AgentStartInput)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.timers.size).toBe(0);
    await h.runtime.start(owner, { ...input, inputMode: "guarded" });
    await h.run();
    expect(h.refreshDisclosures).toHaveBeenCalledTimes(1);
    expect(h.timers.size).toBe(1);
    await h.run();
    expect(await h.runtime.status(owner)).toMatchObject({
      session: { inputMode: "guarded" },
      disclosures: { status: "not-configured", itemCount: null },
      counts: { buys: 0, blocked: 1 },
      journal: [
        { stage: "filings", disclosureGuard: { status: "source-not-current" } },
      ],
    });
  });

  it("monitors an existing position in guarded mode even when the optional source never resolves", async () => {
    const h = harness();
    await h.runtime.start(owner, input);
    await h.run(4_000);
    expect((await h.runtime.status(owner)).paper.positions).toHaveLength(1);
    await h.runtime.pause(owner);
    h.advance(DISCLOSURE_LIMITS.readMs);
    h.setBid(96);
    await h.runtime.start(owner, {
      ...input,
      expectedRevision: 2,
      inputMode: "guarded",
    });
    await h.run(250);
    const result = await h.runtime.status(owner);
    expect(result.paper.positions).toHaveLength(0);
    expect(result.marketEvidence).toMatchObject({
      state: "qualified",
      count: 1,
    });
    expect(result.journal[0]).toMatchObject({
      action: "sell",
      rule: "Observed reference-loss exit",
    });
    expect(result.journal[0].disclosureGuard).toBeUndefined();
    expect(h.refreshDisclosures).toHaveBeenCalledTimes(1);
    expect(h.timers.size).toBe(1);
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
    expect(await next.status(owner)).toMatchObject({
      status: "expired",
      revision: 1,
      hasSessionHistory: true,
      session: { id: "old", heartbeatAt: active },
    });
    expect(h.writes).not.toHaveBeenCalled();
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

it("projects owner chart status only after read re-authentication without starting or writing", async () => {
  let allowed = true,
    token = true,
    clock = active;
  const receipt = {
    symbol: "RELIANCE",
    state: "connecting" as const,
    detail: "Fixture awaiting evidence",
    evidenceAt: null,
    validUntil: null,
    bars: [],
    overlays: [],
  };
  const chart = vi.fn(() => receipt),
    observe = vi.fn(() => new Map()),
    quotes = vi.fn(() => new Map());
  const update = vi.fn(async () => {
    throw new Error("Status must not write");
  });
  const read = vi.fn<AgentStore["read"]>(async () => undefined);
  const runtime = createAgentRuntime({
    store: { read, update },
    ruleset: STRATEGY_RULESET_VERSION_V2,
    ownerAllowed: () => allowed,
    tokenConfigured: () => token,
    observe,
    quotes,
    chart,
    now: () => clock,
  });
  expect((await runtime.status(owner)).chart).toBeNull();
  expect(chart).not.toHaveBeenCalled();
  expect(
    await runtime.status(owner, { chartSymbol: "RELIANCE" })
  ).toMatchObject({ ownerId: owner.id, serverAt: active, chart: receipt });
  expect(chart).toHaveBeenCalledWith("RELIANCE", active);
  expect(observe).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  chart.mockClear();
  quotes.mockClear();
  const pending = runtime.status(owner, { chartSymbol: "RELIANCE" });
  allowed = false;
  await expect(pending).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(chart).not.toHaveBeenCalled();
  expect(quotes).not.toHaveBeenCalled();
  allowed = true;
  token = false;
  expect(
    (await runtime.status(owner, { chartSymbol: "RELIANCE" })).chart
  ).toBeNull();
  token = true;
  clock += 6 * 60 * 60_000;
  expect(
    (await runtime.status(owner, { chartSymbol: "RELIANCE" })).chart
  ).toBeNull();
  expect(chart).not.toHaveBeenCalled();
  await expect(
    runtime.status(owner, { chartSymbol: "NIFTY" })
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
});
