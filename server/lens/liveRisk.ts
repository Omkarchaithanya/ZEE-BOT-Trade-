import {
  DEFAULT_LIVE_RISK_LIMITS,
  type LiveOrderRequest,
  type LiveRiskDecision,
  type LiveRiskLimits,
  type LiveRiskSnapshot,
} from "../../shared/liveExecution";

export function evaluateLiveRisk(
  order: Pick<LiveOrderRequest, "quantity" | "side" | "price" | "symbol">,
  snapshot: LiveRiskSnapshot,
  limits: LiveRiskLimits = DEFAULT_LIVE_RISK_LIMITS
): LiveRiskDecision {
  if (!Number.isSafeInteger(order.quantity) || order.quantity <= 0)
    return { allowed: false, reason: "Quantity must be a positive integer." };
  if (order.quantity > limits.maxQuantity)
    return { allowed: false, reason: "Quantity exceeds the live maximum." };
  if (!Number.isFinite(order.price) || order.price <= 0)
    return {
      allowed: false,
      reason: "A positive limit/reference price is required.",
    };
  const notional = Math.ceil(order.price * 100) * order.quantity;
  if (
    !Number.isSafeInteger(notional) ||
    notional > limits.maxOrderNotionalPaise
  )
    return { allowed: false, reason: "Order notional exceeds the live limit." };
  if (snapshot.openOrders >= limits.maxOpenOrders)
    return { allowed: false, reason: "Another live order is already open." };
  if (snapshot.dayRealizedPaise <= -limits.dailyLossLimitPaise)
    return {
      allowed: false,
      reason: "Daily loss kill limit has been reached.",
    };
  if (
    snapshot.grossExposurePaise + (order.side === "buy" ? notional : 0) >
    limits.maxGrossExposurePaise
  )
    return {
      allowed: false,
      reason: "Gross exposure limit would be exceeded.",
    };
  if (
    order.side === "buy" &&
    snapshot.symbolExposurePaise + notional > limits.maxSymbolExposurePaise
  )
    return {
      allowed: false,
      reason: "Symbol exposure limit would be exceeded.",
    };
  if (
    snapshot.availableMarginRupees !== null &&
    order.side === "buy" &&
    snapshot.availableMarginRupees * 100 < notional
  )
    return {
      allowed: false,
      reason: "Broker available margin is below order notional.",
    };
  return { allowed: true, reason: "passed" };
}
