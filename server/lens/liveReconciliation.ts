import { INSTRUMENTS, istDate } from "../../shared/lensMarket";
import {
  isCancellableLiveOrder,
  isTerminalLiveOrder,
  LIVE_ORDER_STATUSES,
} from "../../shared/liveExecution";
import type { LiveOrderRecord } from "../../drizzle/schema";
import type { BrokerSnapshot } from "./liveBroker";

const CHANGE_CONFIRMATION_MS = 20_000;

export type LiveOrderPatch = Partial<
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
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const paise = (s: string | null) => {
  if (s === null || !/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction = ""] = s.split(".");
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(value) ? value : null;
};
const terminal = (s: string) =>
  isTerminalLiveOrder(s as LiveOrderRecord["status"]);
const isin = (token: string) =>
  /^(?:NSE|BSE)_EQ\|(INE[A-Z0-9]{9})$/.exec(token)?.[1] ?? null;

/** A reserve, not a fee assertion or synthetic fill: deliberately rounds risk upward.
 * Retained against marked P&L and new-buy cash; actual contract-note charges may differ. */
export function liveCostReservePaise(notional: number): number {
  return 10_000 + Math.ceil(notional / 100);
}

export function reconcileOrders(
  local: readonly LiveOrderRecord[],
  snapshot: BrokerSnapshot,
  now: number
): {
  updates: Array<{ id: string; patch: LiveOrderPatch }>;
  orders: LiveOrderRecord[];
  blocker: string | null;
  cancellableIds: ReadonlySet<string>;
} {
  const updates: Array<{ id: string; patch: LiveOrderPatch }> = [];
  const orders = local.map(o => ({ ...o }));
  const cancellableIds = new Set<string>();
  let blocker: string | null = null;
  const block = (reason: string) => {
    blocker ??= reason;
  };
  if (
    ![now, snapshot.startedAt, snapshot.observedAt].every(
      at => Number.isSafeInteger(at) && at > 0
    ) ||
    snapshot.startedAt > snapshot.observedAt ||
    snapshot.observedAt > now ||
    now - snapshot.startedAt >= 5_000
  )
    return {
      updates,
      orders,
      blocker: "Broker snapshot is not current or has invalid clocks.",
      cancellableIds,
    };
  const seenBroker = new Set<string>();
  const ids = new Set<string>();
  const tags = new Set<string>();
  for (const remote of snapshot.orders) {
    if (
      !remote.orderId ||
      ids.has(remote.orderId) ||
      (remote.tag && tags.has(remote.tag))
    )
      block("Duplicate broker order ID or client tag.");
    ids.add(remote.orderId);
    if (remote.tag) tags.add(remote.tag);
  }
  const tradeIds = new Set<string>();
  for (const trade of snapshot.trades) {
    if (!trade.tradeId || tradeIds.has(trade.tradeId))
      block("Duplicate or missing broker trade ID.");
    tradeIds.add(trade.tradeId);
  }
  for (let i = 0; i < orders.length; i++) {
    const order = orders[i];
    // Daily broker books cannot prove old orders. Old terminal audit is never rewritten.
    if (istDate(order.requestedAt) !== istDate(now) && terminal(order.status))
      continue;
    if (
      istDate(order.requestedAt) !== istDate(now) ||
      order.requestedAt > now
    ) {
      block(
        "Unresolved order from another trading date; overnight inventory is not adopted."
      );
      continue;
    }
    const matches = snapshot.orders.filter(
      o =>
        (order.brokerOrderId && o.orderId === order.brokerOrderId) ||
        o.tag === order.clientOrderId
    );
    if (order.status === "not sent") {
      // A positively fenced-out reservation consumed its attempt locally. The
      // broker must never have an order for it; any contrary evidence is unsafe.
      if (
        order.brokerOrderId !== null ||
        order.pendingAction !== null ||
        order.filledQuantity !== 0 ||
        order.averagePrice !== null ||
        (order.fillReceipts?.length ?? 0) !== 0 ||
        matches.length
      )
        block(
          "Broker evidence contradicts an intent known not to have been sent."
        );
      continue;
    }
    if (matches.length !== 1) {
      block("Bot order missing or ambiguous in the daily broker book.");
      continue;
    }
    const remote = matches[0];
    if (seenBroker.has(remote.orderId)) {
      block("One broker order matches multiple local orders.");
      continue;
    }
    seenBroker.add(remote.orderId);
    const originalQuantity = remote.quantity === order.quantity;
    const reducedQuantity =
      order.pendingAction?.kind === "reduce" &&
      remote.quantity === order.pendingAction.quantity &&
      remote.quantity <= order.quantity;
    if (
      (order.brokerOrderId && remote.orderId !== order.brokerOrderId) ||
      (remote.tag !== null && remote.tag !== order.clientOrderId) ||
      remote.instrumentToken !== order.instrumentToken ||
      remote.side !== order.side ||
      order.product !== "D" ||
      remote.product !== "D" ||
      order.orderType !== "LIMIT" ||
      remote.orderType !== "LIMIT" ||
      remote.validity !== "DAY" ||
      remote.isAmo !== false ||
      !Number.isSafeInteger(remote.pricePaise) ||
      remote.pricePaise <= 0 ||
      remote.pricePaise !== paise(order.price) ||
      (!originalQuantity && !reducedQuantity) ||
      !count(remote.quantity) ||
      remote.quantity <= 0 ||
      !count(remote.filledQuantity) ||
      !count(remote.pendingQuantity) ||
      remote.filledQuantity > remote.quantity ||
      remote.pendingQuantity > remote.quantity - remote.filledQuantity
    ) {
      block("Broker order terms differ from immutable bot intent.");
      continue;
    }
    if (
      !(LIVE_ORDER_STATUSES as readonly string[]).includes(remote.status) ||
      remote.status === "not modified" ||
      remote.status === "not cancelled"
    ) {
      block("Broker lifecycle unknown or modification/cancellation refused.");
      continue;
    }
    if (
      remote.filledQuantity < order.filledQuantity ||
      (terminal(order.status) && remote.status !== order.status) ||
      ([
        "open",
        "modified",
        "cancel pending",
        "modify pending",
        "modify validation pending",
      ].includes(order.status) &&
        [
          "validation pending",
          "put order req received",
          "open pending",
        ].includes(remote.status)) ||
      (remote.status === "complete" &&
        remote.filledQuantity !== remote.quantity) ||
      (remote.status === "rejected" && remote.filledQuantity !== 0) ||
      (terminal(remote.status) && remote.pendingQuantity !== 0) ||
      (!terminal(remote.status) &&
        remote.pendingQuantity !== remote.quantity - remote.filledQuantity)
    ) {
      block("Broker lifecycle or fill quantity regressed/inconsistent.");
      continue;
    }
    const trades = snapshot.trades.filter(t => t.orderId === remote.orderId);
    if (
      trades.some(
        t =>
          t.instrumentToken !== order.instrumentToken ||
          t.product !== "D" ||
          t.side !== order.side ||
          !count(t.quantity) ||
          t.quantity <= 0 ||
          !Number.isSafeInteger(t.pricePaise) ||
          t.pricePaise <= 0 ||
          (order.side === "buy"
            ? t.pricePaise > remote.pricePaise
            : t.pricePaise < remote.pricePaise)
      )
    ) {
      block("Trade receipt does not match the bot limit order.");
      continue;
    }
    const quantity = trades.reduce((s, t) => s + t.quantity, 0);
    const value = trades.reduce((s, t) => s + t.quantity * t.pricePaise, 0);
    const previous = order.fillReceipts ?? [];
    if (
      !Number.isSafeInteger(value) ||
      quantity !== remote.filledQuantity ||
      (quantity > 0 &&
        (remote.averagePricePaise === null ||
          !Number.isFinite(remote.averagePricePaise) ||
          Math.abs(value / quantity - remote.averagePricePaise) > 1)) ||
      (quantity === 0 &&
        remote.averagePricePaise !== 0 &&
        remote.averagePricePaise !== null) ||
      previous.some(
        p =>
          !trades.some(
            t =>
              t.tradeId === p.tradeId &&
              t.quantity === p.quantity &&
              t.pricePaise === p.pricePaise
          )
      ) ||
      previous.reduce((s, t) => s + t.quantity, 0) !== order.filledQuantity
    ) {
      block("Missing, changed, or incompatible broker fill receipts/average.");
      continue;
    }
    const confirmedPending =
      order.pendingAction?.kind === "place" ||
      terminal(remote.status) ||
      (order.pendingAction?.kind === "reduce" &&
        reducedQuantity &&
        !originalQuantity);
    if (
      order.pendingAction &&
      !confirmedPending &&
      now - order.pendingAction.at >= CHANGE_CONFIRMATION_MS
    )
      block(
        "A broker order change remains unresolved. Verify in the official broker app; do not retry."
      );
    const patch: LiveOrderPatch = {
      brokerOrderId: remote.orderId,
      quantity: remote.quantity,
      status: remote.status,
      filledQuantity: quantity,
      averagePrice: quantity ? String(value / quantity / 100) : null,
      fillReceipts: trades.map(t => ({
        tradeId: t.tradeId,
        quantity: t.quantity,
        pricePaise: t.pricePaise,
      })),
      pendingAction: confirmedPending ? null : order.pendingAction,
      // Retain refusal/errors as audit; never manufacture a retry permission.
      lastError: order.lastError,
      updatedAt: now,
    };
    if (
      order.brokerOrderId !== patch.brokerOrderId ||
      order.quantity !== patch.quantity ||
      order.status !== patch.status ||
      order.filledQuantity !== patch.filledQuantity ||
      order.averagePrice !== patch.averagePrice ||
      order.pendingAction !== patch.pendingAction ||
      previous.length !== trades.length
    ) {
      updates.push({ id: order.id, patch });
      orders[i] = { ...order, ...patch };
    }
    if (
      remote.tag === order.clientOrderId &&
      isCancellableLiveOrder(remote.status) &&
      remote.pendingQuantity > 0 &&
      patch.pendingAction === null
    )
      cancellableIds.add(order.clientOrderId);
  }
  // All journal mismatches take precedence. A foreign open order alone blocks
  // placement and reduction, not cancellation of an independently matched tag.
  if (blocker) cancellableIds.clear();
  for (const remote of snapshot.orders) {
    if (!seenBroker.has(remote.orderId) && !terminal(remote.status))
      block("Foreign open or unknown account order blocks automatic writes.");
  }
  return { updates, orders, blocker, cancellableIds };
}

export function reconcileInventory(
  orders: readonly LiveOrderRecord[],
  snapshot: BrokerSnapshot,
  symbol: string,
  instrumentToken: string,
  now: number
): {
  quantity: number;
  avgEntryPaise: number | null;
  dayPnlPaise: number;
  hasBuyAttempt: boolean;
  blocker: string | null;
  openOrder: LiveOrderRecord | null;
} {
  let blocker: string | null = null;
  const block = (reason: string) => {
    blocker ??= reason;
  };
  if (
    ![now, snapshot.startedAt, snapshot.observedAt].every(
      at => Number.isSafeInteger(at) && at > 0
    ) ||
    snapshot.startedAt > snapshot.observedAt ||
    snapshot.observedAt > now ||
    now - snapshot.startedAt >= 5_000
  )
    block("Broker inventory snapshot is not current.");
  const selected = INSTRUMENTS.find(
    i => i.symbol === symbol && i.kind === "equity"
  );
  if (!selected || selected.key !== instrumentToken || !isin(instrumentToken))
    block("Selected NSE equity identity is not verified.");
  const today = orders.filter(o => istDate(o.requestedAt) === istDate(now));
  const own = today.filter(
    o => o.symbol === symbol && o.instrumentToken === instrumentToken
  );
  const buys = today.filter(o => o.side === "buy");
  const open = orders.filter(o => !terminal(o.status));
  const openOrder =
    open.find(
      o => o.symbol === symbol && o.instrumentToken === instrumentToken
    ) ?? null;
  if (open.length > 1 || open.some(o => o !== openOrder))
    block("Another bot order is unresolved.");
  if (buys.length > 1) block("More than one account-wide buy attempt today.");
  if (
    orders.some(
      o => !terminal(o.status) && istDate(o.requestedAt) !== istDate(now)
    )
  )
    block("Unresolved overnight order.");
  // Pilot requires no holdings in ANY allowlisted bot equity, including BSE aliases,
  // T+1 and pledged/collateral quantities; no overnight adoption at all.
  const allowedIsins = new Set(
    INSTRUMENTS.filter(i => i.kind === "equity").map(i => isin(i.key))
  );
  for (const h of snapshot.holdings) {
    if (
      ![h.quantity, h.t1Quantity, h.collateralQuantity].every(count) ||
      !h.isin
    )
      block("Unidentifiable or malformed holding.");
    if (
      allowedIsins.has(h.isin) &&
      h.quantity + h.t1Quantity + h.collateralQuantity > 0
    )
      block(
        "Existing allowlisted equity holding (including T+1/pledge) blocks the same-day pilot."
      );
  }
  const knownIds = new Set(today.map(o => o.brokerOrderId).filter(Boolean));
  for (const remote of snapshot.orders) {
    if (!knownIds.has(remote.orderId) && !terminal(remote.status))
      block("Foreign open or unknown account order.");
  }
  for (const t of snapshot.trades) {
    if (!isin(t.instrumentToken)) block("Unidentifiable account trade.");
    if (
      isin(t.instrumentToken) === isin(instrumentToken) &&
      !knownIds.has(t.orderId)
    )
      block("Foreign trade in the selected ISIN (including BSE).");
  }
  const totals = new Map<
    string,
    {
      buy: number;
      sell: number;
      buyValue: number;
      sellValue: number;
      reserve: number;
    }
  >();
  for (const o of today) {
    if (
      o.requestedAt > now ||
      !count(o.filledQuantity) ||
      o.filledQuantity > o.quantity
    )
      block("Invalid local bot fill lifecycle.");
    const receipts = o.fillReceipts ?? [];
    if (
      receipts.reduce((s, t) => s + t.quantity, 0) !== o.filledQuantity ||
      receipts.some(
        t =>
          !count(t.quantity) ||
          t.quantity <= 0 ||
          !Number.isSafeInteger(t.pricePaise) ||
          t.pricePaise <= 0
      )
    )
      block("Confirmed fill receipts required for bot inventory.");
    const value = receipts.reduce((s, t) => s + t.quantity * t.pricePaise, 0);
    const total = totals.get(o.instrumentToken) ?? {
      buy: 0,
      sell: 0,
      buyValue: 0,
      sellValue: 0,
      reserve: 0,
    };
    total[o.side] += o.filledQuantity;
    total[o.side === "buy" ? "buyValue" : "sellValue"] += value;
    if (o.filledQuantity) total.reserve += liveCostReservePaise(value);
    totals.set(o.instrumentToken, total);
  }
  for (const [token, t] of totals) {
    const positions = snapshot.positions.filter(
      p => p.instrumentToken === token && p.product === "D"
    );
    const p = positions[0];
    if (
      positions.length > 1 ||
      (t.buy || t.sell ? !p : false) ||
      (p &&
        (p.quantity !== t.buy - t.sell ||
          p.dayBuyQuantity !== t.buy ||
          p.daySellQuantity !== t.sell))
    )
      block(
        "Broker day position buy/sell totals differ from confirmed bot receipts."
      );
    if (t.sell > t.buy || t.buy > 5)
      block("Bot inventory exceeds the long-only five-share pilot.");
    if (token !== instrumentToken && t.buy !== t.sell)
      block("Another bot symbol has a current-day position.");
  }
  for (const p of snapshot.positions) {
    if (
      ![
        p.quantity,
        p.dayBuyQuantity,
        p.daySellQuantity,
        p.realisedPaise,
        p.unrealisedPaise,
      ].every(Number.isFinite)
    )
      block("Malformed broker position.");
    if (
      (p.quantity !== 0 || p.dayBuyQuantity !== 0 || p.daySellQuantity !== 0) &&
      (p.product !== "D" || !totals.has(p.instrumentToken))
    )
      block("Unmanaged account position; not adopted.");
  }
  const ownTotal = totals.get(instrumentToken);
  const quantity = ownTotal ? ownTotal.buy - ownTotal.sell : 0;
  const avgEntryPaise = ownTotal?.buy ? ownTotal.buyValue / ownTotal.buy : null;
  // Realised actual receipt proceeds minus allocated actual receipt basis. Remaining
  // inventory is marked at a verified current bid by policy, never broker last price.
  const dayPnlPaise = [...totals.values()].reduce(
    (s, t) =>
      s + t.sellValue - (t.buy ? (t.buyValue * t.sell) / t.buy : 0) - t.reserve,
    0
  );
  return {
    quantity,
    avgEntryPaise,
    dayPnlPaise: Math.floor(dayPnlPaise),
    hasBuyAttempt: buys.length > 0,
    blocker,
    openOrder,
  };
}
