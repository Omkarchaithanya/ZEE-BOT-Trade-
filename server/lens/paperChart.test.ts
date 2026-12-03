import { describe, expect, it } from "vitest";
import type { BrokerCandle } from "../../shared/lensMarket";
import { seededEmaV2 } from "../../shared/lensStrategy";
import { projectPaperChart } from "./paperChart";
import { scanPaperV2, type PaperScanInput } from "./paperScanner";

const start = Date.parse("2026-12-03T09:15:00+05:30");
const now = start + 110 * 60_000 + 5_000;
function fixture(): PaperScanInput {
  const eligibleBars: BrokerCandle[] = Array.from({ length: 110 }, (_, i) => ({
    ts: start + i * 60_000,
    open: 100 + i,
    high: 101 + i,
    low: 99 + i,
    close: 100 + i,
    volume: 100,
    confirmedAt: start + (i + 1) * 60_000 + 500,
  }));
  const last = eligibleBars.at(-1)!;
  return {
    quote: {
      symbol: "RELIANCE",
      state: "live",
      price: last.close,
      previousClose: null,
      exchangeAt: now - 1_000,
      providerAt: now - 500,
      receivedAt: now - 100,
      volume: 1000,
      depth: [],
      spreadBps: null,
    },
    eligibleBars,
    streamEpoch: `1:${start}`,
    completedBar: {
      startAt: last.ts,
      availableAt: now - 200,
      open: last.open,
      high: last.high,
      low: last.low,
      close: last.close,
      volume: last.volume,
    },
  };
}
const chart = (input = fixture(), at = now) =>
  projectPaperChart("RELIANCE", input, at);
function expectBlank(input: PaperScanInput | undefined, at = now) {
  expect(projectPaperChart("RELIANCE", input, at)).toMatchObject({
    bars: [],
    overlays: [],
    evidenceAt: null,
    validUntil: null,
  });
}

describe("qualified paper chart projection", () => {
  it("returns only the scanner's qualified tail and matching seeded overlays, never mutating input", () => {
    const input = fixture(),
      before = JSON.stringify(input),
      receipt = chart(input);
    expect(receipt.state).toBe("live");
    expect(receipt.evidenceAt).toBe(now - 1_000);
    expect(receipt.validUntil).toBe(now + 14_000);
    expect(receipt.bars).toEqual(input.eligibleBars);
    expect(receipt.bars).not.toBe(input.eligibleBars);
    const scanner = scanPaperV2(new Map([["RELIANCE", input]]), now).get(
      "RELIANCE"
    )!;
    expect(receipt.overlays.at(-1)?.ema9).toBe(scanner.features?.ema9);
    expect(receipt.overlays.at(-1)?.ema21).toBe(scanner.features?.ema21);
    for (let i = 0; i < receipt.bars.length; i++) {
      const point = receipt.overlays[i],
        closes = receipt.bars.slice(0, i + 1).map(b => b.close);
      expect(point.ts).toBe(receipt.bars[i].ts);
      expect(point.ema9).toBe(seededEmaV2(closes, 9));
      expect(point.ema21).toBe(seededEmaV2(closes, 21));
    }
    expect(receipt.overlays[8].ema9).not.toBeNull();
    expect(receipt.overlays[19].ema21).toBeNull();
    expect(receipt.overlays[20]).toMatchObject({
      priorHigh20: 120,
      priorLow10: 109,
    });
    expect(JSON.stringify(input)).toBe(before);
  });
  it("excludes the current extreme from both channels", () => {
    const p = fixture(),
      last = p.eligibleBars.at(-1)!;
    last.high = 900;
    last.low = 1;
    p.completedBar!.high = 900;
    p.completedBar!.low = 1;
    expect(chart(p).overlays.at(-1)).toMatchObject({
      priorHigh20: 209,
      priorLow10: 198,
    });
  });
  it("blanks missing, stale, closed, unsigned, missing-current and incompatible epoch evidence", () => {
    expectBlank(undefined);
    for (const mutate of [
      (p: PaperScanInput) => {
        p.quote = undefined;
      },
      (p: PaperScanInput) => {
        p.quote!.state = "stale";
      },
      (p: PaperScanInput) => {
        p.quote!.state = "closed";
      },
      (p: PaperScanInput) => {
        p.quote!.exchangeAt = now - 15_000;
      },
      (p: PaperScanInput) => {
        p.quote!.providerAt = p.quote!.exchangeAt! - 1;
      },
      (p: PaperScanInput) => {
        p.completedBar = null;
      },
      (p: PaperScanInput) => {
        p.completedBar!.close += 1;
      },
      (p: PaperScanInput) => {
        p.eligibleBars = p.eligibleBars.slice(0, -1);
      },
      (p: PaperScanInput) => {
        p.streamEpoch = null;
      },
      (p: PaperScanInput) => {
        p.streamEpoch = `2:${start + 60_000}`;
      },
      (p: PaperScanInput) => {
        p.eligibleBars.at(-1)!.confirmedAt = null;
      },
    ]) {
      const p = fixture();
      mutate(p);
      expectBlank(p);
    }
    expectBlank(fixture(), Date.parse("2026-12-03T16:00:00+05:30"));
    expect(projectPaperChart("NIFTY", fixture(), now).state).toBe("restricted");
  });
  it("resets overlays at gaps and valid active-epoch boundaries", () => {
    const p = fixture();
    p.eligibleBars = p.eligibleBars.filter((_, i) => i !== 99);
    const receipt = chart(p);
    expect(receipt.bars).toHaveLength(10);
    expect(receipt.bars[0].ts).toBe(start + 100 * 60_000);
    expect(receipt.overlays[0]).toMatchObject({
      ema9: null,
      ema21: null,
      priorHigh20: null,
      priorLow10: null,
    });
    expect(receipt.overlays.at(-1)?.ema21).toBeNull();
    p.streamEpoch = `2:${start + 100 * 60_000}`;
    expectBlank(p);
    p.eligibleBars = p.eligibleBars.slice(-10);
    expect(chart(p)).toEqual(receipt);
  });
  it("expires at the next expected completed minute even when the quote remains young", () => {
    const at = start + 111 * 60_000 - 2_000,
      p = fixture();
    Object.assign(p.quote!, {
      exchangeAt: at - 100,
      providerAt: at - 50,
      receivedAt: at - 10,
    });
    p.completedBar!.availableAt = at - 20;
    const receipt = chart(p, at);
    expect(receipt.validUntil).toBe(start + 111 * 60_000);
    expectBlank(p, receipt.validUntil!);
    expectBlank(fixture(), now + 14_000);
  });
});
