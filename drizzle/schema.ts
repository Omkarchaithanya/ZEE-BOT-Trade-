import {
  bigint,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import type { AgentDecision, AgentSession } from "../shared/lensAgent";
import type { StrategyId } from "../shared/lensStrategy";

/**
 * Core user table backing auth flow.
 * Extend this file with additional tables as your product grows.
 * Columns use camelCase to match both database fields and generated types.
 */
export const users = mysqlTable("users", {
  /**
   * Surrogate primary key. Auto-incremented numeric value managed by the database.
   * Use this for relations between tables.
   */
  id: int("id").autoincrement().primaryKey(),
  /** Manus OAuth identifier (openId) returned from the OAuth callback. Unique per user. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/** All persisted simulated currency is integer paise; never real money. */
export type PaperLedgerState = {
  cashPaise: number;
  realizedPaise: number;
  positions: Record<string, { quantity: number; costBasisPaise: number }>;
  paused: boolean;
  dayKey: string;
  dayBaselinePaise: number | null;
  dayLocked: boolean;
};

export const paperAccounts = mysqlTable("paper_accounts", {
  userId: int("userId")
    .primaryKey()
    .references(() => users.id),
  state: json("state").$type<PaperLedgerState>().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Append-only through the application. Request IDs are scoped to the owner. */
export const paperEvents = mysqlTable(
  "paper_events",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    requestId: varchar("requestId", { length: 96 }).notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
    symbol: varchar("symbol", { length: 64 }).notNull(),
    side: mysqlEnum("side", ["buy", "sell"]).notNull(),
    quantity: bigint("quantity", { mode: "number" }).notNull(),
    outcome: mysqlEnum("outcome", ["filled", "blocked"]).notNull(),
    reason: varchar("reason", { length: 255 }).notNull(),
    pricePaise: bigint("pricePaise", { mode: "number" }),
    feePaise: bigint("feePaise", { mode: "number" }),
    quoteAt: bigint("quoteAt", { mode: "number" }),
  },
  table => [
    uniqueIndex("paper_events_owner_request").on(table.userId, table.requestId),
  ]
);

export type AgentLedgerState = {
  revision: number;
  paused: boolean;
  run: (AgentSession & { runtimeId: string }) | null;
  freshUntil: number | null;
  portfolioStrategy: StrategyId | null;
  book: PaperLedgerState;
  lastBarAt: Record<string, number>;
  /** Optional for old rows. Distinct from the cursor for model signals. */
  lastAttemptMinute?: Record<string, number>;
  lastAttemptPacketAt?: Record<string, number>;
  pendingExits: Record<string, number>;
  decisions: AgentDecision[];
  journal: AgentDecision[];
  counts: { buys: number; sells: number; blocked: number };
};

/** A single owner row serializes arm, pause, decisions and virtual fills. */
export const agentAccounts = mysqlTable("agent_accounts", {
  userId: int("userId")
    .primaryKey()
    .references(() => users.id),
  state: json("state").$type<AgentLedgerState>().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
