import { randomUUID } from "node:crypto";
import {
  and,
  desc,
  eq,
  gt,
  gte,
  isNotNull,
  lt,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import {
  liveAudit,
  liveControls,
  liveOrders,
  type LiveControlRecord,
  type LiveOrderRecord,
} from "../../drizzle/schema";
import { TERMINAL_LIVE_STATUSES } from "../../shared/liveExecution";
import { getDb } from "../db";

export type ControlPatch = Partial<
  Pick<
    LiveControlRecord,
    | "armed"
    | "killSwitch"
    | "revision"
    | "run"
    | "reconciledAt"
    | "lastError"
    | "accountFingerprint"
    | "lastDecision"
    | "accountSummary"
    | "workerUntil"
  >
>;
export type OrderPatch = Partial<
  Pick<
    LiveOrderRecord,
    | "brokerOrderId"
    | "quantity"
    | "status"
    | "filledQuantity"
    | "averagePrice"
    | "lastError"
    | "pendingAction"
    | "fillReceipts"
    | "updatedAt"
  >
>;

export interface LiveOwnerTransaction {
  control: LiveControlRecord;
  relevant(dayStart: number): Promise<LiveOrderRecord[]>;
  hasPriorExposure(dayStart: number): Promise<boolean>;
  find(clientOrderId: string): Promise<LiveOrderRecord | undefined>;
  updateControl(patch: ControlPatch): Promise<void>;
  insertOrder(order: LiveOrderRecord): Promise<void>;
  updateOrder(id: string, patch: OrderPatch): Promise<void>;
  audit(
    event: string,
    at: number,
    payload: Record<string, unknown>,
    clientOrderId?: string
  ): Promise<void>;
}

export interface LiveStore {
  read(
    userId: number,
    dayStart: number
  ): Promise<{ control: LiveControlRecord | null; orders: LiveOrderRecord[] }>;
  locked<T>(
    userId: number,
    init: boolean,
    run: (state: LiveOwnerTransaction) => Promise<T>
  ): Promise<T>;
}

function relevantWhere(userId: number, dayStart: number) {
  return and(
    eq(liveOrders.userId, userId),
    or(
      gte(liveOrders.requestedAt, dayStart),
      notInArray(liveOrders.status, [...TERMINAL_LIVE_STATUSES]),
      isNotNull(liveOrders.pendingAction)
    )
  );
}

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Live storage unavailable");
  return db;
}

export const liveStore: LiveStore = {
  async read(userId, dayStart) {
    const db = await database();
    const [rows, recent, relevant] = await Promise.all([
      db
        .select()
        .from(liveControls)
        .where(eq(liveControls.userId, userId))
        .limit(1),
      db
        .select()
        .from(liveOrders)
        .where(eq(liveOrders.userId, userId))
        .orderBy(desc(liveOrders.requestedAt))
        .limit(32),
      db
        .select()
        .from(liveOrders)
        .where(relevantWhere(userId, dayStart))
        .orderBy(desc(liveOrders.requestedAt))
        .limit(251),
    ]);
    const merged = new Map(
      [...recent, ...relevant].map(order => [order.id, order])
    );
    // Put unresolved intents first even when they belong to a previous session.
    const orders = [...merged.values()]
      .sort((a, b) => {
        const unresolved = (order: LiveOrderRecord) =>
          Number(
            Boolean(order.pendingAction) ||
              !TERMINAL_LIVE_STATUSES.some(status => status === order.status)
          );
        return unresolved(b) - unresolved(a) || b.requestedAt - a.requestedAt;
      })
      .slice(0, 32);
    return { control: rows[0] ?? null, orders };
  },
  async locked(userId, init, run) {
    const db = await database();
    return db.transaction(async tx => {
      if (init)
        await tx
          .insert(liveControls)
          .values({ userId })
          .onDuplicateKeyUpdate({ set: { userId } });
      const [row] = await tx
        .select()
        .from(liveControls)
        .where(eq(liveControls.userId, userId))
        .for("update");
      if (!row) throw new Error("Live control row not initialized");
      const state: LiveOwnerTransaction = {
        control: row,
        relevant: dayStart =>
          tx
            .select()
            .from(liveOrders)
            .where(relevantWhere(userId, dayStart))
            .limit(251),
        async hasPriorExposure(dayStart) {
          const found = await tx
            .select({ instrumentToken: liveOrders.instrumentToken })
            .from(liveOrders)
            .where(
              and(
                eq(liveOrders.userId, userId),
                lt(liveOrders.requestedAt, dayStart),
                gt(liveOrders.filledQuantity, 0)
              )
            )
            .groupBy(liveOrders.instrumentToken)
            .having(
              sql`SUM(CASE WHEN ${liveOrders.side} = 'buy' THEN ${liveOrders.filledQuantity} ELSE -${liveOrders.filledQuantity} END) <> 0`
            )
            .limit(1);
          return found.length > 0;
        },
        async find(clientOrderId) {
          const [order] = await tx
            .select()
            .from(liveOrders)
            .where(
              and(
                eq(liveOrders.userId, userId),
                eq(liveOrders.clientOrderId, clientOrderId)
              )
            )
            .limit(1);
          return order;
        },
        async updateControl(patch) {
          await tx
            .update(liveControls)
            .set(patch)
            .where(eq(liveControls.userId, userId));
          Object.assign(state.control, patch);
        },
        async insertOrder(order) {
          if (order.userId !== userId)
            throw new Error("Mismatched live order owner");
          await tx.insert(liveOrders).values(order);
        },
        async updateOrder(id, patch) {
          await tx
            .update(liveOrders)
            .set(patch)
            .where(and(eq(liveOrders.userId, userId), eq(liveOrders.id, id)));
        },
        async audit(event, at, payload, clientOrderId) {
          await tx.insert(liveAudit).values({
            id: randomUUID(),
            userId,
            event,
            at,
            payload,
            clientOrderId: clientOrderId ?? null,
          });
        },
      };
      return run(state);
    });
  },
};
