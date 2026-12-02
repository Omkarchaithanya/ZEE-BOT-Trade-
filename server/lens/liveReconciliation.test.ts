import { describe, expect, it } from "vitest";
import type { LiveOrderRecord } from "../../drizzle/schema";
import {
  LIVE_ORDER_STATUSES,
  isCancellableLiveOrder,
} from "../../shared/liveExecution";
import type { BrokerOrder, BrokerSnapshot } from "./liveBroker";
import { reconcileInventory, reconcileOrders } from "./liveReconciliation";

const now = Date.parse("2026-12-02T11:00:00+05:30");
const token = "NSE_EQ|INE002A01018";
function order(patch: Partial<LiveOrderRecord> = {}): LiveOrderRecord {
  return {
    id: "local",
    userId: 1,
    clientOrderId: "bot-tag",
    brokerOrderId: "broker",
    accountFingerprint: "account",
    symbol: "RELIANCE",
    instrumentToken: token,
    side: "buy",
    quantity: 5,
    product: "D",
    orderType: "LIMIT",
    price: "100",
    status: "open",
    filledQuantity: 0,
    averagePrice: null,
    lastError: null,
    requestedAt: now - 60_000,
    updatedAt: now - 1_000,
    pendingAction: null,
    fillReceipts: [],
    ...patch,
  };
}
function remote(patch: Partial<BrokerOrder> = {}): BrokerOrder {
  return {
    orderId: "broker",
    tag: "bot-tag",
    instrumentToken: token,
    side: "buy",
    product: "D",
    orderType: "LIMIT",
    validity: "DAY",
    pricePaise: 10000,
    quantity: 5,
    filledQuantity: 0,
    pendingQuantity: 5,
    averagePricePaise: 0,
    status: "open",
    isAmo: false,
    ...patch,
  };
}
function snapshot(patch: Partial<BrokerSnapshot> = {}): BrokerSnapshot {
  return {
    startedAt: now - 500,
    observedAt: now - 100,
    availableCashPaise: 1_000_000,
    orders: [remote()],
    trades: [],
    positions: [],
    holdings: [],
    brokerKillSwitch: false,
    sellAuthorized: true,
    ...patch,
  };
}
const receipt = { tradeId: "trade", quantity: 2, pricePaise: 9900 };
const partialTrade = {
  ...receipt,
  orderId: "broker",
  instrumentToken: token,
  side: "buy" as const,
  product: "D",
};
const partialRemote = () =>
  remote({ filledQuantity: 2, pendingQuantity: 3, averagePricePaise: 9900 });

describe("reconcileOrders", () => {
  it("keeps a normal tracked open order actionable without a global blocker", () => {
    const r = reconcileOrders([order()], snapshot(), now);
    expect(r.blocker).toBeNull();
    expect(r.orders[0].status).toBe("open");
    expect(r.cancellableIds.has("bot-tag")).toBe(true);
  });
  it("allows a verified cancellation even when a separate foreign order blocks new exposure", () => {
    const foreign = remote({ orderId: "foreign", tag: "foreign-tag" });
    const s = snapshot({ orders: [remote({ status: "modified" }), foreign] });
    const r = reconcileOrders([order()], s, now);
    expect(r.blocker).toContain("Foreign open");
    expect([...r.cancellableIds]).toEqual(["bot-tag"]);
    s.orders[0].pricePaise += 5;
    expect(reconcileOrders([order()], s, now).cancellableIds.size).toBe(0);
  });
  it("accepts a proven unsent intent without broker activity but keeps the day buy cap", () => {
    const saved = order({
      status: "not sent",
      brokerOrderId: null,
      fillReceipts: null,
    });
    const s = snapshot({ orders: [] });
    const r = reconcileOrders([saved], s, now);
    expect(r.blocker).toBeNull();
    expect(r.updates).toEqual([]);
    expect(
      reconcileInventory(r.orders, s, saved.symbol, token, now)
    ).toMatchObject({ hasBuyAttempt: true, blocker: null, quantity: 0 });
    expect(reconcileOrders([saved], snapshot(), now).blocker).toContain(
      "contradicts"
    );
    expect(
      reconcileOrders([{ ...saved, brokerOrderId: "unexpected" }], s, now)
        .blocker
    ).toContain("contradicts");
  });
  it("shares a single supported cancel status rule; partial fill is a quantity", () => {
    expect(
      [...LIVE_ORDER_STATUSES, "unknown", "not sent"].filter(status =>
        isCancellableLiveOrder(status as LiveOrderRecord["status"])
      )
    ).toEqual(["open", "modified"]);
    const s = snapshot({ orders: [partialRemote()], trades: [partialTrade] });
    expect(
      reconcileOrders([order()], s, now).cancellableIds.has("bot-tag")
    ).toBe(true);
    s.orders[0].status = "trigger pending";
    expect(reconcileOrders([order()], s, now).cancellableIds.size).toBe(0);
  });
  it("joins acknowledgement by unique tag and clears visible place intent", () => {
    const r = reconcileOrders(
      [
        order({
          brokerOrderId: null,
          pendingAction: { kind: "place", at: now - 1000 },
        }),
      ],
      snapshot(),
      now
    );
    expect(r.blocker).toBeNull();
    expect(r.updates[0].patch.brokerOrderId).toBe("broker");
    expect(r.orders[0].pendingAction).toBeNull();
  });
  it("preserves partial fill status and actual weighted receipts", () => {
    const r = reconcileOrders(
      [order()],
      snapshot({ orders: [partialRemote()], trades: [partialTrade] }),
      now
    );
    expect(r.blocker).toBeNull();
    expect(r.orders[0]).toMatchObject({
      status: "open",
      filledQuantity: 2,
      averagePrice: "99",
      fillReceipts: [receipt],
    });
  });
  it("does not mistake cancellation acknowledgement/original quantity for success", () => {
    const pending = { kind: "cancel" as const, at: now - 1000 };
    const r = reconcileOrders(
      [order({ pendingAction: pending })],
      snapshot(),
      now
    );
    expect(r.blocker).toBeNull();
    expect(r.orders[0].pendingAction).toEqual(pending);
  });
  it("clears remotely terminal partial cancellation without pretending full fill", () => {
    const r = reconcileOrders(
      [order({ pendingAction: { kind: "cancel", at: now - 1000 } })],
      snapshot({
        orders: [
          remote({
            status: "cancelled",
            filledQuantity: 2,
            pendingQuantity: 0,
            averagePricePaise: 9900,
          }),
        ],
        trades: [partialTrade],
      }),
      now
    );
    expect(r.blocker).toBeNull();
    expect(r.orders[0]).toMatchObject({
      status: "cancelled",
      filledQuantity: 2,
      pendingAction: null,
    });
  });
  it("confirms reduce only on expected new remote quantity", () => {
    const local = order({
      pendingAction: { kind: "reduce", at: now - 1000, quantity: 3 },
    });
    expect(
      reconcileOrders([local], snapshot(), now).orders[0].pendingAction
    ).not.toBeNull();
    const r = reconcileOrders(
      [local],
      snapshot({
        orders: [
          remote({ quantity: 3, pendingQuantity: 3, status: "modified" }),
        ],
      }),
      now
    );
    expect(r.blocker).toBeNull();
    expect(r.orders[0]).toMatchObject({ quantity: 3, pendingAction: null });
  });
  it.each([
    { side: "sell" },
    { product: "I" },
    { orderType: "MARKET" },
    { validity: "IOC" },
    { isAmo: true },
    { pricePaise: 10001 },
    { instrumentToken: "BSE_EQ|INE002A01018" },
    { tag: "foreign" },
    { quantity: 6, pendingQuantity: 6 },
    { status: "unknown" },
    { status: "not cancelled" },
    { status: "not modified" },
    { status: "complete" },
    { status: "validation pending" },
    { filledQuantity: 6 },
    { pendingQuantity: 4 },
  ] as Partial<BrokerOrder>[])(
    "blocks mismatched or inconsistent remote terms %j",
    patch => {
      const r = reconcileOrders(
        [order()],
        snapshot({ orders: [remote(patch)] }),
        now
      );
      expect(r.blocker).not.toBeNull();
      expect(r.updates).toHaveLength(0);
    }
  );
  it("blocks missing acknowledgement, duplicate tags and unknown foreign orders", () => {
    expect(
      reconcileOrders([order()], snapshot({ orders: [] }), now).blocker
    ).toMatch(/missing/);
    expect(
      reconcileOrders(
        [order()],
        snapshot({ orders: [remote(), remote({ orderId: "second" })] }),
        now
      ).blocker
    ).not.toBeNull();
    expect(
      reconcileOrders(
        [order()],
        snapshot({
          orders: [
            remote(),
            remote({ orderId: "foreign", tag: null, status: "unknown" }),
          ],
        }),
        now
      ).blocker
    ).toMatch(/Foreign/);
  });
  it("requires strict trade ID linkage and compatible weighted average", () => {
    expect(
      reconcileOrders(
        [order()],
        snapshot({
          orders: [partialRemote()],
          trades: [{ ...partialTrade, orderId: "wrong" }],
        }),
        now
      ).blocker
    ).not.toBeNull();
    expect(
      reconcileOrders(
        [order()],
        snapshot({
          orders: [partialRemote()],
          trades: [{ ...partialTrade, pricePaise: 9800 }],
        }),
        now
      ).blocker
    ).not.toBeNull();
    expect(
      reconcileOrders(
        [order()],
        snapshot({
          orders: [partialRemote()],
          trades: [partialTrade, partialTrade],
        }),
        now
      ).blocker
    ).not.toBeNull();
  });
  it("never loses previously confirmed fills or terminal audit", () => {
    const local = order({
      filledQuantity: 2,
      averagePrice: "99",
      fillReceipts: [receipt],
    });
    expect(reconcileOrders([local], snapshot(), now).blocker).not.toBeNull();
    expect(
      reconcileOrders(
        [local],
        snapshot({
          orders: [partialRemote()],
          trades: [{ ...partialTrade, tradeId: "changed" }],
        }),
        now
      ).blocker
    ).not.toBeNull();
    expect(
      reconcileOrders([order({ status: "cancelled" })], snapshot(), now).blocker
    ).not.toBeNull();
  });
  it("does not rewrite old terminal orders, but blocks unresolved overnight orders", () => {
    const previous = order({
      status: "cancelled",
      requestedAt: now - 86_400_000,
    });
    expect(
      reconcileOrders([previous], snapshot({ orders: [] }), now)
    ).toMatchObject({ updates: [], blocker: null });
    expect(
      reconcileOrders(
        [{ ...previous, status: "open" }],
        snapshot({ orders: [] }),
        now
      ).blocker
    ).toMatch(/another trading date/);
  });
  it("rejects stale/future broker snapshots", () => {
    expect(
      reconcileOrders([order()], snapshot({ startedAt: now - 5000 }), now)
        .blocker
    ).toMatch(/current/);
    expect(
      reconcileOrders([order()], snapshot({ observedAt: now + 1 }), now).blocker
    ).toMatch(/clocks/);
  });
  it("compares exact decimal prices without binary floating point mismatches", () => {
    expect(
      reconcileOrders(
        [order({ price: "123.45" })],
        snapshot({ orders: [remote({ pricePaise: 12345 })] }),
        now
      ).blocker
    ).toBeNull();
  });
});

describe("reconcileInventory", () => {
  const filled = () =>
    order({
      status: "cancelled",
      filledQuantity: 2,
      averagePrice: "99",
      fillReceipts: [receipt],
    });
  const holdingSnapshot = (patch: Partial<BrokerSnapshot> = {}) =>
    snapshot({
      orders: [
        remote({
          status: "cancelled",
          filledQuantity: 2,
          pendingQuantity: 0,
          averagePricePaise: 9900,
        }),
      ],
      trades: [partialTrade],
      positions: [
        {
          instrumentToken: token,
          product: "D",
          quantity: 2,
          dayBuyQuantity: 2,
          daySellQuantity: 0,
          realisedPaise: 0,
          unrealisedPaise: 0,
        },
      ],
      ...patch,
    });
  it("derives receipt basis, account buy-attempt lock and normal working order", () => {
    const inv = reconcileInventory(
      [filled()],
      holdingSnapshot(),
      "RELIANCE",
      token,
      now
    );
    expect(inv).toMatchObject({
      quantity: 2,
      avgEntryPaise: 9900,
      hasBuyAttempt: true,
      blocker: null,
      openOrder: null,
    });
    expect(inv.dayPnlPaise).toBeLessThan(0);
    expect(
      reconcileInventory([order()], snapshot(), "RELIANCE", token, now).blocker
    ).toBeNull();
  });
  it.each(["quantity", "t1Quantity", "collateralQuantity"])(
    "rejects existing allowlisted %s holdings",
    field => {
      const h = {
        isin: "INE467B01029",
        quantity: 0,
        t1Quantity: 0,
        collateralQuantity: 0,
        [field]: 1,
      };
      expect(
        reconcileInventory(
          [],
          snapshot({ orders: [], holdings: [h] }),
          "RELIANCE",
          token,
          now
        ).blocker
      ).toMatch(/holding/);
    }
  );
  it("blocks BSE-equivalent foreign trades and unidentifiable trades", () => {
    expect(
      reconcileInventory(
        [],
        snapshot({
          orders: [],
          trades: [
            {
              ...partialTrade,
              orderId: "manual",
              instrumentToken: "BSE_EQ|INE002A01018",
            },
          ],
        }),
        "RELIANCE",
        token,
        now
      ).blocker
    ).toMatch(/Foreign trade/);
    expect(
      reconcileInventory(
        [],
        snapshot({
          orders: [],
          trades: [{ ...partialTrade, instrumentToken: "unknown" }],
        }),
        "RELIANCE",
        token,
        now
      ).blocker
    ).toMatch(/Unidentifiable/);
  });
  it("cross-checks broker day buys/sells and never adopts unmanaged or overnight positions", () => {
    const s = holdingSnapshot();
    s.positions[0].dayBuyQuantity = 3;
    expect(
      reconcileInventory([filled()], s, "RELIANCE", token, now).blocker
    ).toMatch(/totals/);
    expect(
      reconcileInventory([], holdingSnapshot(), "RELIANCE", token, now).blocker
    ).not.toBeNull();
  });
  it("blocks second account-wide buy attempt and bot inventory on another symbol", () => {
    const second = order({
      id: "second",
      clientOrderId: "second-tag",
      brokerOrderId: "second-broker",
      symbol: "TCS",
      instrumentToken: "NSE_EQ|INE467B01029",
      status: "rejected",
    });
    expect(
      reconcileInventory(
        [filled(), second],
        holdingSnapshot(),
        "RELIANCE",
        token,
        now
      ).blocker
    ).toMatch(/one account-wide/);
    const other = {
      ...filled(),
      symbol: "TCS",
      instrumentToken: "NSE_EQ|INE467B01029",
    };
    expect(
      reconcileInventory(
        [other],
        snapshot({
          orders: [],
          positions: [
            {
              instrumentToken: other.instrumentToken,
              product: "D",
              quantity: 2,
              dayBuyQuantity: 2,
              daySellQuantity: 0,
              realisedPaise: 0,
              unrealisedPaise: 0,
            },
          ],
        }),
        "RELIANCE",
        token,
        now
      ).blocker
    ).toMatch(/Another bot symbol/);
  });
  it("requires actual local receipts rather than averagePrice-only adoption", () => {
    expect(
      reconcileInventory(
        [order({ filledQuantity: 2, averagePrice: "99" })],
        holdingSnapshot(),
        "RELIANCE",
        token,
        now
      ).blocker
    ).toMatch(/receipts/);
  });
});
