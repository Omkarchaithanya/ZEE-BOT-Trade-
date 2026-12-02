import { describe, expect, it } from "vitest";
import { evaluateLiveRisk } from "./liveRisk";

const snapshot = {
  availableMarginRupees: 100_000,
  grossExposurePaise: 0,
  symbolExposurePaise: 0,
  dayRealizedPaise: 0,
  openOrders: 0,
  reconciledAt: 1,
};
const order = {
  symbol: "RELIANCE",
  side: "buy" as const,
  quantity: 10,
  price: 1_000,
};

describe("live risk gate", () => {
  it("allows a bounded order after reconciliation", () => {
    expect(evaluateLiveRisk(order, snapshot)).toEqual({
      allowed: true,
      reason: "passed",
    });
  });

  it("blocks stale account state represented by an open order cap", () => {
    expect(
      evaluateLiveRisk(order, { ...snapshot, openOrders: 1 })
    ).toMatchObject({ allowed: false });
  });

  it("blocks a daily loss kill limit", () => {
    expect(
      evaluateLiveRisk(order, { ...snapshot, dayRealizedPaise: -200_000 })
    ).toMatchObject({ allowed: false });
  });

  it("blocks a buy that exceeds available margin", () => {
    expect(
      evaluateLiveRisk(
        { ...order, quantity: 100 },
        { ...snapshot, availableMarginRupees: 10 }
      )
    ).toMatchObject({ allowed: false });
  });
});
