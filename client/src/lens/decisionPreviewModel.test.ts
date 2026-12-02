import { describe, expect, it } from "vitest";
import { EVIDENCE_VERSION, type EvidenceSummary } from "@shared/lensEvidence";
import {
  capOnlyQuantity,
  readPreviewCap,
  readPreviewMarket,
  type PreviewMarket,
} from "./decisionPreviewModel";

// Unit fixtures only. The application never imports these values or a fake feed.
const now = Date.parse("2026-12-02T10:24:04+05:30");
const closeAt = now - 4_000;
function snapshot(): PreviewMarket & { evidence: EvidenceSummary } {
  return {
    symbol: "TCS",
    state: "live",
    detail: "Fixture feed state",
    now,
    signalValidUntil: closeAt + 120_000,
    evidence: {
      version: EVIDENCE_VERSION,
      symbol: "TCS",
      currency: "INR",
      venue: "NSE",
      state: "live",
      source: "Test only",
      detail: "Fixture evidence",
      validUntil: now + 10_000,
      price: 500,
      cumulativeVolume: null,
      trade: {
        lastTradeAt: now - 1_000,
        packetAt: now - 800,
        receiptAt: now - 500,
        providerToReceiptMs: 300,
        tradeToReceiptMs: 500,
      },
      features: {
        sampleBars: 22,
        closeAt,
        confirmedAt: closeAt + 500,
        close: 499.8,
        ema9: null,
        ema21: null,
        rsi14: null,
        atr14: null,
        atrBps: null,
        latestVolume: null,
        relativeVolume20: null,
        meanRangeBps10: null,
      },
      book: {
        levels: [{ bid: 500, ask: 500.05, bidQty: 140, askQty: 150 }],
        spreadBps: 1,
        midpoint: 500.025,
        imbalancePct: 0,
        bidShares: 140,
        askShares: 150,
      },
      signals: {
        trend: {
          strategy: "trend",
          status: "enter",
          rule: "Trend fixture",
          reason: "Trend reason",
          asOf: closeAt,
        },
        breakout: {
          strategy: "breakout",
          status: "wait",
          rule: "Breakout fixture",
          reason: "Breakout reason",
          asOf: closeAt,
        },
        reversion: {
          strategy: "reversion",
          status: "exit",
          rule: "Reversion fixture",
          reason: "Reversion reason",
          asOf: closeAt,
        },
      },
      qualifiedInputs: 3,
      applicableInputs: 6,
      calibratedProbability: null,
    },
  };
}

describe("read-only market projection", () => {
  it("never exposes incoming market evidence for a signed-out or unverified owner", () => {
    for (const access of ["signed-out", "locked"] as const) {
      const result = readPreviewMarket(snapshot(), access, "trend");
      expect(result.kind).toBe("withheld");
      expect(result).not.toHaveProperty("price");
      expect(result).not.toHaveProperty("signal");
      expect(result).not.toHaveProperty("book");
    }
  });

  it.each([
    "unconfigured",
    "connecting",
    "closed",
    "stale",
    "disconnected",
    "restricted",
  ] as const)("keeps %s explicit even with retained evidence", state => {
    const result = readPreviewMarket(
      { ...snapshot(), state },
      "owner",
      "trend"
    );
    expect(result).toMatchObject({
      kind: "withheld",
      reason: "Fixture feed state",
    });
    expect(result).not.toHaveProperty("price");
  });

  it("withholds the wrong instrument, a benchmark, an absent packet or an out-of-session packet", () => {
    const current = snapshot();
    for (const input of [
      { ...current, symbol: "INFY" },
      {
        ...current,
        symbol: "NIFTY",
        evidence: { ...current.evidence, symbol: "NIFTY" },
      },
      { ...current, evidence: undefined },
      { ...current, now: Date.parse("2026-12-02T15:16:00+05:30") },
    ])
      expect(readPreviewMarket(input, "owner", "trend").kind).toBe("withheld");
  });

  it("rejects expired, crossed or future provider clocks and expired evidence", () => {
    const market = snapshot();
    const evidence = market.evidence;
    const trade = evidence.trade!;
    for (const altered of [
      { ...evidence, validUntil: now },
      { ...evidence, state: "stale" as const },
      { ...evidence, price: null },
      { ...evidence, trade: { ...trade, lastTradeAt: now - 5_000 } },
      { ...evidence, trade: { ...trade, lastTradeAt: now - 700 } },
      { ...evidence, trade: { ...trade, receiptAt: now + 1 } },
    ])
      expect(
        readPreviewMarket({ ...market, evidence: altered }, "owner", "trend")
          .kind
      ).toBe("withheld");
  });

  it("shows the selected rule's condition, close and clocks, not an executable decision", () => {
    const input = snapshot();
    const result = readPreviewMarket(input, "owner", "trend");
    expect(result).toMatchObject({
      kind: "observed",
      price: 500,
      source: "Test only",
      trade: input.evidence.trade,
      book: { askPaise: 50005, bidPaise: 50000 },
      signal: {
        status: "enter",
        reason: "Trend reason",
        closeAt,
        close: 499.8,
        sampleBars: 22,
      },
    });
    expect(result).not.toHaveProperty("action");
    expect(readPreviewMarket(input, "owner", "breakout")).toMatchObject({
      signal: { status: "wait", reason: "Breakout reason" },
    });
    expect(readPreviewMarket(input, "owner", "reversion")).toMatchObject({
      signal: { status: "exit", reason: "Reversion reason" },
    });
  });

  it("retains a known trade but not expired, mismatched, absent, or not-yet-confirmed candle evidence", () => {
    for (const kind of ["expired", "mismatch", "absent", "future"] as const) {
      const input = snapshot();
      if (kind === "expired") input.signalValidUntil = now;
      if (kind === "mismatch")
        input.evidence.signals!.trend.asOf = closeAt - 60_000;
      if (kind === "absent") input.evidence.features = null;
      if (kind === "future") input.evidence.features!.confirmedAt = now;
      expect(readPreviewMarket(input, "owner", "trend")).toMatchObject({
        kind: "observed",
        signal: null,
      });
    }
  });

  it("withholds book-based math on missing or malformed two-sided depth while preserving trade state", () => {
    const input = snapshot();
    input.evidence.book!.levels[0].ask = 500.001;
    expect(readPreviewMarket(input, "owner", "trend")).toMatchObject({
      kind: "observed",
      book: null,
    });
    input.evidence.book = null;
    expect(readPreviewMarket(input, "owner", "trend")).toMatchObject({
      kind: "observed",
      book: null,
    });
  });
});

describe("cap-only whole-share ceiling", () => {
  it("works in integer paise and does not round up", () => {
    const cap = readPreviewCap("2000");
    expect(capOnlyQuantity(cap, 50_000)).toBe(4);
    expect(capOnlyQuantity(cap, 50_005)).toBe(3);
    expect(capOnlyQuantity(cap, 200_001)).toBe(0);
    expect(capOnlyQuantity(cap, 1_000)).toBe(5);
  });

  it("shows no estimate for missing/invalid inputs instead of inventing zero shares", () => {
    expect(capOnlyQuantity(2000, null)).toBeNull();
    expect(capOnlyQuantity(2000, 0)).toBeNull();
    expect(capOnlyQuantity(2000, 0.01)).toBeNull();
    expect(capOnlyQuantity(-1, 50_000)).toBeNull();
    for (const invalid of [
      "",
      "  ",
      "0",
      "-1",
      "12.5",
      "10001",
      "Infinity",
      "abc",
    ]) {
      expect(readPreviewCap(invalid)).toBeNull();
      expect(capOnlyQuantity(readPreviewCap(invalid), 50_000)).toBeNull();
    }
    expect(readPreviewCap("1")).toBe(1);
    expect(readPreviewCap("10000")).toBe(10000);
  });
});
