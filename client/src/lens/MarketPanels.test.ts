import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INSTRUMENTS, type BrokerCandle, type Quote } from "@shared/lensMarket";
import { chartCandles, PricePanel } from "./MarketPanels";

const start = Date.parse("2026-12-03T09:15:00+05:30");
const now = start + 90 * 60_000;
const bars: BrokerCandle[] = Array.from({ length: 75 }, (_, i) => ({
  ts: start + i * 60_000,
  open: 8765 + i,
  high: 8767 + i,
  low: 8764 + i,
  close: 8766 + i,
  volume: 1234,
  confirmedAt: start + (i + 1) * 60_000 + 100,
}));
const quote: Quote = {
  symbol: "RELIANCE",
  state: "live",
  price: 98765.43,
  previousClose: 98000,
  exchangeAt: now - 100,
  providerAt: now - 50,
  receivedAt: now,
  volume: 1234567,
  depth: [],
  spreadBps: null,
};
const props = {
  instrument: INSTRUMENTS.find(i => i.symbol === "RELIANCE")!,
  select: () => {},
  quote,
  bars,
  state: "live" as const,
  source: "Test-only source",
  detail: "Fixture detail",
  setup: () => {},
};
afterEach(() => vi.useRealTimers());

describe("Market Terminal chart timeframes", () => {
  it("changes actual aggregation for 1m, 5m and 15m instead of a lookback label", () => {
    const one = chartCandles(bars, 1, now);
    const five = chartCandles(bars, 5, now);
    const fifteen = chartCandles(bars, 15, now);
    expect(one).toHaveLength(60);
    expect(one[0].ts).toBe(bars[15].ts);
    expect(five).toHaveLength(15);
    expect(five[0]).toMatchObject({
      ts: start,
      open: bars[0].open,
      high: bars[4].high,
      low: bars[0].low,
      close: bars[4].close,
      volume: 6170,
    });
    expect(fifteen).toHaveLength(5);
    expect(fifteen[0].close).toBe(bars[14].close);
    expect(fifteen[0].volume).toBe(18510);
    expect(chartCandles(bars, "session", now)).toHaveLength(75);
  });

  it("draws candle bodies/wicks from retained closed observations and labels decisions separately", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const html = renderToStaticMarkup(createElement(PricePanel, props));
    expect(html.match(/data-candle-ts=/g)).toHaveLength(75);
    expect(html).toContain("closed 1-minute OHLC candles");
    expect(html).toContain("O 8,765.00");
    expect(html).toContain("H 8,767.00");
    expect(html).toContain("Paper nse-rules/2: 1m with closed 5m context");
    expect(html).toContain("Chart selection does not alter decisions");
    expect(html).toContain(
      "Signal Lab and live execution remain on nse-rules/1"
    );
    expect(html).toContain("all retained closed 1m observations");
    expect(html).not.toContain("close line");
  });

  it.each(["restricted", "unconfigured"] as const)(
    "preserves no-market-numbers masking for %s, even with cached incoming props",
    state => {
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const html = renderToStaticMarkup(
        createElement(PricePanel, { ...props, state })
      );
      expect(html).not.toContain("data-candle-ts");
      expect(html).not.toContain("98,765.43");
      expect(html).not.toContain("8,765");
      expect(html).not.toContain("1,234");
      expect(html).not.toContain("Last seen");
      expect(html).toContain("Trade / packet time · —");
      expect(html).not.toContain("₹");
    }
  );

  it("shows retained closed candles but never a current quote when stale", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const html = renderToStaticMarkup(
      createElement(PricePanel, { ...props, state: "stale" })
    );
    expect(html).toContain("Retained session observations · not a live quote");
    expect(html).toContain("data-candle-ts");
    expect(html).not.toContain("98,765.43");
  });

  it("never renders an unconfirmed close or invents missing volume", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const input = bars.slice(0, 3).map(b => ({ ...b }));
    input[0].confirmedAt = null;
    input[1].volume = null;
    const html = renderToStaticMarkup(
      createElement(PricePanel, { ...props, bars: input })
    );
    expect(html.match(/data-candle-ts=/g)).toHaveLength(2);
    expect(html).not.toContain(`data-candle-ts="${input[0].ts}"`);
    expect(html).toContain("Volume unavailable");
    expect(chartCandles(input, 5, now)).toEqual([]);
  });
});
