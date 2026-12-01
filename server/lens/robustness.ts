import { createHash } from "node:crypto";
import { z } from "zod";
import {
  backtestInputSchema,
  historicalDatasetSchema,
  parseHistoricalCsv,
} from "./backtest";
import { cashChargeEstimate, CASH_COSTS_VERSION } from "./cashCosts";
import {
  createSignalEvaluator,
  STRATEGY_RULESET_VERSION,
  type Signal,
} from "../../shared/lensStrategy";
import type { Candle } from "../../shared/lensMarket";

export const ROBUSTNESS_POLICY_VERSION = "nse-history-robustness/1";
const CAPITAL_PAISE = 10_000_000;
const ALLOCATION_PAISE = 1_000_000;
const HOLD_BARS = 6;
const IST = 330 * 60_000;
const OPEN_MINUTE = 9 * 60 + 15;
const CLOSE_MINUTE = 15 * 60 + 30;
const ENTRY_CUTOFF = 14 * 60 + 45;
const EXIT_CUTOFF = 15 * 60;
const MIN_INDEPENDENT_SESSIONS = 20;
const MIN_COMPLETED_TRADES = 30;
const MAX_SUPPLIED_SESSIONS = 260;

/** V2 is deliberately opt-in. The legacy dataset/parser and simple lab remain unchanged. */
export const robustnessInputSchema = z
  .object({
    csv: backtestInputSchema.shape.csv,
    dataset: historicalDatasetSchema
      .extend({
        interval: z.enum(["1m", "5m"]),
        adjustment: z.literal("unadjusted"),
        timestampBasis: z.literal("open"),
      })
      .strict(),
    strategy: backtestInputSchema.shape.strategy,
  })
  .strict();
export type RobustnessInput = z.input<typeof robustnessInputSchema>;

type Charge = NonNullable<ReturnType<typeof cashChargeEstimate>>;
type Scenario = {
  id: "dated-base" | "execution-stress";
  label: string;
  fullSpreadBps: number;
  slippageBps: number;
  latencyBars: number;
};
const SCENARIOS: Scenario[] = [
  {
    id: "dated-base",
    label: "Dated charges + execution assumptions",
    fullSpreadBps: 2,
    slippageBps: 1,
    latencyBars: 0,
  },
  {
    id: "execution-stress",
    label: "Wider spread / slippage / one extra bar delay",
    fullSpreadBps: 10,
    slippageBps: 5,
    latencyBars: 1,
  },
];
const hash = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");
const round = (n: number) => Math.round(n * 10_000) / 10_000;
function safePaise(value: number): number {
  if (!Number.isSafeInteger(value))
    throw new Error(
      "Modeled money exceeds safe integer-paise scope; result withheld."
    );
  return value;
}
const sumPaise = (values: number[]) =>
  values.reduce((total, value) => safePaise(total + value), 0);
function clock(ts: number) {
  const d = new Date(ts + IST);
  return {
    date: d.toISOString().slice(0, 10),
    minute: d.getUTCHours() * 60 + d.getUTCMinutes(),
    day: d.getUTCDay(),
    subminute: d.getUTCSeconds() * 1000 + d.getUTCMilliseconds(),
  };
}
function charge(notional: number, side: "buy" | "sell", ts: number): Charge {
  if (!Number.isSafeInteger(notional) || notional <= 0)
    throw new Error("Notional is outside the supported integer-paise scope.");
  const result = cashChargeEstimate(notional, side, "intraday", ts, false);
  if (!result)
    throw new Error(
      `Dated cash charges are unsupported at ${new Date(ts).toISOString()}; no fallback fee is permitted.`
    );
  if (!Number.isSafeInteger(result.totalPaise) || result.totalPaise < 0)
    throw new Error("Dated charge helper returned an invalid total.");
  return result;
}

type Session = {
  date: string;
  bars: Candle[];
  gaps: number;
  expectedBars: number;
  coveragePct: number;
  useful: boolean;
};
export type RobustnessTrade = {
  entrySignalKnownAt: number;
  entryAt: number;
  exitSignalKnownAt: number;
  exitAt: number;
  quantity: number;
  entryPricePaise: number;
  exitPricePaise: number;
  entryCharges: Charge;
  exitCharges: Charge;
  netPnlPaise: number;
  exitReason: "fixed-rule" | "six-bar-risk-cap" | "scheduled-cutoff";
};
export type RobustnessSession = {
  date: string;
  bars: number;
  useful: boolean;
  coveragePct: number;
  gaps: number;
  eligibleOpportunities: number;
  skippedOrders: number;
  completedTrades: number;
  closedPnlPaise: number;
  paidChargesPaise: number;
  turnoverPaise: number;
  returnPct: number | null;
  maxDrawdownPct: number | null;
  unresolved: null | {
    entryAt: number;
    quantity: number;
    lastKnownAt: number;
    lastClosePaise: number;
    grossMarkedValuePaise: number;
    reason: string;
  };
  trades: RobustnessTrade[];
};

function simulate(
  session: Session,
  strategy: RobustnessInput["strategy"],
  intervalMs: number,
  scenario: Scenario
): RobustnessSession {
  let evaluator = createSignalEvaluator(strategy);
  const signals: Signal[] = [];
  const entryCandidates: boolean[] = [];
  let cash = CAPITAL_PAISE,
    peak = CAPITAL_PAISE,
    maxDrawdown = 0;
  let eligibleOpportunities = 0,
    skippedOrders = 0,
    paidChargesPaise = 0,
    turnoverPaise = 0;
  let position: {
    quantity: number;
    price: number;
    fee: Charge;
    at: number;
    signalAt: number;
    index: number;
  } | null = null;
  let exitOrder: {
    due: number;
    knownAt: number;
    reason: RobustnessTrade["exitReason"];
  } | null = null;
  const trades: RobustnessTrade[] = [];
  let unresolved: RobustnessSession["unresolved"] = null;
  // Spread is a FULL quoted-spread scenario, so only half is charged on each side.
  // Slippage is incremental adverse impact; neither component is also deducted as a fee.
  const adverseBps = scenario.fullSpreadBps / 2 + scenario.slippageBps;
  function fillPrice(price: number, buy: boolean) {
    const paise = Math.round(price * 100);
    const result = buy
      ? Math.ceil((paise * (10_000 + adverseBps)) / 10_000)
      : Math.floor((paise * (10_000 - adverseBps)) / 10_000);
    if (!Number.isSafeInteger(result) || result <= 0)
      throw new Error("Execution price is outside integer-paise scope.");
    return result;
  }
  function markUnresolved(bar: Candle, reason: string) {
    if (!position) return;
    unresolved = {
      entryAt: position.at,
      quantity: position.quantity,
      lastKnownAt: bar.ts + intervalMs,
      lastClosePaise: Math.round(bar.close * 100),
      grossMarkedValuePaise: safePaise(
        Math.round(bar.close * 100) * position.quantity
      ),
      reason,
    };
  }
  for (let i = 0; i < session.bars.length; i++) {
    const bar = session.bars[i],
      prior = session.bars[i - 1];
    const continuous = !prior || bar.ts === prior.ts + intervalMs;
    if (!continuous) {
      // Never carry an order or an assumed exit across a missing observation.
      if (position) {
        markUnresolved(
          prior,
          "Missing contiguous bar while exposed; subsequent prices cannot establish the missing exit."
        );
        break;
      }
      evaluator = createSignalEvaluator(strategy);
      exitOrder = null;
    }
    const signalIndex = i - 1 - scenario.latencyBars;
    const pending = signalIndex >= 0 ? signals[signalIndex] : undefined;
    const source = session.bars[signalIndex];
    const pathContiguous =
      !!source &&
      bar.ts - source.ts === (1 + scenario.latencyBars) * intervalMs;
    const enter =
      pathContiguous &&
      pending?.status === "enter" &&
      entryCandidates[signalIndex];
    if (
      !pathContiguous &&
      pending?.status === "enter" &&
      entryCandidates[signalIndex]
    )
      skippedOrders++;
    if (enter && !position) {
      // Only the PRIOR completed candle's volume is known when the open order is
      // decided. The execution candle's eventual volume must not select the order.
      if (
        clock(bar.ts).minute >= ENTRY_CUTOFF ||
        prior.volume === 0 ||
        source.volume === 0
      )
        skippedOrders++;
      else {
        const price = fillPrice(bar.open, true);
        // Binary search includes the real dated buy charges; whole shares and no leverage.
        let lo = 0,
          hi = Math.floor(Math.min(ALLOCATION_PAISE, cash) / price);
        while (lo < hi) {
          const q = Math.ceil((lo + hi) / 2);
          const fee = charge(q * price, "buy", bar.ts);
          if (q * price + fee.totalPaise <= Math.min(ALLOCATION_PAISE, cash))
            lo = q;
          else hi = q - 1;
        }
        if (!lo) skippedOrders++;
        else {
          const fee = charge(lo * price, "buy", bar.ts);
          cash = safePaise(cash - lo * price - fee.totalPaise);
          paidChargesPaise = safePaise(paidChargesPaise + fee.totalPaise);
          turnoverPaise = safePaise(turnoverPaise + lo * price);
          position = {
            quantity: lo,
            price,
            fee,
            at: bar.ts,
            signalAt: source.ts + intervalMs,
            index: i,
          };
        }
      }
    }
    if (position && bar.volume === 0) {
      // At this candle's close, zero volume invalidates the opening-price/liquidity
      // proxy. Quarantine the entire session instead of retroactively cancelling
      // a decision, inventing a completed fill, or reporting a cash-only return.
      markUnresolved(
        bar,
        "Zero-volume execution/holding candle discovered at its completed close; open-price execution proxy is unresolved, not a confirmed fill."
      );
      break;
    }
    const scheduledExit = exitOrder as {
      due: number;
      knownAt: number;
      reason: RobustnessTrade["exitReason"];
    } | null;
    if (position && scheduledExit?.due === i) {
      if (prior.volume === 0) {
        skippedOrders++;
        exitOrder = null;
      } else {
        const price = fillPrice(bar.open, false);
        const fee = charge(position.quantity * price, "sell", bar.ts);
        const pnl =
          position.quantity * (price - position.price) -
          position.fee.totalPaise -
          fee.totalPaise;
        cash = safePaise(cash + position.quantity * price - fee.totalPaise);
        paidChargesPaise = safePaise(paidChargesPaise + fee.totalPaise);
        turnoverPaise = safePaise(turnoverPaise + position.quantity * price);
        trades.push({
          entrySignalKnownAt: position.signalAt,
          entryAt: position.at,
          exitSignalKnownAt: scheduledExit.knownAt,
          exitAt: bar.ts,
          quantity: position.quantity,
          entryPricePaise: position.price,
          exitPricePaise: price,
          entryCharges: position.fee,
          exitCharges: fee,
          netPnlPaise: safePaise(pnl),
          exitReason: scheduledExit.reason,
        });
        position = null;
        exitOrder = null;
      }
    }
    // OHLCV is supplied to the evaluator only at this bar's completed close.
    const signal = evaluator({ ...bar, ts: bar.ts + intervalMs });
    signals.push(signal);
    const eligibleEntry = signal.status === "enter" && !position;
    entryCandidates.push(eligibleEntry);
    if (eligibleEntry) eligibleOpportunities++;
    if (position && !exitOrder) {
      const reason: RobustnessTrade["exitReason"] | null =
        signal.status === "exit"
          ? "fixed-rule"
          : i - position.index + 1 >= HOLD_BARS
            ? "six-bar-risk-cap"
            : clock(bar.ts + intervalMs).minute >= EXIT_CUTOFF
              ? "scheduled-cutoff"
              : null;
      if (reason)
        exitOrder = {
          due: i + 1 + scenario.latencyBars,
          knownAt: bar.ts + intervalMs,
          reason,
        };
    }
    // Completed-close gross mark less already paid charges, NOT a fictional sale.
    // An unresolved session withholds both return and drawdown from aggregate performance.
    const equity = safePaise(
      cash + (position ? position.quantity * Math.round(bar.close * 100) : 0)
    );
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, (peak - equity) / peak);
    if (i === session.bars.length - 1 && position)
      markUnresolved(
        bar,
        "Session/data ended before a supported next-open exit; no final-close liquidation."
      );
  }
  return {
    date: session.date,
    bars: session.bars.length,
    useful: session.useful,
    coveragePct: session.coveragePct,
    gaps: session.gaps,
    eligibleOpportunities,
    skippedOrders,
    completedTrades: trades.length,
    closedPnlPaise: sumPaise(trades.map(t => t.netPnlPaise)),
    paidChargesPaise,
    turnoverPaise,
    returnPct: unresolved
      ? null
      : round(((cash - CAPITAL_PAISE) / CAPITAL_PAISE) * 100),
    maxDrawdownPct: unresolved ? null : round(maxDrawdown * 100),
    unresolved,
    trades,
  };
}

function summarize(sessions: RobustnessSession[]) {
  const resolved = sessions.filter(s => !s.unresolved);
  const useful = resolved.filter(s => s.useful);
  const completedTrades = sessions.reduce((n, s) => n + s.completedTrades, 0);
  const closedPnlPaise = sumPaise(sessions.map(s => s.closedPnlPaise));
  const eligibleOpportunities = sessions.reduce(
    (n, s) => n + s.eligibleOpportunities,
    0
  );
  const fullyResolved = resolved.length === sessions.length;
  return {
    sessions: sessions.length,
    usefulIndependentSessions: useful.length,
    unresolvedSessions: sessions.length - resolved.length,
    completedTrades,
    eligibleOpportunities,
    closedPnlPaise,
    totalPaidChargesPaise: sumPaise(sessions.map(s => s.paidChargesPaise)),
    turnoverPaise: sumPaise(sessions.map(s => s.turnoverPaise)),
    skippedOrders: sessions.reduce((n, s) => n + s.skippedOrders, 0),
    meanSessionReturnPct: fullyResolved
      ? round(resolved.reduce((n, s) => n + s.returnPct!, 0) / sessions.length)
      : null,
    worstSessionDrawdownPct: fullyResolved
      ? Math.max(...resolved.map(s => s.maxDrawdownPct!))
      : null,
    netPaisePerEligibleOpportunity:
      fullyResolved && eligibleOpportunities
        ? round(closedPnlPaise / eligibleOpportunities)
        : null,
    netPaisePerCompletedTrade: completedTrades
      ? round(closedPnlPaise / completedTrades)
      : null,
    sessionReturnRangePct: useful.length
      ? [
          Math.min(...useful.map(s => s.returnPct!)),
          Math.max(...useful.map(s => s.returnPct!)),
        ]
      : null,
    noTradeBaselineReturnPct: 0,
    sampleStatus:
      useful.length >= MIN_INDEPENDENT_SESSIONS &&
      completedTrades >= MIN_COMPLETED_TRADES &&
      fullyResolved
        ? ("descriptive-only" as const)
        : ("insufficient" as const),
  };
}

export function runRobustness(rawInput: RobustnessInput) {
  const input = robustnessInputSchema.parse(rawInput);
  const bars = parseHistoricalCsv(input.csv);
  const intervalMinutes = Number.parseInt(input.dataset.interval);
  const intervalMs = intervalMinutes * 60_000;
  const expectedBars = (CLOSE_MINUTE - OPEN_MINUTE) / intervalMinutes;
  const sessions: Session[] = [];
  // Keep complete helper objects, including their exact evidence/era boundaries. No locally
  // reconstructed fee schedule, fallback percentages, or unsupported-day substitutions.
  const datedCostCoverage: {
    session: string;
    timestamp: number;
    buy: Charge;
    sell: Charge;
  }[] = [];
  for (const bar of bars) {
    if (
      ![bar.open, bar.high, bar.low, bar.close].every(
        price =>
          price >= 0.01 &&
          price <= 10_000_000 &&
          Math.abs(price * 100 - Math.round(price * 100)) < 0.000001
      )
    )
      throw new Error(
        "V2 requires whole-paise prices from ₹0.01 to ₹10,000,000; fractional-paise or extreme-price data is outside scope."
      );
    const time = clock(bar.ts);
    if (
      time.day === 0 ||
      time.day === 6 ||
      time.subminute ||
      time.minute < OPEN_MINUTE ||
      time.minute + intervalMinutes > CLOSE_MINUTE ||
      (time.minute - OPEN_MINUTE) % intervalMinutes !== 0
    ) {
      throw new Error(
        "V2 accepts only weekday regular-session, open-stamped 1m/5m bars aligned from 09:15 to 15:30 IST. Special sessions are unsupported."
      );
    }
    if (bar.ts + intervalMs > Date.now())
      throw new Error("Only historical completed candles may be evaluated.");
    let session = sessions[sessions.length - 1];
    if (!session || session.date !== time.date) {
      if (sessions.length >= MAX_SUPPLIED_SESSIONS)
        throw new Error(
          "V2 accepts at most 260 supplied sessions per bounded research run."
        );
      session = {
        date: time.date,
        bars: [],
        gaps: 0,
        expectedBars,
        coveragePct: 0,
        useful: false,
      };
      sessions.push(session);
      datedCostCoverage.push({
        session: time.date,
        timestamp: bar.ts,
        buy: charge(ALLOCATION_PAISE, "buy", bar.ts),
        sell: charge(ALLOCATION_PAISE, "sell", bar.ts),
      });
    }
    const prior = session.bars[session.bars.length - 1];
    if (prior && bar.ts !== prior.ts + intervalMs) session.gaps++;
    session.bars.push(bar);
  }
  if (sessions.length < 12)
    throw new Error(
      "Provide at least 12 supplied weekday sessions for development, two forward blocks, a final block and three one-session embargoes."
    );
  for (const s of sessions) {
    s.coveragePct = round((s.bars.length / expectedBars) * 100);
    s.useful =
      s.coveragePct >= 80 &&
      s.gaps === 0 &&
      s.bars.length >= 22 + HOLD_BARS + 2;
  }
  const usable = sessions.length - 3;
  const lengths = [
    Math.floor(usable * 0.4),
    Math.floor(usable * 0.2),
    Math.floor(usable * 0.2),
  ];
  lengths.push(usable - lengths.reduce((a, b) => a + b, 0));
  let cursor = 0;
  const embargoSessions: string[] = [];
  const labels = [
    "Development context",
    "Independent forward block 1",
    "Independent forward block 2",
    "Final reserved block",
  ];
  const blocks = lengths.map((length, index) => {
    const slice = sessions.slice(cursor, cursor + length);
    cursor += length;
    if (index < 3) embargoSessions.push(sessions[cursor++].date);
    return {
      id:
        index === 0
          ? "development"
          : index === 3
            ? "final"
            : `forward-${index}`,
      label: labels[index],
      sessions: slice,
    };
  });
  const config = {
    policyVersion: ROBUSTNESS_POLICY_VERSION,
    rulesetVersion: STRATEGY_RULESET_VERSION,
    costVersion: CASH_COSTS_VERSION,
    strategy: input.strategy,
    product: "intraday",
    capitalPaisePerSession: CAPITAL_PAISE,
    allocationPaisePerTrade: ALLOCATION_PAISE,
    maximumHoldBars: HOLD_BARS,
    entryCutoffIst: "14:45",
    scheduledExitSignalIst: "15:00",
    embargoSuppliedSessions: 1,
    maximumSuppliedSessions: MAX_SUPPLIED_SESSIONS,
    minimumUsefulIndependentSessionsPerEvaluation: MIN_INDEPENDENT_SESSIONS,
    minimumCompletedTradesPerEvaluation: MIN_COMPLETED_TRADES,
    scenarios: SCENARIOS,
  };
  const datasetSha256 = hash(input.csv);
  const caseSha256 = hash(
    JSON.stringify({ datasetSha256, dataset: input.dataset, config })
  );
  const scenarios = SCENARIOS.map(scenario => {
    // The final block is evaluated last using exactly the same predeclared rules; no fitting,
    // ranking, optimization or feedback from earlier results changes any configuration.
    const folds = blocks.map(block => {
      const results = block.sessions.map(s =>
        simulate(s, input.strategy, intervalMs, scenario)
      );
      return {
        id: block.id,
        label: block.label,
        startSession: results[0].date,
        endSession: results[results.length - 1].date,
        metrics: summarize(results),
        sessions: results,
      };
    });
    const independent = folds.slice(1).flatMap(f => f.sessions);
    return { ...scenario, folds, independentMetrics: summarize(independent) };
  });
  return {
    researchCase: {
      caseSha256,
      datasetSha256,
      dataset: input.dataset,
      config,
      fingerprintBasis:
        "Exact UTF-8 CSV SHA-256; case binds dataset declaration, frozen rules, dated charge version, sizing, split and stress policies.",
    },
    coverage: {
      rawRows: bars.length,
      suppliedSessions: sessions.length,
      expectedRowsAcrossSuppliedSessions: sessions.length * expectedBars,
      rawCoveragePct: round(
        (bars.length / (sessions.length * expectedBars)) * 100
      ),
      sessionsWithGaps: sessions.filter(s => s.gaps).length,
      usefulSuppliedSessions: sessions.filter(s => s.useful).length,
      embargoSessions,
      datedCostCoverage,
      startKnownAt: bars[0].ts + intervalMs,
      endKnownAt: bars[bars.length - 1].ts + intervalMs,
    },
    scenarios,
    assessment: {
      status: scenarios.every(
        s => s.independentMetrics.sampleStatus === "descriptive-only"
      )
        ? "descriptive-only"
        : "inconclusive",
      explanation:
        "No pass/fail edge claim or probability. At least 20 useful resolved independent sessions and 30 completed trades are required even for an aggregate descriptive sample; inspect every forward/final block separately. These thresholds are research policy, not statistical proof.",
      finalBlockPolicy:
        "Reserved by chronological session before evaluation; untouched by fitting or selection within this run only. Repeated runs or manual strategy selection contaminate external holdout independence.",
    },
    modeledRisks: [
      "Whole-paise prices from ₹0.01 to ₹10,000,000 only; ticks and price bands are not independently verified. Eligible opportunities count completed-close entry signals while flat, including cutoff, gap, liquidity or end-of-data abstentions. Owner-attested authorized real OHLCV only. Symbol identity, rights, provenance and unadjusted prices are not independently verified. No quotes are fetched or generated.",
      "Weekday regular-session grid validation is not an official exchange holiday or special-session calendar. Missing whole sessions cannot be detected; raw coverage denominator includes supplied sessions only, not exchange trading days.",
      "Each supplied session starts flat with reset indicators and ₹100,000 research capital; allocation is at most ₹10,000 including entry charges, whole shares, long-only, no leverage. Gaps reset indicators when flat; gaps while exposed make the session unresolved. No cross-session holdings or overlapping session outcome labels.",
      "Completed-bar signals become known at bar open timestamp plus interval. Base fills use the contiguous next bar open; stress waits one additional contiguous bar. No same-bar close fills, stale-order carry, cross-fold orders or final-close liquidation. Fixed six-bar maximum-hold and scheduled 15:00 exit decisions are explicit research risk overlays, not changes to the underlying signal rules or guaranteed exits.",
      "Only prior completed-bar volume is used to allow an open-time candidate. Positive prior volume is not proof of liquidity at the next open. If a zero-volume candle is discovered at its completed close while hypothetically exposed, the entire session is quarantined as unresolved, not retroactively turned into a no-trade return or a completed fill; booked entry charges remain scenario estimates, not confirmed charges. No book, queue, price-band, participation, partial-fill or impact validation is available from CSV.",
      "Dated helper intraday charges are estimates, not contract notes. Unsupported eras fail closed even on no-trade days. Exact helper objects accompany coverage and fills. Spread is half the full spread per side; incremental slippage changes fill price once; charges apply to that notional. Stress widens execution assumptions and latency, not statutory rates.",
      "An open or gap-affected position is marked gross at its last observed completed close, explicitly unresolved, with no invented exit charge or realized gain. Any unresolved session withholds aggregate return and drawdown; completed-trade P&L alone is not portfolio performance.",
      "Mean return is the arithmetic mean of independent reset-session returns, not compounded or annualized. Drawdown is the worst resolved session's completed-close gross-mark drawdown after already-paid charges, not intrabar or liquidation drawdown. No-trade cash earns zero; no misleading buy-and-hold intraday benchmark is fabricated.",
      "Useful sessions require at least 80% of regular-session bars, no internal gaps, and at least 30 bars. Independent means disjoint session labels, not statistical independence. No calibration, model deployment, confidence interval or predictive probability is claimed; session ranges are descriptive only.",
      "No dividends, corporate-action adjustments, survivorship correction, cross-symbol portfolio correlation or live order capability. Results do not establish future profitability or broker execution readiness.",
    ],
  };
}
export type RobustnessResult = ReturnType<typeof runRobustness>;
