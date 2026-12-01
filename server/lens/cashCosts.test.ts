import { describe, expect, it } from "vitest";
import { cashChargeEstimate } from "./cashCosts";

const after = Date.parse("2026-03-01T00:00:00+05:30");
const crorePaise = 1_000_000_000;

describe("dated NSE cash charge model (arithmetic tests, not market data)", () => {
  it("uses the IST effective date for the exchange/IPFT split", () => {
    const earlier = cashChargeEstimate(
      crorePaise,
      "buy",
      "intraday",
      after - 1
    )!;
    const newer = cashChargeEstimate(crorePaise, "buy", "intraday", after)!;
    expect(earlier.exchangePaise).toBe(29_700);
    expect(earlier.ipftPaise).toBe(1_000);
    expect(newer.exchangePaise).toBe(30_699);
    expect(newer.ipftPaise).toBe(1);
    expect(newer.totalPaise).toBe(earlier.totalPaise);
  });
  it("keeps stamp duty, STT and delivery DP on their documented sides", () => {
    const buy = cashChargeEstimate(crorePaise, "buy", "delivery", after)!;
    const sell = cashChargeEstimate(crorePaise, "sell", "delivery", after)!;
    const intradayBuy = cashChargeEstimate(
      crorePaise,
      "buy",
      "intraday",
      after
    )!;
    const intradaySell = cashChargeEstimate(
      crorePaise,
      "sell",
      "intraday",
      after
    )!;
    expect([buy.sttPaise, buy.stampPaise, buy.dpPaise, buy.sebiPaise]).toEqual([
      1_000_000, 150_000, 0, 1_000,
    ]);
    expect([sell.sttPaise, sell.stampPaise, sell.dpPaise]).toEqual([
      1_000_000, 0, 2_000,
    ]);
    expect([
      intradayBuy.sttPaise,
      intradayBuy.stampPaise,
      intradaySell.sttPaise,
      intradaySell.dpPaise,
    ]).toEqual([0, 30_000, 250_000, 0]);
    expect(
      sell.totalPaise -
        cashChargeEstimate(crorePaise, "sell", "delivery", after, false)!
          .totalPaise
    ).toBe(2_360);
    expect(
      cashChargeEstimate(20_000, "buy", "intraday", after)!.brokeragePaise
    ).toBe(20);
  });
  it("rejects uncovered or non-finite inputs and flags projections beyond the review date", () => {
    expect(
      cashChargeEstimate(
        10_000,
        "buy",
        "delivery",
        Date.parse("2024-10-01T00:00:00+05:30") - 1
      )
    ).toBeNull();
    expect(cashChargeEstimate(0, "buy", "delivery", after)).toBeNull();
    expect(cashChargeEstimate(10_000, "buy", "delivery", Infinity)).toBeNull();
    expect(
      cashChargeEstimate(
        10_000,
        "buy",
        "delivery",
        Date.parse("2026-12-02T00:00:00+05:30")
      )!.afterReview
    ).toBe(true);
  });
});
