import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveAgentRun } from "../../shared/liveExecution";
import type { LiveOrderRecord } from "../../drizzle/schema";
import type { BrokerSnapshot } from "./liveBroker";
import type { reconcileInventory } from "./liveReconciliation";
import * as disclosureGate from "./disclosureGate";
import {
  liveOrderWindow,
  liveRunDeadline,
  pickLiveAction,
  type LivePolicyDesk,
} from "./liveAgentPolicy";

const now = Date.parse("2026-12-02T11:00:00+05:30");
const token = "NSE_EQ|INE002A01018";
const run = (): LiveAgentRun => ({
  id: "run",
  symbol: "RELIANCE",
  strategy: "breakout",
  inputMode: "market-only",
  startedAt: now - 600_000,
  until: now + 600_000,
  instrumentToken: token,
  tickPaise: 5,
  freezeQuantity: 100,
  maxOrderRupees: 10000,
  dailyLossRupees: 500,
});
const snapshot = (): BrokerSnapshot => ({
  startedAt: now - 500,
  observedAt: now - 100,
  availableCashPaise: 1_000_000,
  orders: [],
  trades: [],
  positions: [],
  holdings: [],
  brokerKillSwitch: false,
  sellAuthorized: true,
});
const inventory = (): ReturnType<typeof reconcileInventory> => ({
  quantity: 0,
  avgEntryPaise: null,
  dayPnlPaise: 0,
  hasBuyAttempt: false,
  blocker: null,
  openOrder: null,
});
function desk(): LivePolicyDesk {
  const signal = {
    strategy: "breakout" as const,
    status: "enter" as const,
    rule: "20-bar breakout",
    reason: "Confirmed fixed rule",
    asOf: now - 60_000,
  };
  return {
    state: "live",
    signals: {
      breakout: signal,
      trend: { ...signal, strategy: "trend", status: "wait" },
      reversion: { ...signal, strategy: "reversion", status: "wait" },
    },
    eligibility: {
      contiguousCandles: 30,
      completedCandles: 30,
      signalValidUntil: now + 60_000,
    },
    evidence: {
      version: "nse-evidence/1",
      symbol: "RELIANCE",
      currency: "INR",
      venue: "NSE",
      state: "live",
      source: "private stream",
      detail: "live",
      validUntil: now + 4000,
      price: 100,
      cumulativeVolume: 1000,
      trade: {
        lastTradeAt: now - 1000,
        packetAt: now - 500,
        receiptAt: now - 400,
        providerToReceiptMs: 100,
        tradeToReceiptMs: 600,
      },
      features: {
        sampleBars: 30,
        closeAt: now - 60000,
        confirmedAt: now - 59900,
        close: 100,
        ema9: 100,
        ema21: 99,
        rsi14: 60,
        atr14: 1,
        atrBps: 100,
        latestVolume: 100,
        relativeVolume20: 1,
        meanRangeBps10: 100,
      },
      book: {
        levels: [{ bid: 99.95, ask: 100, bidQty: 100, askQty: 100 }],
        midpoint: 99.975,
        spreadBps: 5.001,
        imbalancePct: 0,
        bidShares: 100,
        askShares: 100,
      },
      signals: null,
      qualifiedInputs: 6,
      applicableInputs: 6,
      calibratedProbability: null,
    },
  };
}
const input = () => ({
  run: run(),
  now,
  snapshot: snapshot(),
  inventory: inventory(),
  desk: desk(),
  disclosures: undefined as disclosureGate.DisclosurePolicyInput | undefined,
});
afterEach(() => vi.restoreAllMocks());

describe("safe IST windows and deadline", () => {
  it.each(["09:14:59", "15:10:00", "18:00:00"])("rejects %s", time =>
    expect(liveOrderWindow(Date.parse(`2026-12-02T${time}+05:30`))).toBe(false)
  );
  it.each(["09:15:00", "14:59:59", "15:09:59"])(
    "permits necessary wall-clock window %s",
    time =>
      expect(liveOrderWindow(Date.parse(`2026-12-02T${time}+05:30`))).toBe(true)
  );
  it("rejects weekends, NaN, unsafe starts and invalid duration", () => {
    expect(liveOrderWindow(Date.parse("2026-12-05T11:00:00+05:30"))).toBe(
      false
    );
    expect(liveOrderWindow(NaN)).toBe(false);
    expect(
      liveRunDeadline(Date.parse("2026-12-02T15:00:00+05:30"), 10)
    ).toBeNull();
    expect(liveRunDeadline(now, 61)).toBeNull();
    expect(liveRunDeadline(now, 9)).toBeNull();
  });
  it("caps the deadline before CAS at 15:10 IST", () => {
    expect(liveRunDeadline(Date.parse("2026-12-02T14:59:59+05:30"), 60)).toBe(
      Date.parse("2026-12-02T15:10:00+05:30")
    );
    expect(liveRunDeadline(now, 10)).toBe(now + 600000);
  });
});

describe("pickLiveAction", () => {
  it("buys at the exact fresh ask with a five-share maximum", () =>
    expect(pickLiveAction(input())).toMatchObject({
      action: "buy",
      quantity: 5,
      pricePaise: 10000,
    }));
  it("rejects invalid recorded caps and deadline-expired runs", () => {
    const i = input();
    i.run.maxOrderRupees = 10001;
    expect(pickLiveAction(i).action).toBe("wait");
    i.run = run();
    i.run.until = now;
    expect(pickLiveAction(i).action).toBe("wait");
    i.run = run();
    i.run.tickPaise = 0;
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it("slices an exit to the same user notional cap without overselling", () => {
    const i = input();
    i.inventory = { ...inventory(), quantity: 5, avgEntryPaise: 10000 };
    i.run.maxOrderRupees = 250;
    i.run.until = now + 300000;
    expect(pickLiveAction(i)).toMatchObject({
      action: "sell",
      quantity: 2,
      pricePaise: 9995,
    });
  });
  it.each(["lastTradeAt", "packetAt", "receiptAt"] as const)(
    "requires %s strictly under five seconds",
    clock => {
      const i = input();
      i.desk.evidence.trade![clock] = now - 5000;
      expect(pickLiveAction(i).action).toBe("wait");
    }
  );
  it("rejects future clocks and packet-before-trade clocks", () => {
    const i = input();
    i.desk.evidence.trade!.receiptAt = now + 1;
    expect(pickLiveAction(i).action).toBe("wait");
    i.desk.evidence.trade!.receiptAt = now - 400;
    i.desk.evidence.trade!.packetAt = now - 2000;
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it("needs fresh broker snapshot, post-arm packet and current regular physical time", () => {
    const i = input();
    i.snapshot.startedAt = now - 5000;
    expect(pickLiveAction(i).action).toBe("wait");
    i.snapshot = snapshot();
    i.run.startedAt = now - 300;
    expect(pickLiveAction(i).action).toBe("wait");
    i.run = run();
    i.now = Date.parse("2026-12-02T15:11:00+05:30");
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it("requires completed bar to begin after start and trade/provider to follow its confirmation", () => {
    const i = input();
    i.desk.evidence.features!.closeAt = i.run.startedAt + 30_000;
    i.desk.signals.breakout.asOf = i.desk.evidence.features!.closeAt;
    expect(pickLiveAction(i).action).toBe("wait");
    i.desk = desk();
    i.desk.evidence.features!.confirmedAt = now - 100;
    expect(pickLiveAction(i).action).toBe("wait");
    i.desk = desk();
    i.desk.evidence.features!.closeAt = now;
    i.desk.signals.breakout.asOf = now;
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it("rejects absent/delayed/mismatched evidence and no auto downgrade", () => {
    const i = input();
    i.desk.evidence.trade = null;
    expect(pickLiveAction(i).action).toBe("wait");
    i.desk = desk();
    i.desk.state = "stale";
    expect(pickLiveAction(i).action).toBe("wait");
    i.desk = desk();
    i.desk.evidence.symbol = "TCS";
    expect(pickLiveAction(i).action).toBe("wait");
    i.desk = desk();
    i.run.inputMode = "guarded";
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it("uses 10% top-book participation, no off-tick price rounding or wide-spread order", () => {
    const i = input();
    i.desk.evidence.book!.levels[0].askQty = 29;
    expect(pickLiveAction(i)).toMatchObject({ action: "buy", quantity: 2 });
    i.desk.evidence.book!.levels[0].ask = 100.01;
    expect(pickLiveAction(i).action).toBe("wait");
    i.desk.evidence.book!.levels[0].ask = 101;
    expect(pickLiveAction(i).action).toBe("wait");
    i.desk = desk();
    i.desk.evidence.book!.levels[0].askQty = 9;
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it("reserves cash conservatively and respects user notional and freeze limits", () => {
    const i = input();
    i.snapshot.availableCashPaise = 30000;
    expect(pickLiveAction(i)).toMatchObject({ action: "buy", quantity: 1 });
    i.snapshot = snapshot();
    i.run.maxOrderRupees = 250;
    expect(pickLiveAction(i)).toMatchObject({ action: "buy", quantity: 2 });
    i.run.freezeQuantity = 1;
    expect(pickLiveAction(i)).toMatchObject({ action: "buy", quantity: 1 });
    i.snapshot.availableCashPaise = 10000;
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it("sizes to the remaining loss limit including the modeled stop and both reserves", () => {
    const i = input();
    i.run.dailyLossRupees = 214;
    expect(pickLiveAction(i)).toMatchObject({ action: "buy", quantity: 3 });
    i.inventory.dayPnlPaise = -1300;
    expect(pickLiveAction(i)).toMatchObject({
      action: "wait",
      reason: expect.stringMatching(/loss budget/),
    });
    i.run.dailyLossRupees = 100;
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it("never retries, pyramids, starts in final five minutes, or ignores DDPI/POA", () => {
    const i = input();
    i.inventory.hasBuyAttempt = true;
    expect(pickLiveAction(i).action).toBe("wait");
    i.inventory = inventory();
    i.run.until = now + 299999;
    expect(pickLiveAction(i).action).toBe("wait");
    i.run = run();
    i.snapshot.sellAuthorized = false;
    expect(pickLiveAction(i).action).toBe("wait");
    i.snapshot = snapshot();
    i.inventory.blocker = "Foreign account order";
    expect(pickLiveAction(i).action).toBe("wait");
    i.inventory.blocker = null;
    i.snapshot.brokerKillSwitch = true;
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it.each([104.0, 98.0])(
    "executes grounded fixed target/loss exit at %s without disclosure lookup",
    price => {
      const i = input();
      i.run.inputMode = "guarded";
      i.inventory = {
        ...inventory(),
        quantity: 2,
        avgEntryPaise: 10000,
        hasBuyAttempt: true,
      };
      i.desk.evidence.book!.levels[0].bid = price;
      i.desk.evidence.book!.levels[0].ask = price + 0.05;
      i.desk.evidence.features = null;
      const spy = vi.spyOn(disclosureGate, "reviewEntryContext");
      expect(pickLiveAction(i)).toMatchObject({
        action: "sell",
        quantity: 2,
        pricePaise: Math.round(price * 100),
      });
      expect(spy).not.toHaveBeenCalled();
    }
  );
  it("exits on qualified post-start signal, final-five-minute deadline or daily marked loss", () => {
    const i = input();
    i.inventory = {
      ...inventory(),
      quantity: 2,
      avgEntryPaise: 10000,
      hasBuyAttempt: true,
    };
    i.desk.signals.breakout.status = "exit";
    expect(pickLiveAction(i)).toMatchObject({ action: "sell" });
    i.desk.signals.breakout.status = "wait";
    i.run.until = now + 300000;
    expect(pickLiveAction(i)).toMatchObject({ action: "sell" });
    i.run = run();
    i.inventory.dayPnlPaise = -50000;
    expect(pickLiveAction(i)).toMatchObject({
      action: "sell",
      reason: expect.stringMatching(/Daily/),
    });
  });
  it("holds with no grounded exit and blocks stale sells rather than substitute prices", () => {
    const i = input();
    i.inventory = { ...inventory(), quantity: 2, avgEntryPaise: 10000 };
    i.desk.signals.breakout.status = "wait";
    expect(pickLiveAction(i).action).toBe("wait");
    i.run.until = now + 100000;
    i.desk.evidence.trade!.lastTradeAt = now - 6000;
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it("locks daily realised loss before any buy or disclosure lookup", () => {
    const i = input();
    i.inventory.dayPnlPaise = -50000;
    const spy = vi.spyOn(disclosureGate, "reviewEntryContext");
    expect(pickLiveAction(i).action).toBe("wait");
    expect(spy).not.toHaveBeenCalled();
  });
  function working() {
    const i = input();
    i.inventory.openOrder = {
      id: "local",
      userId: 1,
      accountFingerprint: "account",
      clientOrderId: "tag",
      brokerOrderId: "broker",
      symbol: "RELIANCE",
      instrumentToken: token,
      side: "buy",
      quantity: 5,
      product: "D",
      orderType: "LIMIT",
      price: "100",
      status: "open",
      filledQuantity: 2,
      averagePrice: "100",
      lastError: null,
      pendingAction: null,
      fillReceipts: [{ tradeId: "t", quantity: 2, pricePaise: 10000 }],
      requestedAt: now - 30000,
      updatedAt: now - 100,
    } as LiveOrderRecord;
    i.snapshot.orders = [
      {
        orderId: "broker",
        tag: "tag",
        instrumentToken: token,
        side: "buy",
        product: "D",
        orderType: "LIMIT",
        validity: "DAY",
        pricePaise: 10000,
        quantity: 5,
        filledQuantity: 2,
        pendingQuantity: 3,
        averagePricePaise: 10000,
        status: "open",
        isAmo: false,
      },
    ];
    return i;
  }
  it("cancels only known verified stale remainder, never replaces or treats partial fill as full", () => {
    const i = working();
    expect(pickLiveAction(i)).toMatchObject({
      action: "cancel",
      clientOrderId: "tag",
    });
    i.inventory.blocker = "Foreign order";
    expect(pickLiveAction(i).action).toBe("cancel");
    i.inventory.openOrder!.pendingAction = { kind: "cancel", at: now - 100 };
    expect(pickLiveAction(i).action).toBe("wait");
  });
  it("does not cancel suspect, refused, younger or prior-run orders", () => {
    const i = working();
    i.snapshot.orders[0].pricePaise = 10005;
    expect(pickLiveAction(i).action).toBe("wait");
    i.snapshot.orders[0].pricePaise = 10000;
    i.inventory.openOrder!.lastError = "Broker refusal";
    expect(pickLiveAction(i).action).toBe("wait");
    i.inventory.openOrder!.lastError = null;
    i.inventory.openOrder!.requestedAt = now - 29000;
    expect(pickLiveAction(i).action).toBe("wait");
    i.inventory.openOrder!.requestedAt = i.run.startedAt - 1;
    expect(pickLiveAction(i).action).toBe("wait");
  });
});
