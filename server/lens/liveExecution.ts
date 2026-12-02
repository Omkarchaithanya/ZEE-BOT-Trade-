import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { liveAudit, liveControls, liveOrders } from "../../drizzle/schema";
import { INSTRUMENTS } from "../../shared/lensMarket";
import {
  DEFAULT_LIVE_RISK_LIMITS,
  LIVE_EXECUTION_VERSION,
  type LiveOrderModifyRequest,
  type LiveExecutionStatus,
  type LiveOrderRequest,
} from "../../shared/liveExecution";
import { getDb } from "../db";
import { evaluateLiveRisk } from "./liveRisk";
import { liveBrokerConfigured, UpstoxBrokerAdapter } from "./liveBroker";

const ENABLED = () => process.env.LIVE_TRADING_ENABLED?.trim() === "true";
const CONFIRMATION = () => process.env.LIVE_TRADING_CONFIRMATION?.trim() || "";
const supported = new Map(
  INSTRUMENTS.filter(item => item.casEligible).map(item => [item.symbol, item])
);
const openStatuses = new Set([
  "validation pending",
  "modify pending",
  "trigger pending",
  "put order req received",
  "open",
  "cancel pending",
  "open pending",
]);

async function database() {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Live execution database is unavailable.",
    });
  return db;
}

async function control(userId: number) {
  const db = await database();
  await db
    .insert(liveControls)
    .values({ userId })
    .onDuplicateKeyUpdate({ set: { userId } });
  const [row] = await db
    .select()
    .from(liveControls)
    .where(eq(liveControls.userId, userId))
    .limit(1);
  if (!row) throw new Error("Live execution control is unavailable.");
  return row;
}

function publicStatus(
  row: Awaited<ReturnType<typeof control>>
): LiveExecutionStatus {
  return {
    enabled: ENABLED(),
    configured: liveBrokerConfigured(),
    armed: row.armed === 1,
    killSwitch: row.killSwitch === 1,
    reconciledAt: row.reconciledAt,
    lastError: row.lastError,
    limits: DEFAULT_LIVE_RISK_LIMITS,
    version: LIVE_EXECUTION_VERSION,
  };
}

async function audit(
  userId: number,
  event: string,
  payload: Record<string, unknown>,
  clientOrderId?: string
) {
  const db = await database();
  await db.insert(liveAudit).values({
    id: randomUUID(),
    userId,
    clientOrderId: clientOrderId ?? null,
    event,
    at: Date.now(),
    payload,
  });
}

function assertOwner(userId: number) {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Configured owner access is required.",
    });
}

function assertActivation(confirmation: string) {
  if (!ENABLED())
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Live trading is disabled. Set LIVE_TRADING_ENABLED=true only after broker and risk acceptance.",
    });
  if (!liveBrokerConfigured())
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Separate broker access token is not configured.",
    });
  if (confirmation !== CONFIRMATION() || confirmation !== "ENABLE_LIVE_TRADING")
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Explicit live-trading activation confirmation did not match.",
    });
}

export async function liveStatus(userId: number) {
  assertOwner(userId);
  return publicStatus(await control(userId));
}

export async function setLiveKillSwitch(userId: number, enabled: boolean) {
  assertOwner(userId);
  if (!enabled && (!ENABLED() || !liveBrokerConfigured()))
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Live trading must be explicitly enabled and broker-configured before disabling the kill switch.",
    });
  const row = await control(userId);
  const db = await database();
  const next = enabled ? { killSwitch: 1, armed: 0 } : { killSwitch: 0 };
  await db
    .update(liveControls)
    .set(next)
    .where(eq(liveControls.userId, userId));
  await audit(userId, enabled ? "kill_switch_on" : "kill_switch_off", {
    previous: row.killSwitch === 1,
    enabled,
  });
  return publicStatus({ ...row, ...next });
}

export async function armLive(userId: number, confirmation: string) {
  assertOwner(userId);
  assertActivation(confirmation);
  const row = await control(userId);
  if (row.killSwitch === 1)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Turn off the live kill switch before arming.",
    });
  const db = await database();
  await db
    .update(liveControls)
    .set({ armed: 1, revision: row.revision + 1 })
    .where(eq(liveControls.userId, userId));
  await audit(userId, "armed", { revision: row.revision + 1 });
  return publicStatus({ ...row, armed: 1, revision: row.revision + 1 });
}

export async function disarmLive(userId: number) {
  assertOwner(userId);
  const row = await control(userId);
  const db = await database();
  await db
    .update(liveControls)
    .set({ armed: 0, revision: row.revision + 1 })
    .where(eq(liveControls.userId, userId));
  await audit(userId, "disarmed", { revision: row.revision + 1 });
  return publicStatus({ ...row, armed: 0, revision: row.revision + 1 });
}

export async function reconcileLive(userId: number) {
  assertOwner(userId);
  const row = await control(userId);
  if (!ENABLED() || !liveBrokerConfigured())
    return {
      status: publicStatus(row),
      orders: [],
      positions: [],
      funds: null,
    };
  const broker = new UpstoxBrokerAdapter();
  try {
    const [orders, positions, funds] = await Promise.all([
      broker.orderBook(),
      broker.positions(),
      broker.funds(),
    ]);
    const db = await database();
    const local = await db
      .select()
      .from(liveOrders)
      .where(eq(liveOrders.userId, userId))
      .orderBy(desc(liveOrders.updatedAt))
      .limit(200);
    for (const order of local) {
      const remote = order.brokerOrderId
        ? orders.find(item => item.orderId === order.brokerOrderId)
        : undefined;
      if (remote)
        await db
          .update(liveOrders)
          .set({
            status: remote.status,
            filledQuantity: remote.filledQuantity,
            averagePrice: String(remote.averagePrice),
            lastError: remote.statusMessage,
          })
          .where(eq(liveOrders.id, order.id));
    }
    const reconciledAt = Date.now();
    await db
      .update(liveControls)
      .set({ reconciledAt, lastError: null })
      .where(eq(liveControls.userId, userId));
    await audit(userId, "reconciled", {
      orderCount: orders.length,
      positionCount: positions.length,
      reconciledAt,
    });
    return {
      status: publicStatus({ ...row, reconciledAt, lastError: null }),
      orders,
      positions,
      funds,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Broker reconciliation failed.";
    const db = await database();
    await db
      .update(liveControls)
      .set({ lastError: message, armed: 0 })
      .where(eq(liveControls.userId, userId));
    await audit(userId, "reconcile_failed", { message });
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Broker reconciliation failed; live execution was disarmed.",
    });
  }
}

export async function submitLive(userId: number, input: LiveOrderRequest) {
  assertOwner(userId);
  assertActivation("ENABLE_LIVE_TRADING");
  const row = await control(userId);
  if (row.killSwitch === 1 || row.armed !== 1)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Live execution is not armed or the kill switch is on.",
    });
  const instrument = supported.get(input.symbol);
  if (!instrument || instrument.key !== input.instrumentToken)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Instrument is not an allowlisted NSE cash equity.",
    });
  const broker = new UpstoxBrokerAdapter();
  const db = await database();
  const [existing] = await db
    .select()
    .from(liveOrders)
    .where(
      and(
        eq(liveOrders.userId, userId),
        eq(liveOrders.clientOrderId, input.clientOrderId)
      )
    )
    .limit(1);
  if (existing) return existing;
  const reconciled = await reconcileLive(userId);
  const positions = reconciled.positions;
  const current = positions.find(
    position => position.instrumentToken === input.instrumentToken
  );
  const snapshot = {
    availableMarginRupees: reconciled.funds?.availableMargin ?? null,
    grossExposurePaise: positions.reduce(
      (sum, position) =>
        sum +
        Math.max(0, position.quantity) *
          Math.max(0, position.lastPrice ?? 0) *
          100,
      0
    ),
    symbolExposurePaise:
      Math.max(0, current?.quantity ?? 0) *
      Math.max(0, current?.lastPrice ?? input.price) *
      100,
    dayRealizedPaise: Math.round(
      positions.reduce((sum, position) => sum + position.realised, 0) * 100
    ),
    openOrders: reconciled.orders.filter(order =>
      openStatuses.has(order.status)
    ).length,
    reconciledAt: reconciled.status.reconciledAt ?? 0,
  };
  const risk = evaluateLiveRisk(input, snapshot);
  if (!risk.allowed)
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: risk.reason });
  const now = Date.now();
  const record = {
    id: randomUUID(),
    userId,
    clientOrderId: input.clientOrderId,
    brokerOrderId: null,
    symbol: input.symbol,
    instrumentToken: input.instrumentToken,
    side: input.side,
    quantity: input.quantity,
    product: input.product,
    orderType: input.orderType,
    price: String(input.price),
    status: "put order req received" as const,
    filledQuantity: 0,
    averagePrice: null,
    lastError: null,
    requestedAt: now,
    updatedAt: now,
  };
  await db.insert(liveOrders).values(record);
  await audit(
    userId,
    "place_requested",
    {
      ...input,
      accessToken: undefined,
      risk,
      reconciledAt: snapshot.reconciledAt,
    },
    input.clientOrderId
  );
  try {
    const placed = await broker.place(input);
    await db
      .update(liveOrders)
      .set({ brokerOrderId: placed.orderId, updatedAt: Date.now() })
      .where(eq(liveOrders.id, record.id));
    await audit(
      userId,
      "broker_accepted",
      { brokerOrderId: placed.orderId },
      input.clientOrderId
    );
    return { ...record, brokerOrderId: placed.orderId };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Broker order outcome is uncertain.";
    await db
      .update(liveOrders)
      .set({ status: "unknown", lastError: message, updatedAt: Date.now() })
      .where(eq(liveOrders.id, record.id));
    await audit(
      userId,
      "broker_outcome_uncertain",
      { message },
      input.clientOrderId
    );
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Broker order outcome is uncertain. Reconcile before retrying this client order ID.",
    });
  }
}

export async function liveOrdersForOwner(userId: number) {
  assertOwner(userId);
  const db = await database();
  return db
    .select()
    .from(liveOrders)
    .where(eq(liveOrders.userId, userId))
    .orderBy(desc(liveOrders.updatedAt))
    .limit(100);
}

export async function modifyLive(
  userId: number,
  input: LiveOrderModifyRequest
) {
  assertOwner(userId);
  assertActivation("ENABLE_LIVE_TRADING");
  const db = await database();
  const [record] = await db
    .select()
    .from(liveOrders)
    .where(
      and(
        eq(liveOrders.userId, userId),
        eq(liveOrders.brokerOrderId, input.orderId)
      )
    )
    .limit(1);
  if (!record)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Owner-scoped live order was not found.",
    });
  const reconciled = await reconcileLive(userId);
  const remote = reconciled.orders.find(
    order => order.orderId === input.orderId
  );
  if (!remote || !openStatuses.has(remote.status))
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Only a freshly reconciled open order can be modified.",
    });
  try {
    await new UpstoxBrokerAdapter().modify(input.orderId, {
      quantity: input.quantity,
      order_type: input.orderType,
      price:
        input.orderType === "MARKET" || input.orderType === "SL-M"
          ? 0
          : input.price,
      trigger_price: input.triggerPrice,
      validity: input.validity,
      disclosed_quantity: input.disclosedQuantity,
    });
    await db
      .update(liveOrders)
      .set({
        quantity: input.quantity,
        orderType: input.orderType,
        price: String(input.price),
        status: "modify pending",
        updatedAt: Date.now(),
        lastError: null,
      })
      .where(eq(liveOrders.id, record.id));
    await audit(userId, "modify_requested", {
      orderId: input.orderId,
      patch: input,
    });
    return { ok: true };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Broker modify outcome is uncertain.";
    await db
      .update(liveOrders)
      .set({ status: "unknown", lastError: message, updatedAt: Date.now() })
      .where(eq(liveOrders.id, record.id));
    await audit(userId, "modify_outcome_uncertain", {
      orderId: input.orderId,
      message,
    });
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Broker modify outcome is uncertain. Reconcile before retrying.",
    });
  }
}

export async function cancelLive(userId: number, orderId: string) {
  assertOwner(userId);
  assertActivation("ENABLE_LIVE_TRADING");
  const db = await database();
  const [record] = await db
    .select()
    .from(liveOrders)
    .where(
      and(eq(liveOrders.userId, userId), eq(liveOrders.brokerOrderId, orderId))
    )
    .limit(1);
  if (!record)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Owner-scoped live order was not found.",
    });
  const reconciled = await reconcileLive(userId);
  const remote = reconciled.orders.find(order => order.orderId === orderId);
  if (!remote || !openStatuses.has(remote.status))
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Only a freshly reconciled open order can be cancelled.",
    });
  try {
    await new UpstoxBrokerAdapter().cancel(orderId);
    await db
      .update(liveOrders)
      .set({ status: "cancel pending", updatedAt: Date.now(), lastError: null })
      .where(eq(liveOrders.id, record.id));
    await audit(userId, "cancel_requested", { orderId });
    return { ok: true };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Broker cancel outcome is uncertain.";
    await db
      .update(liveOrders)
      .set({ status: "unknown", lastError: message, updatedAt: Date.now() })
      .where(eq(liveOrders.id, record.id));
    await audit(userId, "cancel_outcome_uncertain", { orderId, message });
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Broker cancel outcome is uncertain. Reconcile before retrying.",
    });
  }
}
