import {
  bigint,
  foreignKey,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import type { AgentDecision, AgentSession } from "../shared/lensAgent";
import type { ShadowRun } from "../shared/lensShadow";
import type { StrategyId } from "../shared/lensStrategy";
import type { TraderSessionRecord } from "../shared/traderPlaybook";
import type { ShadowFrame, ShadowProgress } from "../server/lens/shadowEngine";
import type {
  LiveAccountSummary,
  LiveAgentDecision,
  LiveAgentRun,
  LiveFillReceipt,
  LiveOrderStatus,
  LivePendingAction,
} from "../shared/liveExecution";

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
  /** Only the owner paper v2 delivery-cost model records ISIN debits here. */
  deliveryDpCharged?: string[];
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
  /** Original filled-entry completed-close invalidation; absent for pre-upgrade inventory. */
  entryInvalidations?: Record<
    string,
    { price: number; at: number; rule: StrategyId }
  >;
  decisions: AgentDecision[];
  /** Most recent versioned Agent book session; Pause retains its identity and close time. */
  bookSession?: TraderSessionRecord;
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

/** Owner control revision. Lock this row before a shadow run or frame mutation. */
export const shadowControls = mysqlTable("lens_shadow_controls", {
  userId: int("userId")
    .primaryKey()
    .references(() => users.id),
  revision: bigint("revision", { mode: "number" }).default(0).notNull(),
  activeRunId: varchar("activeRunId", { length: 36 }),
});

export const shadowRuns = mysqlTable(
  "lens_shadow_runs",
  {
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    runId: varchar("runId", { length: 36 }).notNull(),
    startedAt: bigint("startedAt", { mode: "number" }).notNull(),
    writer: varchar("writer", { length: 36 }).notNull(),
    run: json("run").$type<ShadowRun>().notNull(),
    progress: json("progress").$type<ShadowProgress>().notNull(),
  },
  table => [
    primaryKey({
      name: "lens_shadow_runs_owner_run",
      columns: [table.userId, table.runId],
    }),
    index("lens_shadow_runs_owner_started").on(table.userId, table.startedAt),
  ]
);

/** Append only; the composite parent key forbids cross-owner frame linkage. */
export const shadowFrames = mysqlTable(
  "lens_shadow_frames",
  {
    userId: int("userId").notNull(),
    runId: varchar("runId", { length: 36 }).notNull(),
    sequence: int("sequence").notNull(),
    frame: json("frame").$type<ShadowFrame>().notNull(),
  },
  table => [
    primaryKey({
      name: "lens_shadow_frames_owner_run_seq",
      columns: [table.userId, table.runId, table.sequence],
    }),
    foreignKey({
      name: "lens_shadow_frames_owner_run_fk",
      columns: [table.userId, table.runId],
      foreignColumns: [shadowRuns.userId, shadowRuns.runId],
    }),
  ]
);

export const liveControls = mysqlTable(
  "lens_live_controls",
  {
    userId: int("userId")
      .primaryKey()
      .references(() => users.id),
    armed: int("armed").notNull().default(0),
    killSwitch: int("killSwitch").notNull().default(1),
    revision: bigint("revision", { mode: "number" }).notNull().default(0),
    reconciledAt: bigint("reconciledAt", { mode: "number" }),
    lastError: text("lastError"),
    accountFingerprint: varchar("accountFingerprint", { length: 64 }),
    run: json("run").$type<LiveAgentRun & { workerId: string }>(),
    workerUntil: bigint("workerUntil", { mode: "number" }),
    lastDecision: json("lastDecision").$type<LiveAgentDecision>(),
    accountSummary: json("accountSummary").$type<LiveAccountSummary>(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    uniqueIndex("lens_live_controls_account").on(table.accountFingerprint),
  ]
);

export const liveOrders = mysqlTable(
  "lens_live_orders",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    clientOrderId: varchar("clientOrderId", { length: 96 }).notNull(),
    brokerOrderId: varchar("brokerOrderId", { length: 96 }),
    symbol: varchar("symbol", { length: 32 }).notNull(),
    instrumentToken: varchar("instrumentToken", { length: 96 }).notNull(),
    side: mysqlEnum("side", ["buy", "sell"]).notNull(),
    quantity: bigint("quantity", { mode: "number" }).notNull(),
    product: mysqlEnum("product", ["D", "I"]).notNull(),
    orderType: varchar("orderType", { length: 8 }).notNull(),
    price: varchar("price", { length: 32 }).notNull(),
    status: varchar("status", { length: 64 })
      .$type<LiveOrderStatus>()
      .notNull(),
    filledQuantity: bigint("filledQuantity", { mode: "number" })
      .notNull()
      .default(0),
    averagePrice: varchar("averagePrice", { length: 32 }),
    lastError: text("lastError"),
    requestedAt: bigint("requestedAt", { mode: "number" }).notNull(),
    updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
    accountFingerprint: varchar("accountFingerprint", { length: 64 }),
    pendingAction: json("pendingAction").$type<LivePendingAction>(),
    fillReceipts: json("fillReceipts").$type<LiveFillReceipt[]>(),
  },
  table => [
    uniqueIndex("lens_live_orders_owner_client").on(
      table.userId,
      table.clientOrderId
    ),
    index("lens_live_orders_owner_requested").on(
      table.userId,
      table.requestedAt
    ),
  ]
);

export const liveAudit = mysqlTable("lens_live_audit", {
  id: varchar("id", { length: 36 }).primaryKey(),
  userId: int("userId")
    .notNull()
    .references(() => users.id),
  clientOrderId: varchar("clientOrderId", { length: 96 }),
  event: varchar("event", { length: 64 }).notNull(),
  at: bigint("at", { mode: "number" }).notNull(),
  payload: json("payload").$type<Record<string, unknown>>().notNull(),
});

export type LiveControlRecord = typeof liveControls.$inferSelect;
export type LiveOrderRecord = typeof liveOrders.$inferSelect;
