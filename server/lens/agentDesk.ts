import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { agentAccounts } from "../../drizzle/schema";
import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import type { StrategyId } from "../../shared/lensStrategy";
import { getDb } from "../db";
import { createAgentRuntime, type AgentStore } from "./agent";
import { createAgentState, type AgentObservation } from "./agentEngine";
import { buildDesk, DEFAULT_SYMBOL, hasPrivateFeedAccess } from "./desk";
import { disclosureSource } from "./disclosures";
import { deskSnapshot } from "./feed";

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Agent database unavailable");
  return db;
}

async function safeReadOrWrite<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    // Queries can embed private ledger JSON, so don't echo underlying driver errors.
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message:
        "Agent storage unavailable or its outcome is unknown. Refresh the desk to check the saved state.",
    });
  }
}

const store: AgentStore = {
  read(userId) {
    return safeReadOrWrite(async () => {
      const db = await database();
      const [row] = await db
        .select({ state: agentAccounts.state })
        .from(agentAccounts)
        .where(eq(agentAccounts.userId, userId))
        .limit(1);
      return row?.state;
    });
  },
  update(userId, create, apply) {
    return safeReadOrWrite(async () => {
      const db = await database();
      return db.transaction(async tx => {
        if (create)
          await tx
            .insert(agentAccounts)
            .values({ userId, state: createAgentState(Date.now()) })
            .onDuplicateKeyUpdate({ set: { userId } });
        const [row] = await tx
          .select({ state: agentAccounts.state })
          .from(agentAccounts)
          .where(eq(agentAccounts.userId, userId))
          .for("update");
        const change = apply(row?.state);
        if (change.state && change.state !== row?.state) {
          if (!row) throw new Error("Agent account has not been initialized");
          await tx
            .update(agentAccounts)
            .set({ state: change.state })
            .where(eq(agentAccounts.userId, userId));
        }
        return change.result;
      });
    });
  },
};

function observe(
  strategy: StrategyId,
  now: number
): ReadonlyMap<string, AgentObservation> {
  return new Map(
    AGENT_UNIVERSE.map(({ symbol }) => {
      const desk = buildDesk(symbol, true, now);
      return [
        symbol,
        {
          quote: desk.quotes.find(q => q.symbol === symbol),
          signal: desk.signals[strategy],
          meanRangeBps: desk.evidence.features?.meanRangeBps10 ?? null,
          confirmedAt: desk.evidence.features?.confirmedAt ?? null,
        },
      ];
    })
  );
}

// Not started at boot and no route can submit an order to a broker.
export const agentDesk = createAgentRuntime({
  store,
  ownerAllowed: hasPrivateFeedAccess,
  tokenConfigured: () => Boolean(process.env.UPSTOX_ANALYTICS_TOKEN?.trim()),
  observe,
  disclosureSnapshot: disclosureSource.snapshot,
  refreshDisclosures: disclosureSource.refresh,
  quotes: now =>
    new Map(
      deskSnapshot(DEFAULT_SYMBOL, true, now).quotes.map(q => [q.symbol, q])
    ),
  onError: () =>
    console.warn(
      "[NSE Lens] Autonomous paper session stopped after an uncertain cycle; inspect the session journal."
    ),
});
