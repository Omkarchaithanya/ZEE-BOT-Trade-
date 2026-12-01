import { describe, expect, it } from "vitest";
import { elapsedReceiptMs } from "./receiptClock";

const receipt = Date.parse("2026-12-01T05:00:00Z");

describe("browser receipt freshness", () => {
  it("ages using elapsed monotonic time even if the wall clock rolls back", () => {
    expect(elapsedReceiptMs(receipt, receipt - 30_000, 10, 7_510)).toBe(7_500);
  });

  it("does not extend a deadline when the wall clock jumps ahead or the monotonic clock stalls", () => {
    expect(elapsedReceiptMs(receipt, receipt + 15_000, 10, 10)).toBe(15_000);
  });

  it("never makes an existing receipt younger after a clock correction", () => {
    expect(elapsedReceiptMs(receipt, receipt + 3_000, 10, 3_010, 15_000)).toBe(
      15_000
    );
  });

  it("treats a missing receipt as unusable", () => {
    expect(elapsedReceiptMs(0, receipt, 10, 10)).toBe(Infinity);
  });
});
