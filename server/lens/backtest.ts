import { createHash } from "node:crypto";
import { z } from "zod";
import { INSTRUMENTS, type Candle } from "../../shared/lensMarket";
import { HISTORY_LIMITS } from "../../shared/lensLimits";
import {
  createSignalEvaluator,
  STRATEGIES,
  STRATEGY_RULESET_VERSION,
  type Signal,
  type StrategyId,
} from "../../shared/lensStrategy";

export const MAX_CSV_BYTES = HISTORY_LIMITS.csvBytes;
export const MAX_CSV_ROWS = HISTORY_LIMITS.maxRows;
const INITIAL_CAPITAL = 100_000;
const HEADER = "timestamp,open,high,low,close,volume";

// Version changes whenever parsing/execution or locked rule semantics change.
const CASE_VERSION = "nse-lens-history-v1";
const CONFIG_VERSION = "fixed-rules-costs-v1";
const label = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .regex(
    /^[^\u0000-\u001f\u007f]+$/,
    "Use a human-readable label without control characters."
  );
export const historicalDatasetSchema = z
  .object({
    symbol: z
      .string()
      .refine(
        value =>
          INSTRUMENTS.some(i => i.kind === "equity" && i.symbol === value),
        "Select an allowlisted NSE cash equity; indices are not supported."
      ),
    interval: z.enum(["1m", "5m", "15m", "30m", "60m", "1d"]),
    adjustment: z.enum([
      "unadjusted",
      "split-adjusted",
      "split-and-dividend-adjusted",
    ]),
    provider: label,
    datasetVersion: label,
    ownerAttested: z.literal(true, {
      error:
        "Owner attestation is required for authorized real historical data.",
    }),
  })
  .strict();
const cost = z.number().finite().min(0).max(HISTORY_LIMITS.maxCostBps);
export const backtestInputSchema = z
  .object({
    csv: z
      .string()
      .min(1)
      .max(MAX_CSV_BYTES)
      .refine(
        text => Buffer.byteLength(text, "utf8") <= MAX_CSV_BYTES,
        "CSV must be no larger than 2 MB."
      ),
    dataset: historicalDatasetSchema,
    strategy: z.enum(["trend", "breakout", "reversion"], {
      error:
        "Choose trend, breakout or reversion. LLP is undefined and disabled.",
    }),
    feeBps: cost,
    slippageBps: cost,
    holdoutPct: z
      .number()
      .finite()
      .min(HISTORY_LIMITS.minHoldoutPct)
      .max(HISTORY_LIMITS.maxHoldoutPct, "Holdout must be 10–50 percent.")
      .optional(),
  })
  .strict();
export type BacktestInput = z.input<typeof backtestInputSchema>;
const sha256 = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");

function timestamp(value: string, row: number): number {
  // Milliseconds are explicitly 13 decimal digits; seconds are never guessed.
  if (/^\d{13}$/.test(value)) {
    const ts = Number(value);
    if (
      Number.isSafeInteger(ts) &&
      ts >= Date.UTC(1990, 0, 1) &&
      ts < Date.UTC(2101, 0, 1)
    )
      return ts;
  }
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(
      value
    );
  if (match) {
    const [, y, mo, d, h, mi, s, , zone] = match;
    const year = Number(y),
      month = Number(mo),
      day = Number(d);
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const zoneValid =
      zone === "Z" ||
      (Number(zone.slice(1, 3)) <= 14 &&
        Number(zone.slice(4)) <= 59 &&
        (Number(zone.slice(1, 3)) < 14 || Number(zone.slice(4)) === 0));
    const parsed = Date.parse(value);
    if (
      year >= 1990 &&
      year <= 2100 &&
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= days &&
      Number(h) < 24 &&
      Number(mi) < 60 &&
      Number(s) < 60 &&
      zoneValid &&
      Number.isFinite(parsed)
    )
      return parsed;
  }
  throw new Error(
    `Row ${row}: timestamp must be 13-digit epoch milliseconds (1990–2100) or valid ISO date-time with explicit Z / ±HH:MM zone.`
  );
}

/** Deliberately strict numeric CSV dialect: exact header, no quoting, no blank cells/rows. */
export function parseHistoricalCsv(csv: string): Candle[] {
  if (typeof csv !== "string" || Buffer.byteLength(csv, "utf8") > MAX_CSV_BYTES)
    throw new Error("CSV must be text no larger than 2 MB.");
  const normalized = csv.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = normalized.endsWith("\n")
    ? normalized.slice(0, -1).split("\n")
    : normalized.split("\n");
  if (lines[0] !== HEADER) throw new Error(`Exact header required: ${HEADER}`);
  if (
    lines.length - 1 < HISTORY_LIMITS.minRows ||
    lines.length - 1 > MAX_CSV_ROWS
  )
    throw new Error(
      "Provide 60–20,000 completed candles for a chronological evaluation."
    );
  let previous = -Infinity;
  return lines.slice(1).map((line, index) => {
    const row = index + 2;
    const cells = line.split(",");
    if (cells.length !== 6 || cells.some(c => c !== c.trim() || !c))
      throw new Error(
        `Row ${row}: exactly six non-empty, unquoted cells are required; no surrounding spaces.`
      );
    const ts = timestamp(cells[0], row);
    if (ts <= previous)
      throw new Error(
        `Row ${row}: timestamps must be strictly ascending; duplicates and reordering are rejected.`
      );
    previous = ts;
    const numbers = cells.slice(1).map(value => {
      if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value))
        throw new Error(
          `Row ${row}: numeric cells must be unsigned decimal numbers, not formulas, exponents or missing values.`
        );
      const n = Number(value);
      if (!Number.isFinite(n) || n > 1e12)
        throw new Error(`Row ${row}: number is out of range.`);
      return n;
    });
    const [open, high, low, close, volume] = numbers;
    if (
      [open, high, low, close].some(n => n <= 0) ||
      low > Math.min(open, close) ||
      high < Math.max(open, close) ||
      low > high
    )
      throw new Error(
        `Row ${row}: positive prices and low ≤ open/close ≤ high are required.`
      );
    if (!Number.isSafeInteger(volume))
      throw new Error(`Row ${row}: volume must be a nonnegative integer.`);
    return { ts, open, high, low, close, volume };
  });
}

export type BacktestTrade = {
  entrySignalAt: number;
  entryAt: number;
  exitSignalAt: number | null;
  exitAt: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  fees: number;
  pnl: number;
  returnPct: number;
  exitReason: "signal-next-open" | "end-of-period-liquidation";
};
export type BacktestPeriod = {
  label: string;
  start: number;
  end: number;
  bars: number;
  initialCapital: number;
  finalEquity: number;
  returnPct: number;
  maxDrawdownPct: number;
  tradeCount: number;
  winRatePct: number | null;
  baselineReturnPct: number;
  totalFees: number;
  skippedFills: number;
  trades: BacktestTrade[];
  equity: { ts: number; value: number }[];
};
export type BacktestResult = {
  researchCase: {
    caseVersion: string;
    configVersion: string;
    caseSha256: string;
    datasetSha256: string;
    fingerprintBasis: string;
    dataset: z.infer<typeof historicalDatasetSchema>;
    config: {
      strategy: StrategyId;
      feeBps: number;
      slippageBps: number;
      holdoutPct: number;
      initialCapital: number;
      rules: string;
      rulesetVersion: string;
    };
    provenance: string;
  };
  strategy: StrategyId;
  rules: string;
  rowCount: number;
  split: {
    developmentBars: number;
    holdoutBars: number;
    holdoutPct: number;
    holdoutStartsAt: number;
    warmupBars: number;
  };
  assumptions: {
    feeBps: number;
    slippageBps: number;
    initialCapital: number;
    execution: string;
    sizing: string;
    ending: string;
  };
  development: BacktestPeriod;
  holdout: BacktestPeriod;
  warnings: string[];
};
const round = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

function simulate(
  bars: Candle[],
  signals: Signal[],
  start: number,
  end: number,
  fee: number,
  slip: number,
  label: string,
  baseline = false
): BacktestPeriod {
  let cash = INITIAL_CAPITAL,
    quantity = 0,
    entryPrice = 0,
    entryFee = 0,
    entryAt = 0,
    entrySignalAt = 0;
  let peak = INITIAL_CAPITAL,
    drawdown = 0,
    totalFees = 0,
    skippedFills = 0;
  const trades: BacktestTrade[] = [],
    equity: BacktestPeriod["equity"] = [];
  function buy(price: number, ts: number, signalAt: number) {
    const fill = price * (1 + slip);
    const units = Math.floor(cash / (fill * (1 + fee)));
    if (units < 1) {
      skippedFills++;
      return;
    }
    quantity = units;
    entryPrice = fill;
    entryAt = ts;
    entrySignalAt = signalAt;
    entryFee = quantity * fill * fee;
    cash -= quantity * fill + entryFee;
    totalFees += entryFee;
  }
  function sell(price: number, ts: number, signalAt: number | null) {
    const fill = price * (1 - slip),
      exitFee = quantity * fill * fee;
    const pnl = quantity * (fill - entryPrice) - entryFee - exitFee;
    cash += quantity * fill - exitFee;
    totalFees += exitFee;
    trades.push({
      entrySignalAt,
      entryAt,
      exitSignalAt: signalAt,
      exitAt: ts,
      entryPrice: round(entryPrice),
      exitPrice: round(fill),
      quantity,
      fees: round(entryFee + exitFee),
      pnl: round(pnl),
      returnPct: round((100 * pnl) / (quantity * entryPrice + entryFee)),
      exitReason:
        signalAt === null ? "end-of-period-liquidation" : "signal-next-open",
    });
    quantity = 0;
  }
  for (let i = start; i < end; i++) {
    const bar = bars[i];
    // The first segment bar cannot inherit an order from a different evaluation segment.
    const pending = i > start ? signals[i - 1] : null;
    const enter = baseline ? i === start : pending?.status === "enter";
    const exit = !baseline && pending?.status === "exit";
    if ((enter && !quantity) || (exit && quantity > 0)) {
      if (bar.volume === 0)
        skippedFills++; // Cancel, never invent liquidity or carry a stale order.
      else if (enter && !quantity)
        buy(bar.open, bar.ts, baseline ? bar.ts : pending!.asOf!);
      else if (exit && quantity) sell(bar.open, bar.ts, pending!.asOf!);
    }
    if (i === end - 1 && quantity) sell(bar.close, bar.ts, null);
    // Mark to hypothetical liquidation value including both exit-side assumptions.
    const value = cash + quantity * bar.close * (1 - slip) * (1 - fee);
    peak = Math.max(peak, value);
    drawdown = Math.max(drawdown, (peak - value) / peak);
    equity.push({ ts: bar.ts, value: round(value) });
  }
  return {
    label,
    start: bars[start].ts,
    end: bars[end - 1].ts,
    bars: end - start,
    initialCapital: INITIAL_CAPITAL,
    finalEquity: round(cash),
    returnPct: round((cash / INITIAL_CAPITAL - 1) * 100),
    maxDrawdownPct: round(drawdown * 100),
    tradeCount: trades.length,
    winRatePct: trades.length
      ? round((100 * trades.filter(t => t.pnl > 0).length) / trades.length)
      : null,
    baselineReturnPct: 0,
    totalFees: round(totalFees),
    skippedFills,
    trades,
    equity,
  };
}

export function runBacktest(rawInput: BacktestInput): BacktestResult {
  // Validate here as well as at the procedure boundary: direct callers cannot bypass attestation.
  const input = backtestInputSchema.parse(rawInput);
  const holdoutPct = input.holdoutPct ?? HISTORY_LIMITS.defaultHoldoutPct;
  const datasetSha256 = sha256(input.csv);
  const config = {
    strategy: input.strategy,
    feeBps: input.feeBps,
    slippageBps: input.slippageBps,
    holdoutPct,
    initialCapital: INITIAL_CAPITAL,
    rules: STRATEGIES.find(s => s.id === input.strategy)!.description,
    rulesetVersion: STRATEGY_RULESET_VERSION,
  };
  const researchCase = {
    caseVersion: CASE_VERSION,
    configVersion: CONFIG_VERSION,
    datasetSha256,
    dataset: input.dataset,
    config,
  };
  const bars = parseHistoricalCsv(input.csv);
  const split = Math.floor(bars.length * (1 - holdoutPct / 100));
  const append = createSignalEvaluator(input.strategy),
    signals = bars.map(append);
  const fee = input.feeBps / 10000,
    slip = input.slippageBps / 10000;
  const development = simulate(
    bars,
    signals,
    0,
    split,
    fee,
    slip,
    "Earlier context period (descriptive only)"
  );
  const holdout = simulate(
    bars,
    signals,
    split,
    bars.length,
    fee,
    slip,
    "Later chronological holdout"
  );
  development.baselineReturnPct = simulate(
    bars,
    signals,
    0,
    split,
    fee,
    slip,
    "Baseline",
    true
  ).returnPct;
  holdout.baselineReturnPct = simulate(
    bars,
    signals,
    split,
    bars.length,
    fee,
    slip,
    "Baseline",
    true
  ).returnPct;
  return {
    researchCase: {
      ...researchCase,
      caseSha256: sha256(JSON.stringify(researchCase)),
      fingerprintBasis:
        "SHA-256 of exact submitted CSV text encoded as UTF-8, before BOM/newline normalization; case hash also binds declared metadata and versioned config.",
      provenance:
        "Owner-attested authorized real history; the app validates structure, not provenance, symbol identity, interval, adjustment accuracy or completeness.",
    },
    strategy: input.strategy,
    rules: STRATEGIES.find(s => s.id === input.strategy)!.description,
    rowCount: bars.length,
    split: {
      developmentBars: split,
      holdoutBars: bars.length - split,
      holdoutPct,
      holdoutStartsAt: bars[split].ts,
      warmupBars: split,
    },
    assumptions: {
      feeBps: input.feeBps,
      slippageBps: input.slippageBps,
      initialCapital: INITIAL_CAPITAL,
      execution:
        "Completed-close signals execute at the next supplied bar open, not a verified next official exchange event. Whole-bar volume is an ex-post proxy: zero-volume orders are cancelled. No cross-boundary orders.",
      sizing:
        "Long-only NSE cash equity; ₹100,000 per segment, all affordable whole shares, no leverage; idle cash earns zero.",
      ending:
        "Any open position is forcibly liquidated at the final close with both exit-side costs; this is a simulation convention, not a signal.",
    },
    development,
    holdout,
    warnings: [
      "Uploaded history only; never a live-price source or fallback. CSV must contain one NSE cash equity, one consistent interval and completed candles only; provenance/session completeness cannot be verified from OHLCV.",
      "Earlier-period outcomes are descriptive context, not in-sample performance evidence, training evidence or a model score. No training, deployment or live score updates occur. Fixed rules; no optimization. Holdout uses earlier data for indicator warm-up only and starts flat. Repeated manual strategy selection after viewing holdout is not an untouched out-of-sample test.",
      "Fee is an assumed all-in charge per side, not a statutory NSE tax calculator. Slippage is adverse per side; no separate spread model. Zero costs are optimistic.",
      "Declared adjustment basis is not independently checked. No separate dividends or corporate-action cash flows, survivorship corrections, price bands, partial fills, participation limits or suspensions are modeled; provider-adjusted prices are not guaranteed tradable prices or a total-return benchmark.",
      "The strategy and buy-and-hold baseline use whole-bar volume ex post to reject zero-volume opening fills; positive whole-bar volume does not establish open-time liquidity. Baseline attempts one first-supplied-open purchase per segment, stays in cash if skipped, and liquidates at the final supplied close with the same costs. This is a retrospective proxy, not an executable benchmark.",
      "Next supplied bar is not necessarily the next official NSE event: missing bars, sessions, holidays, interval alignment and timestamp open/close conventions are not verified. No in-sample performance claim or predictive confidence follows from these results.",
      "Drawdown uses completed-close net liquidation equity, not intrabar lows. Final-close liquidation can be optimistic, including on zero-volume final bars. Gaps are not repaired or interpolated.",
      "No annualized performance or predictive claim. LLP is disabled because its definition is absent.",
    ],
  };
}
