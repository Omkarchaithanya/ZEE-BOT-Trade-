import { describe, expect, it } from "vitest";
import type { Candle } from "../../shared/lensMarket";
import { evaluateSignal } from "../../shared/lensStrategy";
import { MAX_CSV_BYTES, parseHistoricalCsv, runBacktest } from "./backtest";

const ts = (i: number) => Date.UTC(2024, 0, 1) + i * 86_400_000;
const candle = (i: number, close = 100, open = close): Candle => ({
  ts: ts(i),
  open,
  close,
  high: Math.max(close, open) + 1,
  low: Math.min(close, open) - 1,
  volume: 10000,
});
const fixture = (n = 100): Candle[] =>
  Array.from({ length: n }, (_, i) => candle(i));
const csv = (bars: Candle[]) =>
  [
    "timestamp,open,high,low,close,volume",
    ...bars.map(b =>
      [
        new Date(b.ts).toISOString(),
        b.open,
        b.high,
        b.low,
        b.close,
        b.volume,
      ].join(",")
    ),
  ].join("\n");
const run = (bars: Candle[], feeBps = 0, slippageBps = 0) =>
  runBacktest({ csv: csv(bars), strategy: "breakout", feeBps, slippageBps });
const tradingFixture = () =>
  fixture().map((b, i) =>
    i >= 25 && i < 40
      ? candle(i, 110, i === 26 ? 123 : 110)
      : i >= 40 && i < 70
        ? candle(i, 80, i === 41 ? 79 : 80)
        : i >= 75 && i < 90
          ? candle(i, 120)
          : b
  );

describe("completed-candle deterministic rules", () => {
  it("reports no data, warm-up and no cross without manufacturing a signal", () => {
    expect(evaluateSignal([], "trend").status).toBe("unavailable");
    expect(evaluateSignal(fixture(21), "trend").status).toBe("warming");
    expect(evaluateSignal(fixture(22), "trend").status).toBe("wait");
    const bars = fixture(22);
    bars[21] = candle(21, 110);
    expect(evaluateSignal(bars, "trend").status).toBe("enter");
    bars.push(candle(22, 110));
    expect(evaluateSignal(bars, "trend").status).toBe("wait");
  });
  it("uses prior breakout channels, excluding the current high", () => {
    const bars = fixture(21);
    bars[20] = candle(20, 110);
    bars[20].high = 500;
    expect(evaluateSignal(bars, "breakout").status).toBe("enter");
    bars[20] = candle(20, 90);
    expect(evaluateSignal(bars, "breakout").status).toBe("exit");
    bars[20] = candle(20, 101);
    expect(evaluateSignal(bars, "breakout").status).toBe("wait");
  });
  it("uses the 20-close population band and mean exit", () => {
    const bars = fixture(20);
    bars[19] = candle(19, 70);
    expect(evaluateSignal(bars, "reversion").status).toBe("enter");
    expect(evaluateSignal(fixture(20), "reversion").status).toBe("exit");
  });
  it("fails closed for invalid chronology", () => {
    const bars = fixture(23);
    bars[22].ts = bars[21].ts;
    expect(evaluateSignal(bars, "trend").status).toBe("unavailable");
  });
});

describe("strict historical CSV parser", () => {
  it("accepts zoned ISO, CRLF and explicitly defined epoch milliseconds", () => {
    expect(
      parseHistoricalCsv(csv(fixture(60)).replace(/\n/g, "\r\n") + "\r\n")
    ).toHaveLength(60);
    const text = csv(fixture(60)).replace(
      new Date(ts(0)).toISOString(),
      String(ts(0))
    );
    expect(parseHistoricalCsv(text)[0].ts).toBe(ts(0));
  });
  it.each([
    [
      "timezone-free timestamp",
      (s: string) =>
        s.replace("2024-01-01T00:00:00.000Z", "2024-01-01T00:00:00"),
    ],
    [
      "impossible date",
      (s: string) =>
        s.replace("2024-01-01T00:00:00.000Z", "2024-02-31T00:00:00Z"),
    ],
    [
      "impossible clock",
      (s: string) =>
        s.replace("2024-01-01T00:00:00.000Z", "2024-01-01T24:00:00Z"),
    ],
    [
      "duplicate timestamp",
      (s: string) =>
        s.replace("2024-01-02T00:00:00.000Z", "2024-01-01T00:00:00.000Z"),
    ],
    [
      "seconds mistaken for milliseconds",
      (s: string) => s.replace("2024-01-01T00:00:00.000Z", "1704067200"),
    ],
    ["missing volume", (s: string) => s.replace(",10000\n", ",\n")],
    [
      "NaN price",
      (s: string) => s.replace(",100,101,99,100,", ",NaN,101,99,100,"),
    ],
    [
      "bad OHLC",
      (s: string) => s.replace(",100,101,99,100,", ",100,98,99,100,"),
    ],
    ["negative volume", (s: string) => s.replace(",10000\n", ",-1\n")],
    ["fractional volume", (s: string) => s.replace(",10000\n", ",1.5\n")],
    ["wrong header", (s: string) => s.replace("timestamp,", "date,")],
    ["blank row", (s: string) => s + "\n\n"],
  ])("rejects %s", (_, mutate) =>
    expect(() => parseHistoricalCsv(mutate(csv(fixture(60))))).toThrow()
  );
  it("bounds size and row count", () => {
    expect(() => parseHistoricalCsv("x".repeat(MAX_CSV_BYTES + 1))).toThrow(
      /2 MB/
    );
    expect(() => parseHistoricalCsv(csv(fixture(59)))).toThrow(/60/);
    expect(() => parseHistoricalCsv(csv(fixture(20001)))).toThrow(/20,000/);
  });
});

describe("chronological backtest", () => {
  it("uses next-bar opens, not signal closes, for both entries and exits", () => {
    const result = run(tradingFixture());
    const trade = result.development.trades[0];
    expect(trade.entrySignalAt).toBe(ts(25));
    expect(trade.entryAt).toBe(ts(26));
    expect(trade.entryPrice).toBe(123);
    expect(trade.exitSignalAt).toBe(ts(40));
    expect(trade.exitAt).toBe(ts(41));
    expect(trade.exitPrice).toBe(79);
    expect(trade.exitReason).toBe("signal-next-open");
  });
  it("splits 70/30, starts flat and warms holdout indicators from earlier data", () => {
    const bars = fixture();
    bars[70] = candle(70, 110);
    bars[71] = candle(71, 110, 111);
    const result = run(bars);
    expect(result.split.developmentBars).toBe(70);
    expect(result.split.holdoutBars).toBe(30);
    expect(result.holdout.start).toBe(ts(70));
    expect(result.holdout.trades[0].entrySignalAt).toBe(ts(70));
    expect(result.holdout.trades[0].entryAt).toBe(ts(71));
    expect(result.development.tradeCount).toBe(0);
  });
  it("never carries an order from development into holdout", () => {
    const bars = fixture();
    bars[69] = candle(69, 110);
    bars[70] = candle(70, 110);
    const result = run(bars);
    expect(result.holdout.tradeCount).toBe(0);
    expect(result.development.tradeCount).toBe(0); // Last development signal has no next bar inside that segment.
  });
  it("does not let holdout future prices change development outcomes", () => {
    const bars = tradingFixture(),
      changed = bars.map((b, i) => (i >= 70 ? candle(i, 500 + i) : b));
    expect(run(bars).development).toEqual(run(changed).development);
  });
  it("charges fee and adverse slippage on each side", () => {
    const bars = fixture().map((b, i) =>
      i >= 25 && i < 40 ? candle(i, 110) : i >= 40 && i < 70 ? candle(i, 90) : b
    );
    const free = run(bars),
      cost = run(bars, 10, 20);
    const t = cost.development.trades[0];
    expect(t.entryPrice).toBe(110 * 1.002);
    expect(t.exitPrice).toBe(90 * 0.998);
    expect(t.fees).toBeCloseTo(
      t.quantity * (110 * 1.002 + 90 * 0.998) * 0.001,
      3
    );
    expect(cost.development.finalEquity).toBeLessThan(
      free.development.finalEquity
    );
  });
  it("labels end-of-period liquidation and includes its costs", () => {
    const bars = fixture().map((b, i) => (i >= 25 ? candle(i, 110 + i) : b));
    const result = run(bars, 10, 5),
      period = result.development;
    expect(period.trades.at(-1)?.exitReason).toBe("end-of-period-liquidation");
    expect(period.trades.at(-1)?.exitAt).toBe(ts(69));
    expect(period.totalFees).toBeGreaterThan(0);
    expect(period.equity.at(-1)?.value).toBe(period.finalEquity);
  });
  it("cancels a next-open fill on zero volume and does not fabricate a trade", () => {
    const bars = fixture();
    bars[25] = candle(25, 110);
    bars[26].volume = 0;
    const result = run(bars);
    expect(result.development.tradeCount).toBe(0);
    expect(result.development.skippedFills).toBe(1);
  });
  it("rejects unknown rules and invalid costs or split", () => {
    for (const feeBps of [-1, NaN, Infinity, 501])
      expect(() =>
        runBacktest({
          csv: csv(fixture()),
          strategy: "trend",
          feeBps,
          slippageBps: 1,
        })
      ).toThrow();
    expect(() =>
      runBacktest({
        csv: csv(fixture()),
        strategy: "LLP" as "trend",
        feeBps: 1,
        slippageBps: 1,
      })
    ).toThrow(/disabled/);
    expect(() =>
      runBacktest({
        csv: csv(fixture()),
        strategy: "trend",
        feeBps: 1,
        slippageBps: 1,
        holdoutPct: 99,
      })
    ).toThrow(/Holdout/);
  });
});
