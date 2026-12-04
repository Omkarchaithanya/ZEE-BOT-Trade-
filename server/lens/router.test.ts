import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LIVE_CANCEL_CONFIRMATION,
  LIVE_CONFIRMATION,
  LIVE_REDUCE_CONFIRMATION,
  type StartLiveAgent,
} from "../../shared/liveExecution";
import type { TrpcContext } from "../_core/context";
import type { AuthenticatedUser } from "../_core/sdk";
import type { BacktestInput } from "./backtest";
import { SHADOW_MAX_FRAMES } from "../../shared/lensShadow";
import { agentDesk } from "./agentDesk";
import { shadowDesk } from "./shadowDesk";
import { runShadowDrills } from "./shadowDrills";
import { disclosureSource } from "./disclosures";
import { getMacroContext } from "./macro";
import { lensRouter } from "./router";

// Runtime seams are mocked: API tests never open a ledger, start workers or consult providers.
vi.mock("./agentDesk", () => ({
  agentDesk: {
    status: vi.fn(),
    start: vi.fn(),
    pause: vi.fn(),
    activity: vi.fn(),
  },
}));
vi.mock("./shadowDesk", () => ({
  shadowDesk: Object.fromEntries(
    [
      "status",
      "start",
      "stop",
      "session",
      "older",
      "frames",
      "inspect",
      "replay",
    ].map(name => [name, vi.fn()])
  ),
}));
vi.mock("./shadowDrills", () => ({
  runShadowDrills: vi.fn(() => ({ scenarios: [] })),
}));

vi.mock("./disclosures", () => ({
  disclosureSource: { snapshot: vi.fn(), refresh: vi.fn() },
}));
vi.mock("./macro", () => ({ getMacroContext: vi.fn() }));
// Never use the checkout's managed DB during router tests.
vi.mock("../db", () => ({ getDb: vi.fn(async () => null) }));

function user(email: string | null, isCron = false): AuthenticatedUser {
  return {
    id: 101,
    openId: "test-only",
    email,
    name: null,
    loginMethod: null,
    role: "user",
    createdAt: new Date(0),
    updatedAt: new Date(0),
    lastSignedIn: new Date(0),
    isCron,
  };
}
function caller(
  identity: AuthenticatedUser | null,
  controls = false,
  json = controls
) {
  return lensRouter.createCaller({
    req: {
      get: (header: string) =>
        controls && header === "x-nse-lens-control" ? "1" : undefined,
      is: (mime: string) => json && mime === "application/json",
    },
    res: {},
    user: identity,
  } as unknown as TrpcContext);
}
const owner = "owner@example.invalid";
const startFixture: StartLiveAgent = {
  strategy: "trend",
  symbol: "RELIANCE",
  inputMode: "market-only",
  expectedRevision: 0,
  maxOrderRupees: 1_000,
  dailyLossRupees: 100,
  durationMinutes: 10,
  confirmation: LIVE_CONFIRMATION,
};
const clientOrderId = `NSEL${"a".repeat(32)}`;
const cancelFixture = {
  clientOrderId,
  confirmation: LIVE_CANCEL_CONFIRMATION,
} as const;
const reduceFixture = {
  clientOrderId,
  quantity: 1,
  confirmation: LIVE_REDUCE_CONFIRMATION,
} as const;
// Test fixtures only; product imports require an explicit owner declaration.
const historicalDataset: BacktestInput["dataset"] = {
  symbol: "RELIANCE",
  interval: "1m",
  adjustment: "unadjusted",
  provider: "Test-only fixture source",
  datasetVersion: "fixture-v1",
  ownerAttested: true,
};
const csv = [
  "timestamp,open,high,low,close,volume",
  ...Array.from(
    { length: 60 },
    (_, i) => `${1_700_000_000_000 + i * 60_000},100,102,99,101,1000`
  ),
].join("\n");

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("private NSE Lens procedures", () => {
  it("requires the configured owner; no default workspace or login bypass", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", "");
    expect(await caller(user(owner)).deskAccess()).toEqual({
      privateMarketAccess: false,
      workspaceAccess: false,
      ownerId: null,
    });
    await expect(caller(null).liveStatus()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(caller(user(owner)).liveStatus()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("only requests official release context for the configured owner and binds the response to that identity", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const source = vi.mocked(getMacroContext);
    source.mockClear();
    await expect(caller(null).macroContext()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    for (const identity of [user("other@example.invalid"), user(owner, true)])
      await expect(caller(identity).macroContext()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    expect(source).not.toHaveBeenCalled();
    const fixture = {
      serverAt: 1,
      kind: "official-release-headlines",
      providers: [],
    } as const;
    source.mockResolvedValue({ ...fixture, providers: [] });
    await expect(
      caller(user(owner.toUpperCase())).macroContext()
    ).resolves.toMatchObject({
      ...fixture,
      ownerId: 101,
    });
    expect(source).toHaveBeenCalledTimes(1);
  });

  it("does not read or refresh disclosure data for non-owners; reads by an owner do not spend provider quota", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const snapshot = vi.mocked(disclosureSource.snapshot);
    const refresh = vi.mocked(disclosureSource.refresh);
    snapshot.mockClear();
    refresh.mockClear();
    await expect(caller(null).disclosureStatus()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(caller(null, true).disclosureRefresh()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    for (const identity of [user("other@example.invalid"), user(owner, true)]) {
      await expect(caller(identity).disclosureStatus()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        caller(identity, true).disclosureRefresh()
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(caller(user(owner)).disclosureRefresh()).rejects.toMatchObject(
      { code: "FORBIDDEN" }
    );
    expect(snapshot).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    snapshot.mockReturnValue({
      status: "not-configured",
      detail: "test",
      attemptedAt: null,
      fetchedAt: null,
      validUntil: null,
      nextReadAt: null,
      items: [],
    });
    const authorized = caller(user(owner.toUpperCase()), true);
    await expect(authorized.disclosureStatus()).resolves.toMatchObject({
      ownerId: 101,
      status: "not-configured",
      items: [],
    });
    expect(refresh).not.toHaveBeenCalled();
    await expect(authorized.disclosureRefresh()).resolves.toMatchObject({
      ownerId: 101,
      status: "not-configured",
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("requires the owner and both parts of the explicit JSON action marker", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const controls = (api: ReturnType<typeof caller>) => [
      api.liveStart(startFixture),
      api.liveHalt(),
      api.liveReconcile(),
      api.liveCancel(cancelFixture),
      api.liveModify(reduceFixture),
    ];
    for (const identity of [
      null,
      user(null),
      user("other@example.invalid"),
      user(owner, true),
    ]) {
      const api = caller(identity, true);
      await Promise.all(
        [api.liveStatus(), ...controls(api)].map(result =>
          expect(result).rejects.toMatchObject({
            code: identity ? "FORBIDDEN" : "UNAUTHORIZED",
          })
        )
      );
    }
    for (const [marker, json] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      await Promise.all(
        controls(caller(user(owner), marker, json)).map(result =>
          expect(result).rejects.toMatchObject({ code: "FORBIDDEN" })
        )
      );
    }
  });

  it("rejects tickets, execution parameters, and malformed approvals at the API boundary", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const api = caller(user(owner), true);
    for (const input of [
      { ...startFixture, inputMode: undefined },
      { ...startFixture, maxOrderRupees: 10_001 },
      { ...startFixture, dailyLossRupees: 501 },
      { ...startFixture, durationMinutes: 9 },
      { ...startFixture, durationMinutes: 61 },
      { ...startFixture, expectedRevision: -1 },
      { ...startFixture, confirmation: "ENABLE_LIVE_TRADING" },
      {
        ...startFixture,
        side: "buy",
        quantity: 1,
        price: 100,
        instrumentToken: "arbitrary",
      },
    ])
      await expect(
        api.liveStart(input as StartLiveAgent)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const { orderId, ...badCancel } = {
      ...cancelFixture,
      clientOrderId: "not-an-agent-tag",
      orderId: "broker-123",
    };
    await expect(api.liveCancel(badCancel)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      api.liveCancel({ ...cancelFixture, orderId } as typeof cancelFixture)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      api.liveModify({ ...reduceFixture, quantity: 6 })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      api.liveModify({ ...reduceFixture, price: 100 } as typeof reduceFixture)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("exposes an empty, disabled status and never calls the network without approved setup", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    vi.stubEnv("LIVE_TRADING_ENABLED", "false");
    vi.stubEnv("BROKER_ACCESS_TOKEN", "");
    vi.stubEnv("BROKER_ACCOUNT_ID", "");
    vi.stubEnv("UPSTOX_ANALYTICS_TOKEN", "");
    const fetch = vi.fn(async () => {
      throw new Error("Unexpected test network request");
    });
    vi.stubGlobal("fetch", fetch);
    const api = caller(user(owner), true);
    await expect(api.liveStatus()).resolves.toMatchObject({
      ownerId: 101,
      enabled: false,
      configured: false,
      analyticsConfigured: false,
      killSwitch: true,
      running: false,
      orders: [],
      account: null,
      decision: null,
      storageAvailable: false,
    });
    for (const action of [
      () => api.liveStart(startFixture),
      () => api.liveReconcile(),
      () => api.liveModify(reduceFixture),
      () => api.liveCancel(cancelFixture),
    ])
      await expect(action()).rejects.toMatchObject({
        code: "PRECONDITION_FAILED",
      });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("restores only owner paper-worker and shadow procedures, preserving the exact live API", () => {
    const procedures = Object.keys(lensRouter._def.procedures);
    expect(procedures.filter(name => name.startsWith("live")).sort()).toEqual([
      "liveCancel",
      "liveHalt",
      "liveModify",
      "liveReconcile",
      "liveStart",
      "liveStatus",
    ]);
    expect(
      procedures.filter(name => /^(paper|shadow|agent)/.test(name)).sort()
    ).toEqual([
      "agentPause",
      "agentStart",
      "agentStatus",
      "shadowDrills",
      "shadowFrames",
      "shadowInspect",
      "shadowReplay",
      "shadowRuns",
      "shadowSession",
      "shadowStart",
      "shadowStatus",
      "shadowStop",
    ]);
    for (const name of [
      "paper",
      "paperOrder",
      "paperTicket",
      "paperPause",
      "paperCloseUnresolved",
      "liveArm",
      "liveDisarm",
      "liveOrder",
      "liveOrders",
      "liveKillSwitch",
    ])
      expect(procedures).not.toContain(name);
  });

  it("denies all restored reads and controls to signed-out, non-owner and cron sessions before runtime access", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const runId = "11111111-1111-4111-8111-111111111111";
    for (const identity of [
      null,
      user(null),
      user("other@example.invalid"),
      user(owner, true),
    ]) {
      const api = caller(identity, true);
      await Promise.all(
        [
          api.agentStatus(),
          api.agentStart({
            strategy: "trend",
            inputMode: "guarded",
            expectedRevision: 0,
          }),
          api.agentPause(),
          api.shadowStatus(),
          api.shadowStart({
            strategy: "trend",
            expectedRevision: 0,
            attested: true,
          }),
          api.shadowStop({ expectedRevision: 0 }),
          api.shadowSession({ runId }),
          api.shadowRuns({ beforeRunId: runId }),
          api.shadowFrames({ runId }),
          api.shadowInspect({ runId, sequence: 1 }),
          api.shadowReplay({ runId }),
          api.shadowDrills(),
        ].map(result =>
          expect(result).rejects.toMatchObject({
            code: identity ? "FORBIDDEN" : "UNAUTHORIZED",
          })
        )
      );
    }
    for (const fn of [
      ...Object.values(agentDesk),
      ...Object.values(shadowDesk),
      runShadowDrills,
    ])
      expect(fn).not.toHaveBeenCalled();
  });

  it("requires both JSON and the exact action marker for every restored mutation", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const runId = "11111111-1111-4111-8111-111111111111";
    for (const [marker, json] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      const api = caller(user(owner), marker, json);
      await Promise.all(
        [
          api.agentStart({
            strategy: "trend",
            inputMode: "guarded",
            expectedRevision: 0,
          }),
          api.agentPause(),
          api.shadowStart({
            strategy: "trend",
            expectedRevision: 0,
            attested: true,
          }),
          api.shadowStop({ expectedRevision: 0 }),
          api.shadowReplay({ runId }),
          api.shadowDrills(),
        ].map(result =>
          expect(result).rejects.toMatchObject({ code: "FORBIDDEN" })
        )
      );
    }
    const badHeader = lensRouter.createCaller({
      user: user(owner),
      req: {
        get: () => "true",
        is: () => "application/json",
      },
      res: {},
    } as unknown as TrpcContext);
    await expect(badHeader.agentPause()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    for (const fn of [
      ...Object.values(agentDesk),
      ...Object.values(shadowDesk),
      runShadowDrills,
    ])
      expect(fn).not.toHaveBeenCalled();
  });

  it("validates strict paper policy, revision, shadow UUID and bounded frame sequence before dispatch", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const api = caller(user(owner), true);
    const runId = "11111111-1111-4111-8111-111111111111";
    const start = {
      strategy: "trend" as const,
      inputMode: "guarded" as const,
      expectedRevision: 0,
    };
    for (const patch of [
      { strategy: "LLP" },
      { inputMode: undefined },
      { inputMode: "fallback" },
      { expectedRevision: -1 },
      { expectedRevision: 0.5 },
      { expectedRevision: Number.MAX_SAFE_INTEGER },
      { symbol: "RELIANCE" },
      { entrySymbol: "NIFTY" },
      { entrySymbol: "BTC" },
      { entrySymbol: "" },
      { quantity: 1 },
      { confirmation: "TRADE REAL MONEY" },
    ])
      await expect(
        api.agentStart({ ...start, ...patch } as typeof start)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER]) {
      await expect(
        api.shadowStart({
          strategy: "trend",
          attested: true,
          expectedRevision: value,
        })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        api.shadowStop({ expectedRevision: value })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    for (const patch of [
      { attested: false },
      { strategy: "LLP" },
      { quantity: 1 },
    ])
      await expect(
        api.shadowStart({
          strategy: "trend",
          expectedRevision: 0,
          attested: true,
          ...patch,
        } as Parameters<typeof api.shadowStart>[0])
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    for (const badId of ["not-a-uuid", "", "a".repeat(100)]) {
      await expect(api.shadowSession({ runId: badId })).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      await expect(
        api.shadowRuns({ beforeRunId: badId })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(api.shadowFrames({ runId: badId })).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      await expect(
        api.shadowInspect({ runId: badId, sequence: 1 })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(api.shadowReplay({ runId: badId })).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    }
    for (const sequence of [0, -1, 0.5, SHADOW_MAX_FRAMES + 1]) {
      await expect(
        api.shadowInspect({ runId, sequence })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        api.shadowFrames({ runId, before: sequence })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    await expect(
      api.shadowSession({ runId, ownerId: 999 } as { runId: string })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    for (const fn of [
      ...Object.values(agentDesk),
      ...Object.values(shadowDesk),
    ])
      expect(fn).not.toHaveBeenCalled();
  });

  it("dispatches restored legacy contracts with only the authenticated owner, including upper bounds", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const identity = user(owner.toUpperCase());
    const api = caller(identity, true);
    const runId = "11111111-1111-4111-8111-111111111111";
    const start = {
      strategy: "trend" as const,
      inputMode: "guarded" as const,
      expectedRevision: Number.MAX_SAFE_INTEGER - 1,
    };
    const receipt = { ownerId: identity.id, revision: 1 };
    vi.mocked(agentDesk.start).mockResolvedValue(receipt);
    await expect(api.agentStart(start)).resolves.toEqual(receipt);
    const focused = { ...start, entrySymbol: "TCS" };
    await expect(api.agentStart(focused)).resolves.toEqual(receipt);
    expect(agentDesk.start).toHaveBeenCalledWith(identity, focused);
    await api.agentStatus();
    await api.agentPause();
    await api.shadowStatus();
    await api.shadowStart({
      strategy: "trend",
      expectedRevision: 0,
      attested: true,
    });
    await api.shadowStop({ expectedRevision: Number.MAX_SAFE_INTEGER - 1 });
    await api.shadowSession({ runId });
    await api.shadowRuns({ beforeRunId: runId });
    await api.shadowFrames({ runId });
    await api.shadowFrames({ runId, before: SHADOW_MAX_FRAMES });
    await api.shadowInspect({ runId, sequence: SHADOW_MAX_FRAMES });
    await api.shadowReplay({ runId });
    await expect(api.shadowDrills()).resolves.toMatchObject({
      ownerId: identity.id,
      serverAt: expect.any(Number),
    });
    expect(agentDesk.start).toHaveBeenCalledWith(identity, start);
    for (const fn of [agentDesk.status, agentDesk.pause, shadowDesk.status])
      expect(fn).toHaveBeenCalledWith(identity);
    expect(shadowDesk.start).toHaveBeenCalledWith(identity, {
      strategy: "trend",
      expectedRevision: 0,
      attested: true,
    });
    expect(shadowDesk.stop).toHaveBeenCalledWith(
      identity,
      Number.MAX_SAFE_INTEGER - 1
    );
    expect(shadowDesk.session).toHaveBeenCalledWith(identity, runId);
    expect(shadowDesk.older).toHaveBeenCalledWith(identity, runId);
    expect(shadowDesk.frames).toHaveBeenCalledWith(identity, runId, undefined);
    expect(shadowDesk.frames).toHaveBeenCalledWith(
      identity,
      runId,
      SHADOW_MAX_FRAMES
    );
    expect(shadowDesk.inspect).toHaveBeenCalledWith(
      identity,
      runId,
      SHADOW_MAX_FRAMES
    );
    expect(shadowDesk.replay).toHaveBeenCalledWith(identity, runId);
    expect(runShadowDrills).toHaveBeenCalledTimes(1);
  });

  it("returns only a blank shell to unauthenticated or non-owner callers, even if a token exists", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    vi.stubEnv(
      "UPSTOX_ANALYTICS_TOKEN",
      "fixture-not-accepted-by-any-provider"
    );
    for (const identity of [
      null,
      user("other@example.invalid"),
      user(owner, true),
      user(null),
    ]) {
      const desk = await caller(identity).market({ symbol: "RELIANCE" });
      expect(desk.state).toBe("restricted");
      expect(desk.bars).toEqual([]);
      expect(
        desk.quotes.every(
          q => q.price === null && q.exchangeAt === null && q.depth.length === 0
        )
      ).toBe(true);
      expect(desk.signals.trend.status).toBe("unavailable");
      expect(desk.evidence).toMatchObject({
        price: null,
        trade: null,
        features: null,
        book: null,
        signals: null,
        calibratedProbability: null,
        qualifiedInputs: 0,
      });
    }
  });

  it("grants access only to the matching Manus identity, without claiming a connection", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", `  ${owner.toUpperCase()} `);
    vi.stubEnv("UPSTOX_ANALYTICS_TOKEN", "");
    const api = caller(user(owner));
    expect(await api.deskAccess()).toEqual({
      privateMarketAccess: true,
      workspaceAccess: true,
      ownerId: 101,
    });
    expect((await api.market({ symbol: "RELIANCE" })).state).toBe(
      "unconfigured"
    );
  });

  it("blocks official-event analysis and robustness research without the owner or an action marker", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const controls = (api: ReturnType<typeof caller>) => [
      api.eventAnalyst({
        provider: "rbi",
        revisionId: "a".repeat(64),
        consent: true,
      }),
      api.robustness({
        csv,
        strategy: "trend",
        dataset: {
          ...historicalDataset,
          adjustment: "unadjusted",
          interval: "1m",
          timestampBasis: "open",
        },
      }),
    ];
    for (const identity of [
      null,
      user("other@example.invalid"),
      user(owner, true),
    ]) {
      const api = caller(identity, true);
      await Promise.all(
        controls(api).map(result =>
          expect(result).rejects.toMatchObject({
            code: identity ? "FORBIDDEN" : "UNAUTHORIZED",
          })
        )
      );
    }
    await Promise.all(
      controls(caller(user(owner))).map(result =>
        expect(result).rejects.toMatchObject({ code: "FORBIDDEN" })
      )
    );
  });

  it("accepts the documented historical cost limits and a 10% holdout, not live prices", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const api = caller(user(owner));
    const input = {
      csv,
      dataset: historicalDataset,
      strategy: "trend" as const,
      feeBps: 500,
      slippageBps: 300,
      holdoutPct: 10,
    };
    const result = await api.backtest(input);
    expect(result.assumptions.feeBps).toBe(500);
    expect(result.holdout.bars).toBe(6);
    await expect(api.backtest({ ...input, feeBps: 501 })).rejects.toMatchObject(
      { code: "BAD_REQUEST" }
    );
    await expect(
      caller(user("other@example.invalid")).backtest(input)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("requires genuine-history owner attestation and typed metadata at the API boundary", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const api = caller(user(owner));
    const input = {
      csv,
      dataset: historicalDataset,
      strategy: "trend" as const,
      feeBps: 10,
      slippageBps: 5,
    };
    const { dataset: omitted, ...legacy } = input;
    for (const invalid of [
      legacy,
      { ...input, dataset: { ...historicalDataset, ownerAttested: false } },
      { ...input, dataset: { ...historicalDataset, ownerAttested: undefined } },
      { ...input, dataset: { ...historicalDataset, symbol: "NIFTY" } },
      { ...input, dataset: { ...historicalDataset, interval: "weekly" } },
      { ...input, dataset: { ...historicalDataset, provider: " " } },
      { ...input, dataset: { ...historicalDataset, adjustment: "unknown" } },
      { ...input, synthetic: true },
    ])
      await expect(
        api.backtest(invalid as BacktestInput)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller(null).backtest(input)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    const before = await api.market({ symbol: "RELIANCE" });
    const result = await api.backtest(input);
    const after = await api.market({ symbol: "RELIANCE" });
    expect(result.researchCase.dataset).toEqual(historicalDataset);
    expect(result.researchCase.datasetSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(after.signals).toEqual(before.signals);
    expect(after.evidence).toEqual(before.evidence);
    expect(after.bars).toEqual(before.bars);
    expect(after.quotes).toEqual(before.quotes);
  });

  it("declines execution and LLP instead of acting or inventing a strategy", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    vi.stubEnv("MANUS_API_KEY", "");
    await expect(
      caller({ ...user(owner), id: 102 }).ask({
        symbol: "RELIANCE",
        text: "Buy RELIANCE now",
      })
    ).resolves.toMatchObject({
      text: expect.stringMatching(/cannot place, modify, or send orders/),
      mode: "rules",
    });
    await expect(
      caller({ ...user(owner), id: 103 }).ask({
        symbol: "RELIANCE",
        text: "Show the LLP trend and risk",
      })
    ).resolves.toMatchObject({
      text: expect.stringMatching(/LLP is disabled/),
      mode: "rules",
    });
    await expect(
      caller({ ...user(owner), id: 104 }).ask({
        symbol: "RELIANCE",
        text: "Show the price of AAPL",
      })
    ).resolves.toMatchObject({
      text: expect.stringMatching(/U\.S\. equities: not connected/),
      evidence: null,
    });
  });

  it("masks paper Copilot activity for signed-out, wrong-owner and cron callers before any tape read", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const fetch = vi.fn(() => {
      throw new Error("Unexpected Copilot network request");
    });
    vi.stubGlobal("fetch", fetch);
    for (const identity of [
      null,
      user("other@example.invalid"),
      user(owner, true),
    ]) {
      await expect(
        caller(identity).ask({
          symbol: "RELIANCE",
          text: "What is the bot doing?",
        })
      ).rejects.toMatchObject({
        code: identity ? "FORBIDDEN" : "UNAUTHORIZED",
      });
    }
    expect(agentDesk.activity).not.toHaveBeenCalled();
    expect(agentDesk.status).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads only owner-checked saved activity for status and keeps ask rate limiting", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const fetch = vi.fn(() => {
      throw new Error("Unexpected Copilot network request");
    });
    vi.stubGlobal("fetch", fetch);
    const identity = { ...user(owner), id: 105 };
    vi.mocked(agentDesk.activity).mockResolvedValue({
      serverAt: Date.now(),
      state: "idle",
      activeSessionId: null,
      journal: [],
    });
    const api = caller(identity);
    await expect(
      api.ask({ symbol: "RELIANCE", text: "What is the bot doing?" })
    ).resolves.toMatchObject({
      mode: "rules",
      evidence: null,
      text: expect.stringMatching(/Paper bot state: idle/),
    });
    expect(agentDesk.activity).toHaveBeenCalledWith(identity);
    expect(agentDesk.activity).toHaveBeenCalledTimes(1);
    await expect(
      api.ask({ symbol: "RELIANCE", text: "bot status" })
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(agentDesk.activity).toHaveBeenCalledTimes(1);
    // A non-status question must not touch even a trapping activity mock.
    vi.mocked(agentDesk.activity).mockImplementation(() => {
      throw new Error("Must not load tape");
    });
    await expect(
      caller({ ...identity, id: 106 }).ask({
        symbol: "RELIANCE",
        text: "Explain strategy rules",
      })
    ).resolves.toMatchObject({ mode: "rules" });
    await expect(
      caller({ ...identity, id: 107 }).ask({
        symbol: "RELIANCE",
        text: "bot status and cancel my order",
      })
    ).resolves.toMatchObject({
      mode: "rules",
      text: expect.stringMatching(/cannot place, modify, or send orders/),
    });
    expect(agentDesk.activity).toHaveBeenCalledTimes(1);
    for (const fn of [agentDesk.status, agentDesk.start, agentDesk.pause])
      expect(fn).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("accepts only an optional owner cash-equity chart projection and preserves no-input callers", async () => {
  vi.stubEnv("LENS_OWNER_EMAIL", owner);
  const identity = user(owner),
    api = caller(identity);
  await api.agentStatus();
  expect(agentDesk.status).toHaveBeenLastCalledWith(identity);
  await api.agentStatus({ chartSymbol: "RELIANCE" });
  expect(agentDesk.status).toHaveBeenLastCalledWith(identity, {
    chartSymbol: "RELIANCE",
  });
  vi.mocked(agentDesk.status).mockClear();
  for (const value of [
    {},
    { chartSymbol: "NIFTY" },
    { chartSymbol: "INDIA VIX" },
    { chartSymbol: "AAPL" },
    { chartSymbol: "RELIANCE", side: "buy" },
  ])
    await expect(
      api.agentStatus(value as { chartSymbol: string })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  for (const identity of [
    null,
    user("other@example.invalid"),
    user(owner, true),
  ])
    await expect(
      caller(identity).agentStatus({ chartSymbol: "RELIANCE" })
    ).rejects.toMatchObject({ code: identity ? "FORBIDDEN" : "UNAUTHORIZED" });
  expect(agentDesk.status).not.toHaveBeenCalled();
});
