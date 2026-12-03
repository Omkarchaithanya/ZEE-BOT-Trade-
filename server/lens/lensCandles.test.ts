import { describe, expect, it } from "vitest";
import { aggregateClosedCandles } from "../../shared/lensCandles";
import type { BrokerCandle } from "../../shared/lensMarket";

const minute = 60_000;
const start = Date.parse("2026-12-03T09:15:00+05:30");
function series(count: number, at = start): BrokerCandle[] {
  return Array.from({ length: count }, (_, i) => ({
    ts: at + i * minute,
    open: 100 + i,
    high: 103 + i,
    low: 98 + i,
    close: 101 + i,
    volume: 10 + i,
    confirmedAt: at + (i + 1) * minute + 100,
  }));
}
const now = start + 60 * minute;

describe("aggregateClosedCandles", () => {
  it("aligns 5m buckets to the 09:15 IST session, not the first observation", () => {
    const bars = series(11, start + minute);
    const result = aggregateClosedCandles(bars, 5, now);
    expect(result).toHaveLength(1);
    expect(result[0].ts).toBe(start + 5 * minute);
    expect(result[0].open).toBe(bars[4].open);
    expect(result[0].close).toBe(bars[8].close);
  });

  it("preserves standard 15m OHLC, summed volume, start timestamp and max confirmation", () => {
    const bars = series(15);
    bars[2].high = 200;
    bars[8].low = 50;
    // An earlier minute may be confirmed later than the last constituent.
    bars[1].confirmedAt = start + 20 * minute;
    expect(aggregateClosedCandles(bars, 15, now)).toEqual([
      {
        ts: start,
        open: 100,
        high: 200,
        low: 50,
        close: 115,
        volume: bars.reduce((sum, b) => sum + b.volume!, 0),
        confirmedAt: start + 20 * minute,
      },
    ]);
  });

  it("does not fill a gap, shift a bucket, or discard the next complete bucket", () => {
    const bars = series(10).filter((_, i) => i !== 2);
    expect(aggregateClosedCandles(bars, 5, now).map(b => b.ts)).toEqual([
      start + 5 * minute,
    ]);
  });

  it("elapsed wall time cannot confirm a constituent", () => {
    const bars = series(5);
    bars[4].confirmedAt = null;
    expect(aggregateClosedCandles(bars, 5, now)).toEqual([]);
    expect(aggregateClosedCandles(bars, 1, now)).toHaveLength(4);
    bars[4].confirmedAt = bars[4].ts + minute - 1;
    expect(aggregateClosedCandles(bars, 5, now)).toEqual([]);
  });

  it("excludes future confirmation even after bucket close", () => {
    const bars = series(5);
    bars[2].confirmedAt = now + 1;
    expect(aggregateClosedCandles(bars, 5, now)).toEqual([]);
  });

  it("excludes forming, current and future buckets", () => {
    const bars = series(10);
    const atClose = start + 5 * minute;
    expect(aggregateClosedCandles(bars, 5, atClose)).toEqual([]);
    expect(aggregateClosedCandles(bars, 5, atClose + 100)).toHaveLength(1);
    expect(aggregateClosedCandles(bars, 5, atClose - 1)).toEqual([]);
    expect(aggregateClosedCandles(bars, 1, start + 100)).toEqual([]);
  });

  it("isolates the current IST date and does not join bars across days", () => {
    const yesterday = series(5, start - 24 * 60 * minute);
    const today = series(5);
    expect(aggregateClosedCandles([...yesterday, ...today], 5, now)).toEqual(
      aggregateClosedCandles(today, 5, now)
    );
    expect(aggregateClosedCandles(yesterday, 5, now)).toEqual([]);
    expect(
      aggregateClosedCandles([...yesterday.slice(0, 4), today[4]], 5, now)
    ).toEqual([]);
    const overnight = series(5);
    overnight[0].confirmedAt = now + 24 * 60 * minute;
    expect(
      aggregateClosedCandles(overnight, 5, now + 24 * 60 * minute)
    ).toEqual([]);
  });

  it("rejects weekends, pre-open minutes and starts at/after 15:30", () => {
    for (const at of [
      Date.parse("2026-12-05T09:15:00+05:30"),
      Date.parse("2026-12-06T09:15:00+05:30"),
      start - minute,
      Date.parse("2026-12-03T15:30:00+05:30"),
    ])
      expect(aggregateClosedCandles(series(1, at), 1, at + 5 * minute)).toEqual(
        []
      );
    const final = Date.parse("2026-12-03T15:15:00+05:30");
    expect(
      aggregateClosedCandles(series(15, final), 15, final + 16 * minute)
    ).toHaveLength(1);
  });

  it("rejects duplicate timestamps, including identical duplicates", () => {
    const bars = series(10);
    expect(aggregateClosedCandles([...bars, { ...bars[0] }], 5, now)).toEqual(
      []
    );
    expect(
      aggregateClosedCandles([...bars, { ...bars[0], close: 102 }], 1, now)
    ).toEqual([]);
  });

  it.each([
    { ts: NaN },
    { ts: Infinity },
    { ts: start + 1 },
    { open: 0 },
    { high: NaN },
    { low: -1 },
    { close: Infinity },
    { high: 99 },
    { low: 102 },
    { confirmedAt: NaN },
    { confirmedAt: Infinity },
    { confirmedAt: start + 0.1 },
  ])("fails malformed time/OHLC input closed: %j", patch => {
    const bars = series(5);
    Object.assign(bars[0], patch);
    expect(aggregateClosedCandles(bars, 5, now)).toEqual([]);
  });

  it.each([null, NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    "uses null volume if any constituent volume is unknown/invalid: %s",
    volume => {
      const bars = series(5);
      bars[2].volume = volume;
      expect(aggregateClosedCandles(bars, 5, now)[0].volume).toBeNull();
    }
  );

  it("rejects unsafe volume sums and preserves genuine zero volume", () => {
    const bars = series(5).map(b => ({ ...b, volume: 0 }));
    expect(aggregateClosedCandles(bars, 5, now)[0].volume).toBe(0);
    bars[0].volume = Number.MAX_SAFE_INTEGER;
    bars[4].volume = 1;
    expect(aggregateClosedCandles(bars, 5, now)[0].volume).toBeNull();
  });

  it("sorts without mutating the input or sharing returned candle objects", () => {
    const bars = series(5).reverse();
    const frozen = bars.map(b => Object.freeze({ ...b }));
    Object.freeze(frozen);
    const result = aggregateClosedCandles(frozen, 1, now);
    expect(result.map(b => b.ts)).toEqual(series(5).map(b => b.ts));
    result[0].close = 999;
    expect(frozen[4].close).toBe(101);
    expect(aggregateClosedCandles([], 5, now)).toEqual([]);
  });

  it("fails invalid current clocks closed", () => {
    for (const clock of [NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER])
      expect(aggregateClosedCandles(series(5), 5, clock)).toEqual([]);
  });
});
