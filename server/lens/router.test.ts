import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "../_core/context";
import type { AuthenticatedUser } from "../_core/sdk";
import { lensRouter } from "./router";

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
      text: expect.stringMatching(/unsupported instrument/),
      evidence: null,
    });
    await expect(
      caller(user(owner)).paperTicket({ requestId: "not-a-uuid" })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
