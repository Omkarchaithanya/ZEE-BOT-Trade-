import { INSTRUMENTS, istDate } from "../../shared/lensMarket";
import {
  isCancellableLiveOrder,
  LIVE_AGENT_CAPS,
  type LiveAgentRun,
} from "../../shared/liveExecution";
import type { buildDesk } from "./desk";
import type { BrokerSnapshot } from "./liveBroker";
import {
  reviewEntryContext,
  type DisclosurePolicyInput,
} from "./disclosureGate";
import {
  liveCostReservePaise,
  type reconcileInventory,
} from "./liveReconciliation";

/** No holiday guess: a weekday window is necessary, never sufficient. The live
 * broker stream and completed NSE evidence must independently qualify trading. */
export function liveOrderWindow(now: number): boolean {
  if (!Number.isSafeInteger(now) || now <= 0) return false;
  const d = new Date(now + 330 * 60_000);
  const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
  return (
    d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && minute >= 555 && minute < 910
  );
}

/** Reject invalid starts, rather than silently scheduling an overnight run.
 * A numeric deadline lets the caller validate before its storage CAS. */
export function liveRunDeadline(
  now: number,
  durationMinutes: number
): number | null {
  if (
    !liveOrderWindow(now) ||
    !Number.isSafeInteger(durationMinutes) ||
    durationMinutes < LIVE_AGENT_CAPS.minDurationMinutes ||
    durationMinutes > LIVE_AGENT_CAPS.durationMinutes
  ) {
    return null;
  }
  const local = new Date(now + 330 * 60_000);
  if (local.getUTCHours() * 60 + local.getUTCMinutes() >= 900) return null;
  const cutoff = Date.parse(`${istDate(now)}T15:10:00+05:30`);
  return Math.min(now + durationMinutes * 60_000, cutoff);
}

export type LivePolicyDesk = Pick<
  ReturnType<typeof buildDesk>,
  "state" | "evidence" | "signals" | "eligibility"
>;
export type LiveAction =
  | { action: "wait"; reason: string }
  | {
      action: "buy" | "sell";
      reason: string;
      quantity: number;
      pricePaise: number;
    }
  | { action: "cancel"; reason: string; clientOrderId: string };
const fresh = (at: number, now: number) =>
  Number.isSafeInteger(at) && at > 0 && at <= now && now - at < 5_000;
const exactPaise = (
  value: number | null | undefined,
  tick: number
): number | null => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
    return null;
  const p = Math.round(value * 100);
  return Math.abs(value * 100 - p) < 0.000001 &&
    Number.isSafeInteger(p) &&
    p % tick === 0
    ? p
    : null;
};

export function pickLiveAction({
  run,
  now,
  snapshot,
  inventory,
  desk,
  disclosures,
  cancelForSafety = false,
}: {
  run: LiveAgentRun;
  now: number;
  snapshot: BrokerSnapshot;
  inventory: ReturnType<typeof reconcileInventory>;
  desk: LivePolicyDesk;
  disclosures?: DisclosurePolicyInput;
  cancelForSafety?: boolean;
}): LiveAction {
  const wait = (reason: string): LiveAction => ({ action: "wait", reason });
  if (!liveOrderWindow(now))
    return wait(
      "Outside the safe regular NSE live-order window (09:15–15:10 IST weekdays)."
    );
  const selected = INSTRUMENTS.find(
    i =>
      i.kind === "equity" &&
      i.symbol === run.symbol &&
      i.key === run.instrumentToken
  );
  if (
    !selected ||
    !Number.isSafeInteger(run.startedAt) ||
    run.startedAt > now ||
    istDate(run.startedAt) !== istDate(now) ||
    !liveOrderWindow(run.startedAt) ||
    run.startedAt >= Date.parse(`${istDate(now)}T15:00:00+05:30`) ||
    !Number.isSafeInteger(run.until) ||
    run.until <= run.startedAt ||
    run.until > Date.parse(`${istDate(now)}T15:10:00+05:30`) ||
    run.until - run.startedAt > LIVE_AGENT_CAPS.durationMinutes * 60_000 ||
    !Number.isSafeInteger(run.tickPaise) ||
    run.tickPaise <= 0 ||
    !Number.isSafeInteger(run.freezeQuantity) ||
    run.freezeQuantity <= 0 ||
    !Number.isFinite(run.maxOrderRupees) ||
    run.maxOrderRupees <= 0 ||
    run.maxOrderRupees > LIVE_AGENT_CAPS.maxOrderRupees ||
    !Number.isFinite(run.dailyLossRupees) ||
    run.dailyLossRupees <= 0 ||
    run.dailyLossRupees > LIVE_AGENT_CAPS.dailyLossRupees
  )
    return wait("Invalid or unsafe recorded live run.");
  if (
    !fresh(snapshot.startedAt, now) ||
    !fresh(snapshot.observedAt, now) ||
    snapshot.startedAt > snapshot.observedAt
  )
    return wait("Fresh complete broker reconciliation required.");
  const open = inventory.openOrder;
  // Cancellation is the ONLY permitted action in blocked/foreign account state,
  // and only for a verified bot order from this run. No replacement or retries.
  if (open) {
    if (open.pendingAction)
      return wait(
        "Broker action remains unconfirmed; do not retry or replace."
      );
    if (
      open.lastError ||
      !open.brokerOrderId ||
      open.symbol !== run.symbol ||
      open.instrumentToken !== run.instrumentToken ||
      open.requestedAt < run.startedAt ||
      !isCancellableLiveOrder(open.status) ||
      open.filledQuantity >= open.quantity
    )
      return wait(
        "Tracked order is not safely actionable for automatic cancellation."
      );
    const remote = snapshot.orders.find(
      o => o.orderId === open.brokerOrderId && o.tag === open.clientOrderId
    );
    if (
      !remote ||
      remote.status !== open.status ||
      remote.instrumentToken !== open.instrumentToken ||
      remote.side !== open.side ||
      remote.product !== "D" ||
      remote.orderType !== "LIMIT" ||
      remote.validity !== "DAY" ||
      remote.isAmo ||
      remote.pricePaise !== exactPaise(Number(open.price), run.tickPaise) ||
      remote.quantity !== open.quantity ||
      remote.filledQuantity !== open.filledQuantity
    )
      return wait("Cancellation requires a verified current bot lifecycle.");
    if (
      cancelForSafety ||
      now - open.requestedAt >= 30_000 ||
      now >= run.until - 5 * 60_000 ||
      snapshot.brokerKillSwitch
    )
      return {
        action: "cancel",
        clientOrderId: open.clientOrderId,
        reason:
          "Cancel the tracked working remainder; preserve confirmed partial fills and never replace.",
      };
    return wait(
      "Awaiting broker fills; tracked remainder has not reached the cancellation age."
    );
  }
  if (cancelForSafety) return wait("Account safety block prevents placement.");
  if (inventory.blocker) return wait(inventory.blocker);
  if (snapshot.brokerKillSwitch)
    return wait("Broker kill switch blocks new automatic orders.");
  if (now >= run.until)
    return wait("Live run deadline reached; no new automatic order.");
  if (
    !Number.isSafeInteger(inventory.quantity) ||
    inventory.quantity < 0 ||
    inventory.quantity > LIVE_AGENT_CAPS.maxQuantity ||
    !Number.isFinite(inventory.dayPnlPaise)
  )
    return wait("Confirmed long-only inventory required.");
  const e = desk.evidence;
  const trade = e.trade;
  const top = e.book?.levels[0];
  if (
    desk.state !== "live" ||
    e.state !== "live" ||
    e.symbol !== run.symbol ||
    e.venue !== "NSE" ||
    e.currency !== "INR" ||
    !trade ||
    !top ||
    ![trade.lastTradeAt, trade.packetAt, trade.receiptAt].every(at =>
      fresh(at, now)
    ) ||
    trade.lastTradeAt > trade.packetAt ||
    trade.packetAt > trade.receiptAt ||
    trade.packetAt <= run.startedAt ||
    e.validUntil === null ||
    now >= e.validUntil ||
    e.price === null ||
    !Number.isFinite(e.price) ||
    e.price <= 0
  )
    return wait(
      "Explicit fresh post-arm NSE trade and displayed book required; no delayed or retained substitute."
    );
  const bid = exactPaise(top.bid, run.tickPaise);
  const ask = exactPaise(top.ask, run.tickPaise);
  if (
    bid === null ||
    ask === null ||
    ask < bid ||
    !Number.isSafeInteger(top.bidQty) ||
    !Number.isSafeInteger(top.askQty) ||
    top.bidQty! <= 0 ||
    top.askQty! <= 0 ||
    ((ask - bid) / ((ask + bid) / 2)) * 10_000 > 35 ||
    !Number.isFinite(e.book?.spreadBps) ||
    e.book!.spreadBps > 35
  )
    return wait(
      "Current two-sided book must be on the broker tick and at most 35 bps wide."
    );
  if (!snapshot.sellAuthorized)
    return wait(
      "Confirmed DDPI/POA sell authorization is required for the long-only pilot."
    );
  const signal = desk.signals[run.strategy];
  const features = e.features;
  const signalQualified = Boolean(
    signal &&
      features &&
      signal.asOf === features.closeAt &&
      Number.isSafeInteger(features.closeAt) &&
      features.closeAt - 60_000 >= run.startedAt &&
      features.closeAt <= now &&
      Number.isSafeInteger(features.confirmedAt) &&
      features.confirmedAt >= features.closeAt &&
      features.confirmedAt <= now &&
      trade.lastTradeAt >= features.closeAt &&
      trade.packetAt >= features.confirmedAt &&
      desk.eligibility.signalValidUntil !== null &&
      now < desk.eligibility.signalValidUntil
  );
  const markedPnl =
    inventory.dayPnlPaise +
    (inventory.quantity && inventory.avgEntryPaise !== null
      ? Math.floor((bid - inventory.avgEntryPaise) * inventory.quantity) -
        liveCostReservePaise(bid * inventory.quantity)
      : 0);
  const dailyLocked = markedPnl <= -Math.floor(run.dailyLossRupees * 100);
  if (inventory.quantity > 0) {
    if (
      inventory.avgEntryPaise === null ||
      !Number.isFinite(inventory.avgEntryPaise) ||
      inventory.avgEntryPaise <= 0
    )
      return wait(
        "Confirmed receipt-based entry cost required for risk reduction."
      );
    const changeBps =
      ((bid - inventory.avgEntryPaise) / inventory.avgEntryPaise) * 10_000;
    const reason = dailyLocked
      ? "Daily marked loss limit: reduce confirmed inventory."
      : now >= run.until - 5 * 60_000
        ? "Final five minutes: reduce confirmed inventory before the run deadline."
        : changeBps >= 400
          ? "Observed current bid meets the fixed 4% profit target."
          : changeBps <= -200
            ? "Observed current bid breaches the fixed 2% loss reference; not a resting stop."
            : signalQualified && signal.status === "exit"
              ? `Post-start completed-bar exit: ${signal.reason}`
              : null;
    if (!reason)
      return wait("Holding confirmed inventory; no grounded exit condition.");
    const quantity = Math.min(
      inventory.quantity,
      run.freezeQuantity,
      Math.floor(top.bidQty! / 10),
      Math.floor(Math.floor(run.maxOrderRupees * 100) / bid)
    );
    if (quantity <= 0)
      return wait(
        "Exit exceeds the user notional cap or 10% of current displayed top bid quantity."
      );
    return { action: "sell", reason, quantity, pricePaise: bid };
  }
  if (dailyLocked) return wait("Daily loss lock: no new buys.");
  if (inventory.hasBuyAttempt)
    return wait(
      "One buy attempt per account per trading day; no retries or pyramiding."
    );
  if (now >= run.until - 5 * 60_000)
    return wait(
      "Final five minutes are reserved for risk reduction, not entry."
    );
  if (!signalQualified || signal.status !== "enter")
    return wait(
      "A qualifying post-start completed-bar entry signal is required."
    );
  if (
    !Number.isSafeInteger(snapshot.availableCashPaise) ||
    snapshot.availableCashPaise < 0
  )
    return wait("Verified available cash required.");
  let quantity = Math.min(
    LIVE_AGENT_CAPS.maxQuantity,
    run.freezeQuantity,
    Math.floor(top.askQty! / 10),
    Math.floor(Math.floor(run.maxOrderRupees * 100) / ask)
  );
  const lossRoom =
    Math.floor(run.dailyLossRupees * 100) + inventory.dayPnlPaise;
  while (quantity > 0) {
    const value = ask * quantity;
    const costs = liveCostReservePaise(value);
    // The fixed 2% exit reference plus conservative reserves is a sizing test,
    // not a loss guarantee. A gap or unfilled exit can cost more.
    const modeledLoss = Math.ceil(value / 50) + 2 * costs;
    if (value + costs <= snapshot.availableCashPaise && modeledLoss <= lossRoom)
      break;
    quantity--;
  }
  if (quantity <= 0)
    return wait(
      "Cash, notional, displayed size, or the loss budget after conservative reserves prevents entry."
    );
  const context = reviewEntryContext(
    run.inputMode,
    run.symbol,
    now,
    disclosures
  );
  if (context.block) return wait(context.block);
  return {
    action: "buy",
    quantity,
    pricePaise: ask,
    reason: `Fixed completed-bar entry: ${signal.reason}; fresh ask, cash-funded, one attempt only.`,
  };
}
