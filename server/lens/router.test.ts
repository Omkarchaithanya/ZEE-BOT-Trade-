import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "../_core/context";
import type { AuthenticatedUser } from "../_core/sdk";
import type { BacktestInput } from "./backtest";
import { disclosureSource } from "./disclosures";
import { getMacroContext } from "./macro";
import { lensRouter } from "./router";

vi.mock("./disclosures", () => ({
  disclosureSource: { snapshot: vi.fn(), refresh: vi.fn() },
}));
vi.mock("./macro", () => ({ getMacroContext: vi.fn() }));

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
function caller(identity: AuthenticatedUser | null, controls = false) {
  return lensRouter.createCaller({
    req: controls
      ? {
          get: (header: string) =>
            header === "x-nse-lens-control" ? "1" : undefined,
          is: (mime: string) => mime === "application/json",
        }
      : {},
    res: {},
    user: identity,
  } as unknown as TrpcContext);
}
const owner = "owner@example.invalid";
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

afterEach(() => vi.unstubAllEnvs());

describe("private NSE Lens procedures", () => {
  it("requires the configured owner; no default workspace or login bypass", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", "");
    expect(await caller(user(owner)).deskAccess()).toEqual({
      privateMarketAccess: false,
      workspaceAccess: false,
      ownerId: null,
    });
    await expect(caller(null).paper()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(caller(user(owner)).paper()).rejects.toMatchObject({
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

  it("requires the owner and an explicit same-origin JSON marker for agent controls", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const config = {
      strategy: "trend",
      expectedRevision: 0,
      inputMode: "guarded",
    } as const;
    await expect(caller(null).agentStatus()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(
      caller(user("other@example.invalid")).agentStatus()
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller(user(owner, true)).agentPause()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(caller(user(owner)).agentStart(config)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(caller(user(owner)).agentPause()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      caller(user(owner), true).agentStart({ ...config, inputMode: undefined! })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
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

  it("blocks all new research and capture paths without the owner or an action marker", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const runId = "12a3d703-20ab-4d18-a25c-cd951183ecb2";
    const capture = {
      strategy: "trend",
      expectedRevision: 0,
      attested: true,
    } as const;
    const controls = (api: ReturnType<typeof caller>) => [
      api.shadowStart(capture),
      api.shadowStop({ expectedRevision: 0 }),
      api.shadowReplay({ runId }),
      api.shadowDrills(),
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
        [
          api.shadowStatus(),
          api.shadowSession({ runId }),
          api.shadowRuns({ beforeRunId: runId }),
          api.shadowFrames({ runId }),
          api.shadowInspect({ runId, sequence: 1 }),
          ...controls(api),
        ].map(result =>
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
    vi.stubEnv("LENS_SHADOW_CAPTURE_ALLOWED", "");
    const authorized = caller(user(owner), true);
    await expect(authorized.shadowSession({ runId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      authorized.shadowStart({ ...capture, attested: false as true })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(authorized.shadowDrills()).resolves.toMatchObject({
      ownerId: 101,
      scenarios: expect.any(Array),
    });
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
    await expect(
      caller(user(owner)).paperTicket({ requestId: "not-a-uuid" })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
