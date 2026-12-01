import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "../_core/context";
import type { AuthenticatedUser } from "../_core/sdk";
import type { BacktestInput } from "./backtest";
import { getMacroContext } from "./macro";
import { lensRouter } from "./router";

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
function caller(identity: AuthenticatedUser | null) {
  return lensRouter.createCaller({
    req: {},
    res: {},
    user: identity,
  } as TrpcContext);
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

  it("requires the owner and an explicit same-origin JSON marker for agent controls", async () => {
    vi.stubEnv("LENS_OWNER_EMAIL", owner);
    const config = { strategy: "trend" as const, expectedRevision: 0 };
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
