import { describe, expect, it, vi, afterEach } from "vitest";
import {
  runRobustness,
  robustnessInputSchema,
  ROBUSTNESS_POLICY_VERSION,
  type RobustnessInput,
} from "./robustness";
import { cashChargeEstimate, CASH_COSTS_VERSION } from "./cashCosts";

type Row = {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
/** Synthetic values exist ONLY in unit-test fixtures; never an app fallback or example upload. */
function fixture(
  options: {
    sessions?: number;
    start?: string;
    flat?: boolean;
    rowsPerSession?: number;
    edit?: (row: Row, index: number, session: number) => Row | null;
  } = {}
): RobustnessInput {
  const rows: Row[] = [];
  let day = Date.parse(`${options.start ?? "2025-01-06"}T09:15:00+05:30`);
  for (let session = 0; session < (options.sessions ?? 12); session++) {
    while ([0, 6].includes(new Date(day + 330 * 60_000).getUTCDay()))
      day += 86_400_000;
    let previous = 100;
    for (let i = 0; i < (options.rowsPerSession ?? 75); i++) {
      const close = options.flat ? 100 : i >= 21 && i < 29 ? 110 : 100;
      const row = {
        ts: day + i * 300_000,
        open: previous,
        high: Math.max(previous, close) + 0.1,
        low: Math.min(previous, close) - 0.1,
        close,
        volume: 1000,
      };
      previous = close;
      const edited = options.edit ? options.edit(row, i, session) : row;
      if (edited) rows.push(edited);
    }
    day += 86_400_000;
  }
  return {
    csv: [
      "timestamp,open,high,low,close,volume",
      ...rows.map(
        r => `${r.ts},${r.open},${r.high},${r.low},${r.close},${r.volume}`
      ),
    ].join("\n"),
    dataset: {
      symbol: "RELIANCE",
      interval: "5m",
      adjustment: "unadjusted",
      timestampBasis: "open",
      provider: "unit-test fixture only",
      datasetVersion: "fixture-v1",
      ownerAttested: true,
    },
    strategy: "breakout",
  };
}
const allSessions = (result: ReturnType<typeof runRobustness>, scenario = 0) =>
  result.scenarios[scenario].folds.flatMap(f => f.sessions);
const allTrades = (result: ReturnType<typeof runRobustness>, scenario = 0) =>
  allSessions(result, scenario).flatMap(s => s.trades);
afterEach(() => vi.useRealTimers());

describe("historical robustness input and bounded scope", () => {
  it("requires actual owner attestation and an explicit open timestamp basis", () => {
    const input = fixture();
    expect(robustnessInputSchema.safeParse(input).success).toBe(true);
    expect(() =>
      runRobustness({
        ...input,
        dataset: { ...input.dataset, ownerAttested: false },
      } as never)
    ).toThrow();
    const { timestampBasis: _basis, ...dataset } = input.dataset;
    expect(() => runRobustness({ ...input, dataset } as never)).toThrow();
    expect(() =>
      runRobustness({
        ...input,
        dataset: { ...input.dataset, timestampBasis: "close" },
      } as never)
    ).toThrow();
  });
  it("rejects unknown fields, LLP, adjusted prices and unsupported daily/longer intervals", () => {
    const input = fixture();
    expect(() => runRobustness({ ...input, feeBps: 0 } as never)).toThrow();
    expect(() =>
      runRobustness({ ...input, strategy: "llp" } as never)
    ).toThrow();
    for (const interval of ["1d", "15m", "60m"])
      expect(() =>
        runRobustness({
          ...input,
          dataset: { ...input.dataset, interval },
        } as never)
      ).toThrow();
    expect(() =>
      runRobustness({
        ...input,
        dataset: { ...input.dataset, adjustment: "split-adjusted" },
      } as never)
    ).toThrow();
  });
  it("reuses the strict CSV parser, rejecting duplicate timestamps and malformed prices", () => {
    const input = fixture();
    const rows = input.csv.split("\n");
    rows[2] = rows[1];
    expect(() => runRobustness({ ...input, csv: rows.join("\n") })).toThrow(
      /ascending/
    );
    expect(() =>
      runRobustness({
        ...input,
        csv: input.csv.replace("timestamp,open", "time,open"),
      })
    ).toThrow(/header/);
    expect(() =>
      runRobustness(
        fixture({ edit: (r, i) => (i === 0 ? { ...r, close: 100.001 } : r) })
      )
    ).toThrow(/whole-paise/);
  });
  it("rejects off-grid, after-hours, weekend, and incomplete future bars", () => {
    expect(() =>
      runRobustness(fixture({ edit: r => ({ ...r, ts: r.ts + 60_000 }) }))
    ).toThrow(/aligned/);
    expect(() =>
      runRobustness(fixture({ edit: r => ({ ...r, ts: r.ts + 1000 }) }))
    ).toThrow(/aligned/);
    expect(() =>
      runRobustness(fixture({ edit: r => ({ ...r, ts: r.ts - 60 * 60_000 }) }))
    ).toThrow(/regular-session/);
    expect(() =>
      runRobustness(
        fixture({
          edit: (r, _i, s) => ({
            ...r,
            ts: r.ts + (s === 0 ? -2 * 86_400_000 : 0),
          }),
        })
      )
    ).toThrow(/regular-session/);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-01-06T09:15:00+05:30"));
    expect(() => runRobustness(fixture())).toThrow(/completed/);
  });
  it("fails closed before supported charge dates, including on no-trade data", () => {
    expect(() =>
      runRobustness(fixture({ start: "2024-09-02", flat: true }))
    ).toThrow(/unsupported.*no fallback/);
  });
  it("requires enough supplied sessions to reserve all chronological blocks and embargoes", () => {
    expect(() => runRobustness(fixture({ sessions: 11 }))).toThrow(
      /at least 12/
    );
  });
});

describe("chronological folds, sample quality and reproducibility", () => {
  it("predefines disjoint development, two forward blocks, final and three embargo sessions", () => {
    const result = runRobustness(fixture());
    expect(result.coverage.rawRows).toBe(900);
    expect(result.coverage.rawCoveragePct).toBe(100);
    expect(result.coverage.embargoSessions).toHaveLength(3);
    const folds = result.scenarios[0].folds;
    expect(folds.map(f => f.id)).toEqual([
      "development",
      "forward-1",
      "forward-2",
      "final",
    ]);
    const dates = folds.flatMap(f => f.sessions.map(s => s.date));
    expect(new Set(dates).size).toBe(9);
    expect(dates).toEqual([...dates].sort());
    expect(result.coverage.embargoSessions.every(d => !dates.includes(d))).toBe(
      true
    );
    expect(folds.at(-1)!.endSession).toBe("2025-01-21");
    expect(result.assessment.status).toBe("inconclusive");
    expect(
      result.scenarios[0].independentMetrics.usefulIndependentSessions
    ).toBe(6);
  });
  it("reports honest no-signal results and a no-trade baseline, not fabricated fills or confidence", () => {
    const result = runRobustness(fixture({ flat: true }));
    for (const scenario of result.scenarios) {
      expect(scenario.independentMetrics.completedTrades).toBe(0);
      expect(scenario.independentMetrics.meanSessionReturnPct).toBe(0);
      expect(scenario.independentMetrics.noTradeBaselineReturnPct).toBe(0);
      expect(scenario.independentMetrics.netPaisePerCompletedTrade).toBeNull();
      expect(scenario.independentMetrics.sampleStatus).toBe("insufficient");
    }
    expect(allTrades(result)).toEqual([]);
  });
  it("counts raw supplied-session coverage and marks low coverage as not useful", () => {
    const result = runRobustness(fixture({ rowsPerSession: 35, flat: true }));
    expect(result.coverage.rawCoveragePct).toBeCloseTo((35 / 75) * 100, 3);
    expect(result.coverage.usefulSuppliedSessions).toBe(0);
    expect(
      result.scenarios[0].independentMetrics.usefulIndependentSessions
    ).toBe(0);
  });
  it("binds exact CSV, metadata, rules and dated fee versions in the case hash", () => {
    const input = fixture(),
      first = runRobustness(input),
      repeat = runRobustness(input);
    expect(first.researchCase).toEqual(repeat.researchCase);
    expect(first.researchCase.caseSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(first.researchCase.config.policyVersion).toBe(
      ROBUSTNESS_POLICY_VERSION
    );
    expect(first.researchCase.config.costVersion).toBe(CASH_COSTS_VERSION);
    expect(
      runRobustness({ ...input, csv: input.csv + "\n" }).researchCase
        .datasetSha256
    ).not.toBe(first.researchCase.datasetSha256);
    expect(
      runRobustness({
        ...input,
        dataset: { ...input.dataset, datasetVersion: "fixture-v2" },
      }).researchCase.caseSha256
    ).not.toBe(first.researchCase.caseSha256);
  });
  it("does not let future final-block changes alter any earlier decision or fill", () => {
    const first = runRobustness(fixture());
    const revised = runRobustness(
      fixture({
        edit: (r, _i, s) =>
          s >= 8
            ? {
                ...r,
                open: r.open * 2,
                high: r.high * 2,
                low: r.low * 2,
                close: r.close * 2,
              }
            : r,
      })
    );
    for (let scenario = 0; scenario < 2; scenario++)
      expect(first.scenarios[scenario].folds.slice(0, 3)).toEqual(
        revised.scenarios[scenario].folds.slice(0, 3)
      );
  });
  it("never upgrades a substantial descriptive sample into a profitability or model claim", () => {
    const result = runRobustness(fixture({ sessions: 60 }));
    expect(
      result.scenarios[0].independentMetrics.usefulIndependentSessions
    ).toBeGreaterThanOrEqual(20);
    expect(
      result.scenarios[0].independentMetrics.completedTrades
    ).toBeGreaterThanOrEqual(30);
    expect(result.assessment.status).toBe("descriptive-only");
    expect(result.assessment.explanation).toMatch(/No pass\/fail edge claim/);
  });
});

describe("event-time execution, real-source costs and unresolved exposure", () => {
  it("executes only after a completed signal bar, with whole shares, affordable dated charges and exact fee objects", () => {
    const result = runRobustness(fixture());
    expect(allTrades(result)).toHaveLength(9);
    for (const trade of allTrades(result)) {
      expect(trade.entryAt).toBe(trade.entrySignalKnownAt);
      expect(trade.exitAt).toBe(trade.exitSignalKnownAt);
      expect(trade.exitAt).toBeGreaterThan(trade.entryAt);
      expect(trade.entryAt).toBe(
        Date.parse(
          `${new Date(trade.entryAt + 330 * 60_000).toISOString().slice(0, 10)}T11:05:00+05:30`
        )
      );
      expect(trade.entryPricePaise).toBe(Math.ceil(11000 * 1.0002));
      expect(trade.exitPricePaise).toBe(Math.floor(11000 * 0.9998));
      expect(trade.entryCharges).toEqual(
        cashChargeEstimate(
          trade.quantity * trade.entryPricePaise,
          "buy",
          "intraday",
          trade.entryAt,
          false
        )
      );
      expect(trade.exitCharges).toEqual(
        cashChargeEstimate(
          trade.quantity * trade.exitPricePaise,
          "sell",
          "intraday",
          trade.exitAt,
          false
        )
      );
      expect(
        trade.quantity * trade.entryPricePaise + trade.entryCharges.totalPaise
      ).toBeLessThanOrEqual(1_000_000);
      expect(trade.netPnlPaise).toBe(
        trade.quantity * (trade.exitPricePaise - trade.entryPricePaise) -
          trade.entryCharges.totalPaise -
          trade.exitCharges.totalPaise
      );
      expect(trade.exitReason).toBe("six-bar-risk-cap");
    }
    const fee = result.coverage.datedCostCoverage[0];
    expect(fee.buy).toEqual(
      cashChargeEstimate(1_000_000, "buy", "intraday", fee.timestamp, false)
    );
    expect(fee.buy.effectiveFrom).toBe("2024-10-01");
    expect(fee.buy.reviewedOn).toBe("2026-12-01");
  });
  it("applies stress half-spread + incremental slippage once, with one extra full-bar delay", () => {
    const result = runRobustness(fixture());
    const base = allTrades(result)[0],
      stress = allTrades(result, 1)[0];
    expect(stress.entryAt - stress.entrySignalKnownAt).toBe(300_000);
    expect(stress.exitAt - stress.exitSignalKnownAt).toBe(300_000);
    expect(stress.entryAt - base.entryAt).toBe(300_000);
    expect(stress.entryPricePaise).toBe(Math.ceil(11000 * 1.001));
    expect(stress.exitPricePaise).toBe(Math.floor(10000 * 0.999));
    expect(stress.netPnlPaise).toBeLessThan(base.netPnlPaise);
  });
  it("never uses the next supplied bar across a gap as a fill", () => {
    const result = runRobustness(
      fixture({ edit: (r, i) => (i === 22 ? null : r) })
    );
    expect(allTrades(result)).toHaveLength(0);
    expect(allTrades(result, 1)).toHaveLength(0);
    expect(result.coverage.sessionsWithGaps).toBe(12);
    expect(allSessions(result).every(s => s.unresolved === null)).toBe(true);
    expect(
      result.scenarios[0].independentMetrics.usefulIndependentSessions
    ).toBe(0);
  });
  it("quarantines unknown-at-open zero-volume entries rather than inventing completed fills", () => {
    const result = runRobustness(
      fixture({
        edit: (r, i) => (i === 22 || i === 23 ? { ...r, volume: 0 } : r),
      })
    );
    expect(allTrades(result)).toHaveLength(0);
    expect(allTrades(result, 1)).toHaveLength(0);
    expect(allSessions(result).every(s => s.unresolved !== null)).toBe(true);
    expect(
      result.scenarios[0].independentMetrics.meanSessionReturnPct
    ).toBeNull();
  });
  it("leaves gap-affected exposure unresolved and withholds aggregate return/drawdown", () => {
    const result = runRobustness(
      fixture({ edit: (r, i) => (i === 25 ? null : r) })
    );
    const session = allSessions(result)[0];
    expect(session.unresolved?.quantity).toBeGreaterThan(0);
    expect(session.unresolved?.reason).toMatch(/Missing contiguous/);
    expect(session.trades).toEqual([]);
    expect(session.paidChargesPaise).toBeGreaterThan(0);
    expect(session.returnPct).toBeNull();
    expect(
      result.scenarios[0].independentMetrics.meanSessionReturnPct
    ).toBeNull();
    expect(
      result.scenarios[0].independentMetrics.worstSessionDrawdownPct
    ).toBeNull();
    expect(result.assessment.status).toBe("inconclusive");
  });
  it("never force-liquidates the final close or charges a fictional exit", () => {
    const result = runRobustness(fixture({ rowsPerSession: 25 }));
    for (const session of allSessions(result)) {
      expect(session.unresolved).not.toBeNull();
      expect(session.completedTrades).toBe(0);
      expect(session.returnPct).toBeNull();
      const quantity = session.unresolved!.quantity;
      const entryAt = session.unresolved!.entryAt;
      expect(session.paidChargesPaise).toBe(
        cashChargeEstimate(
          quantity * Math.ceil(11000 * 1.0002),
          "buy",
          "intraday",
          entryAt,
          false
        )!.totalPaise
      );
    }
  });
  it("does not manufacture a final exit on zero volume, and does not roll exposure to another session", () => {
    const result = runRobustness(
      fixture({ edit: (r, i) => (i >= 28 ? { ...r, volume: 0 } : r) })
    );
    expect(allSessions(result).every(s => s.unresolved !== null)).toBe(true);
    expect(allTrades(result)).toEqual([]);
    expect(
      allSessions(result).every(
        s =>
          new Date(s.unresolved!.entryAt + 330 * 60_000)
            .toISOString()
            .slice(0, 10) === s.date
      )
    ).toBe(true);
  });
  it("keeps opportunity denominators including signals abstained at missing end-of-data", () => {
    const result = runRobustness(fixture({ rowsPerSession: 22 }));
    expect(allSessions(result).every(s => s.eligibleOpportunities === 1)).toBe(
      true
    );
    expect(allTrades(result)).toEqual([]);
    expect(
      result.scenarios[0].independentMetrics.netPaisePerEligibleOpportunity
    ).toBe(0);
    expect(result.scenarios[0].independentMetrics.sampleStatus).toBe(
      "insufficient"
    );
  });
});

describe("additional risk and runtime boundaries", () => {
  it("bounds sparse-session output rather than accepting 20,000 tiny daily objects", () => {
    expect(() =>
      runRobustness(fixture({ sessions: 261, rowsPerSession: 1, flat: true }))
    ).toThrow(/at most 260/);
  });
  it("uses the known completed source volume to abstain, not a later candle's volume", () => {
    const result = runRobustness(
      fixture({ edit: (r, i) => (i === 21 ? { ...r, volume: 0 } : r) })
    );
    for (let scenario = 0; scenario < 2; scenario++) {
      expect(allTrades(result, scenario)).toEqual([]);
      expect(
        allSessions(result, scenario).every(
          s => s.skippedOrders > 0 && !s.unresolved
        )
      ).toBe(true);
      expect(
        result.scenarios[scenario].independentMetrics.meanSessionReturnPct
      ).toBe(0);
    }
  });
  it("supports explicitly open-stamped one-minute history without assuming missing bars exist", () => {
    const input = fixture({
      edit: (r, i) => ({ ...r, ts: r.ts - i * 240_000 }),
    });
    const result = runRobustness({
      ...input,
      dataset: { ...input.dataset, interval: "1m" },
    });
    expect(allTrades(result)).toHaveLength(9);
    expect(result.coverage.rawCoveragePct).toBe(20);
    expect(result.coverage.usefulSuppliedSessions).toBe(0);
    expect(allTrades(result)[0].exitAt - allTrades(result)[0].entryAt).toBe(
      6 * 60_000
    );
  });
  it("honors a completed fixed-rule exit before the six-bar risk cap", () => {
    const result = runRobustness(
      fixture({
        edit: (r, i) => {
          if (i < 22) return r;
          const open = i === 22 ? 110 : 90,
            close = 90;
          return {
            ...r,
            open,
            close,
            high: Math.max(open, close) + 0.1,
            low: 89.9,
          };
        },
      })
    );
    expect(allTrades(result)[0].exitReason).toBe("fixed-rule");
    expect(allTrades(result)[0].exitAt - allTrades(result)[0].entryAt).toBe(
      300_000
    );
  });
  it("predeclares a scheduled cutoff exit, and cancels delayed entries at the entry cutoff", () => {
    const result = runRobustness(
      fixture({
        flat: true,
        edit: (r, i) => {
          if (i < 64) return r;
          const open = i === 64 ? 100 : 110;
          return {
            ...r,
            open,
            close: 110,
            high: 110.1,
            low: Math.min(open, 110) - 0.1,
          };
        },
      })
    );
    expect(allTrades(result)).toHaveLength(9);
    expect(
      allTrades(result).every(t => t.exitReason === "scheduled-cutoff")
    ).toBe(true);
    expect(
      new Date(allTrades(result)[0].exitAt + 330 * 60_000)
        .toISOString()
        .slice(11, 16)
    ).toBe("15:00");
    expect(allTrades(result, 1)).toEqual([]);
    expect(
      allSessions(result, 1).every(s => s.skippedOrders > 0 && !s.unresolved)
    ).toBe(true);
  });
  it("preserves both exact charge eras across the March 2026 boundary", () => {
    const result = runRobustness(fixture({ start: "2026-02-23", flat: true }));
    expect(
      new Set(result.coverage.datedCostCoverage.map(d => d.buy.effectiveFrom))
    ).toEqual(new Set(["2024-10-01", "2026-03-01"]));
    expect(
      result.coverage.datedCostCoverage.every(d => d.buy.afterReview === false)
    ).toBe(true);
  });
  it("never lets later intrabar highs/lows/close values change an already modeled entry open", () => {
    const first = runRobustness(fixture());
    const revised = runRobustness(
      fixture({
        edit: (r, i) =>
          i === 22 ? { ...r, high: 500, low: 50, close: 105 } : r,
      })
    );
    const before = allTrades(first)[0],
      after = allTrades(revised)[0];
    expect(after.entryAt).toBe(before.entryAt);
    expect(after.entrySignalKnownAt).toBe(before.entrySignalKnownAt);
    expect(after.entryPricePaise).toBe(before.entryPricePaise);
    expect(after.quantity).toBe(before.quantity);
    expect(after.entryCharges).toEqual(before.entryCharges);
  });
});
