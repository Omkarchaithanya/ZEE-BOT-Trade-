import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { agentAccounts } from "../../drizzle/schema";
import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import {
  STRATEGY_RULESET_VERSION_V2,
  type StrategyId,
} from "../../shared/lensStrategy";
import { getDb } from "../db";
import {
  createAgentRuntime,
  type AgentRuntimeObservation,
  type AgentStore,
} from "./agent";
import { createAgentState } from "./agentEngine";
import { createPaperAnalyst, makePaperAnalystCandidate } from "./aiAnalyst";
import { DEFAULT_SYMBOL, hasPrivateFeedAccess } from "./desk";
import { disclosureSource } from "./disclosures";
import { deskSnapshot, observeFeedProvenance } from "./feed";
import { scanPaperV2, type PaperScanInput } from "./paperScanner";
import { projectPaperChart } from "./paperChart";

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
  now: number,
  includeAnalyst = false
): ReadonlyMap<string, AgentRuntimeObservation> {
  const names = [
    ...AGENT_UNIVERSE.map(item => item.symbol),
    "NIFTY",
    "INDIA VIX",
  ];
  const startAt = Math.floor(now / 60_000) * 60_000 - 60_000;
  const evidence = new Map<string, PaperScanInput>();
  for (const symbol of names) {
    const { quotes, eligibleBars } = deskSnapshot(symbol, true, now);
    evidence.set(symbol, {
      quote: quotes.find(q => q.symbol === symbol),
      eligibleBars,
      ...observeFeedProvenance(symbol, startAt, now),
    });
  }
  return new Map(
    [...scanPaperV2(evidence, now)].map(([symbol, row]) => [
      symbol,
      {
        quote: row.quote,
        signal: row.signals[strategy],
        ruleStates: row.ruleStates,
        traderEvidence: row.traderEvidence[strategy],
        meanRangeBps: row.features?.meanRangeBps10 ?? null,
        confirmedAt: row.confirmedAt,
        regime: row.regime.state,
        fiveMinuteContext: row.fiveMinuteContext.state,
        ...(includeAnalyst && {
          analystCandidate: makePaperAnalystCandidate(
            symbol,
            strategy,
            row,
            now
          ),
        }),
      },
    ])
  );
}

// Not started at boot and no route can submit an order to a broker.
export const agentDesk = createAgentRuntime({
  store,
  ruleset: STRATEGY_RULESET_VERSION_V2,
  ownerAllowed: hasPrivateFeedAccess,
  tokenConfigured: () => Boolean(process.env.UPSTOX_ANALYTICS_TOKEN?.trim()),
  observe,
  analyst: createPaperAnalyst(),
  disclosureSnapshot: disclosureSource.snapshot,
  refreshDisclosures: disclosureSource.refresh,
  chart: (symbol, now) => {
    const { quotes, eligibleBars } = deskSnapshot(symbol, true, now);
    const startAt = Math.floor(now / 60_000) * 60_000 - 60_000;
    return projectPaperChart(
      symbol,
      {
        quote: quotes.find(q => q.symbol === symbol),
        eligibleBars,
        ...observeFeedProvenance(symbol, startAt, now),
      },
      now
    );
  },
  quotes: now =>
    new Map(
      deskSnapshot(DEFAULT_SYMBOL, true, now).quotes.map(q => [q.symbol, q])
    ),
  onError: () =>
    console.warn(
      "[NSE Lens] Autonomous paper session stopped after an uncertain cycle; inspect the session journal."
    ),
});
