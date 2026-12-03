import { istDate, type BrokerCandle } from "./lensMarket";

export type CandleIntervalMinutes = 1 | 5 | 15;

const MINUTE = 60_000;
const IST_OFFSET = 330 * MINUTE;
const SESSION_OPEN = 555; // 09:15 IST, not UTC wall-clock multiples.
const SESSION_END = 930; // Index upper bound; qualified equity feeds end earlier.

/**
 * Aggregate qualified one-minute observations, never manufacture confirmation.
 * The caller supplies current-epoch eligibleBars for decisions, NOT retained chart
 * history. This function cannot establish stream provenance or trading holidays.
 * Duplicate timestamps or malformed time/OHLC input fail the whole batch closed.
 * Missing/invalid volume instead makes that bucket's volume unknown (null).
 */
export function aggregateClosedCandles(
  bars: readonly BrokerCandle[],
  intervalMinutes: CandleIntervalMinutes,
  now: number
): BrokerCandle[] {
  if (
    !Number.isSafeInteger(now) ||
    !Number.isFinite(new Date(now + IST_OFFSET).getTime()) ||
    ![1, 5, 15].includes(intervalMinutes)
  )
    return [];

  const seen = new Set<number>();
  for (const bar of bars) {
    if (
      !bar ||
      !Number.isSafeInteger(bar.ts) ||
      bar.ts % MINUTE !== 0 ||
      !Number.isFinite(new Date(bar.ts + IST_OFFSET).getTime()) ||
      seen.has(bar.ts) ||
      ![bar.open, bar.high, bar.low, bar.close].every(
        p => Number.isFinite(p) && p > 0
      ) ||
      bar.low > Math.min(bar.open, bar.close) ||
      bar.high < Math.max(bar.open, bar.close) ||
      (bar.confirmedAt !== null && !Number.isSafeInteger(bar.confirmedAt))
    )
      return [];
    seen.add(bar.ts);
  }

  const today = istDate(now);
  const buckets = new Map<number, BrokerCandle[]>();
  for (const bar of bars) {
    const local = new Date(bar.ts + IST_OFFSET);
    const weekday = local.getUTCDay();
    const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
    if (
      istDate(bar.ts) !== today ||
      weekday < 1 ||
      weekday > 5 ||
      minute < SESSION_OPEN ||
      minute >= SESSION_END ||
      bar.ts + MINUTE > now ||
      bar.confirmedAt === null ||
      bar.confirmedAt < bar.ts + MINUTE ||
      bar.confirmedAt > now ||
      istDate(bar.confirmedAt) !== today
    )
      continue;

    const bucketStart =
      bar.ts - ((minute - SESSION_OPEN) % intervalMinutes) * MINUTE;
    if (bucketStart + intervalMinutes * MINUTE > now) continue;
    const bucket = buckets.get(bucketStart) ?? [];
    bucket.push(bar);
    buckets.set(bucketStart, bucket);
  }

  const result: BrokerCandle[] = [];
  for (const [ts, bucket] of [...buckets].sort(([a], [b]) => a - b)) {
    bucket.sort((a, b) => a.ts - b.ts);
    if (
      bucket.length !== intervalMinutes ||
      bucket.some((bar, i) => bar.ts !== ts + i * MINUTE)
    )
      continue;
    let volume: number | null = 0;
    for (const bar of bucket) {
      if (
        volume === null ||
        bar.volume === null ||
        !Number.isSafeInteger(bar.volume) ||
        bar.volume < 0 ||
        !Number.isSafeInteger(volume + bar.volume)
      )
        volume = null;
      else volume += bar.volume;
    }
    result.push({
      ts,
      open: bucket[0].open,
      high: Math.max(...bucket.map(bar => bar.high)),
      low: Math.min(...bucket.map(bar => bar.low)),
      close: bucket[bucket.length - 1].close,
      volume,
      confirmedAt: Math.max(...bucket.map(bar => bar.confirmedAt!)),
    });
  }
  return result;
}
