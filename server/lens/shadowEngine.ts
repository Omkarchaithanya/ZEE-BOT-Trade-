import { createHash } from "node:crypto";
import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import type { AgentInputMode } from "../../shared/lensDisclosures";
import {
  SHADOW_FORMAT,
  SHADOW_HEARTBEAT_MS,
  SHADOW_LATE_SCAN_MS,
  SHADOW_RISK_VERSION,
  type ShadowCoverageRow,
  type ShadowFillReceipt,
  type ShadowObservation,
  type ShadowFramePage,
  type ShadowInspection,
  type ShadowReplay,
  type ShadowReport,
  type ShadowRun,
  type ShadowStopReason,
  type ShadowIntentReceipt,
} from "../../shared/lensShadow";
import { STRATEGY_RULESET_VERSION } from "../../shared/lensStrategy";
import { CASH_COSTS_VERSION } from "./cashCosts";
import type { DisclosurePolicyInput } from "./disclosureGate";
import { freshTrade } from "./evidence";
import { validatePaperQuote } from "./paper";
import {
  advanceResearchPath,
  createResearchPath,
  hasRecordedCandle,
  type ResearchPath,
} from "./shadowExecution";

const MODES = [
  "market-only",
  "guarded",
] as const satisfies readonly AgentInputMode[];
const BUCKET_MS = 250;
const AGE_BINS = 60; // Accepted quote clocks are under 15s old.
export const SHADOW_VERSIONS = {
  format: SHADOW_FORMAT,
  ruleset: STRATEGY_RULESET_VERSION,
  riskVersion: SHADOW_RISK_VERSION,
  costVersion: CASH_COSTS_VERSION,
} as const;
export type ShadowInput = {
  at: number;
  observations: ShadowObservation[];
  disclosures: DisclosurePolicyInput & { attemptedAt: number | null };
};
export type ShadowFrame = {
  input: ShadowInput;
  output: Omit<ShadowInspection, "ownerId" | "runId">;
};
export type ShadowProgress = {
  paths: [ResearchPath, ResearchPath];
  report: ShadowReport;
  ageBins: number[];
  receiptBins: number[];
  last: number | null;
  epoch: Record<string, string>;
  paired: Record<string, { realizedPaise: number }>;
  previousDigest: string;
};

// MySQL JSON may reorder object keys. Hash sorted keys and never depend on Date.now().
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object")
    return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter(key => obj[key] !== undefined)
    .sort()
    .map(key => `${JSON.stringify(key)}:${canonical(obj[key])}`)
    .join(",")}}`;
}
const checksum = (value: unknown) =>
  createHash("sha256").update(canonical(value)).digest("hex");
const freshScope = (run: ShadowRun) => [
  run.id,
  run.strategy,
  run.startedAt,
  run.expiresAt,
  run.format,
  run.ruleset,
  run.riskVersion,
  run.costVersion,
];

export function initializeShadow(run: ShadowRun): ShadowProgress {
  const coverage: ShadowCoverageRow[] = AGENT_UNIVERSE.map(({ symbol }) => ({
    symbol,
    scans: 0,
    qualifiedBooks: 0,
    qualifiedBars: 0,
    staleScans: 0,
    unavailableScans: 0,
    discontinuities: 0,
    lastQualifiedBook: null,
  }));
  return {
    paths: [
      createResearchPath(run, MODES[0]),
      createResearchPath(run, MODES[1]),
    ],
    report: {
      scans: 0,
      lateScans: 0,
      maxScanGapMs: null,
      quoteAgeSamples: 0,
      quoteAgeP95Ms: null,
      receiptToScanP95Ms: null,
      ageBucketMs: BUCKET_MS,
      sameEntrySignals: 0,
      pairedGuardBlocks: 0,
      pairedRecentFilingBlocks: 0,
      pairedSourceBlocks: 0,
      pairedModeledWinsMissed: 0,
      pairedModeledLossesAvoided: 0,
      pairedModeledEven: 0,
      pairedNetCounterfactual: null,
      coverage,
      paper: MODES.map(mode => ({
        mode,
        plannedEntries: 0,
        modeledBuys: 0,
        modeledSells: 0,
        modeledPartial: 0,
        workingIntents: 0,
        missed: 0,
        blocked: 0,
        realizedPnl: null,
        markedPnl: null,
        modeledFees: null,
        turnover: null,
        maxObservedDrawdownPct: null,
        unpricedScans: 0,
        openPositions: [],
      })),
    },
    ageBins: Array<number>(AGE_BINS).fill(0),
    receiptBins: Array<number>(AGE_BINS).fill(0),
    last: null,
    epoch: {},
    paired: {},
    previousDigest: checksum(freshScope(run)),
  };
}

function quantile(histogram: readonly number[], observations: number) {
  if (!observations) return null;
  const cutoff = Math.ceil(observations * 0.95);
  let count = 0;
  for (let i = 0; i < histogram.length; i++) {
    count += histogram[i];
    if (count >= cutoff) return (i + 1) * BUCKET_MS;
  }
  return null;
}

/** Time is injected. This is replay of normalized scan inputs, not reconstruction of market ticks. */
export function stepShadow(
  original: ShadowProgress,
  input: ShadowInput
): { progress: ShadowProgress; frame: ShadowFrame } {
  const progress = structuredClone(original);
  const { at, observations, disclosures } = input;
  const started = progress.paths[0].agent.run!.startedAt;
  const prior = progress.last;
  if (
    !Number.isSafeInteger(at) ||
    at < started ||
    at >= progress.paths[0].agent.run!.expiresAt ||
    (prior === null
      ? at - started >= SHADOW_HEARTBEAT_MS
      : at <= prior || at - prior >= SHADOW_HEARTBEAT_MS) ||
    observations.length !== AGENT_UNIVERSE.length ||
    observations.some(
      (row, i) =>
        row.symbol !== AGENT_UNIVERSE[i].symbol ||
        row.instrumentKey !== AGENT_UNIVERSE[i].key
    )
  )
    throw new Error("Shadow frame time or scope is invalid");
  const report = progress.report;
  const interval = prior === null ? null : at - prior;
  const timing =
    interval !== null && interval > SHADOW_LATE_SCAN_MS ? "late" : "normal";
  if (interval !== null)
    report.maxScanGapMs = Math.max(report.maxScanGapMs ?? 0, interval);
  if (timing === "late") report.lateScans++;
  progress.last = at;
  report.scans++;
  let qualifiedBooks = 0;
  let qualifiedBars = 0;
  for (let i = 0; i < observations.length; i++) {
    const row = observations[i];
    const stats = report.coverage[i];
    stats.scans++;
    if (row.marketState === "stale") stats.staleScans++;
    // A new opaque epoch proves an observed break, not the size of the gap or upstream completeness.
    if (row.streamEpoch) {
      if (
        progress.epoch[row.symbol] &&
        row.streamEpoch !== progress.epoch[row.symbol]
      )
        stats.discontinuities++;
      progress.epoch[row.symbol] = row.streamEpoch;
    }
    const quote = row.quote ?? undefined;
    const times = freshTrade(row.symbol, quote, at);
    if (times && hasRecordedCandle(row, at)) {
      stats.qualifiedBars++;
      qualifiedBars++;
    }
    if (
      row.marketState !== "stale" &&
      (!times ||
        !row.streamEpoch ||
        validatePaperQuote(row.symbol, quote, at) !== null)
    )
      stats.unavailableScans++;
    if (
      !times ||
      !row.streamEpoch ||
      validatePaperQuote(row.symbol, quote, at) !== null
    )
      continue;
    const age = at - times.lastTradeAt;
    const receiptAge = at - times.receiptAt;
    stats.qualifiedBooks++;
    qualifiedBooks++;
    report.quoteAgeSamples++;
    progress.ageBins[Math.floor(age / BUCKET_MS)]++;
    progress.receiptBins[Math.floor(receiptAge / BUCKET_MS)]++;
    stats.lastQualifiedBook = {
      levels: quote!.depth,
      tradeAt: times.lastTradeAt,
      packetAt: times.packetAt,
      receiptAt: times.receiptAt,
      sampledAt: at,
      streamEpoch: row.streamEpoch,
    };
  }
  report.quoteAgeP95Ms = quantile(progress.ageBins, report.quoteAgeSamples);
  report.receiptToScanP95Ms = quantile(
    progress.receiptBins,
    report.quoteAgeSamples
  );

  const book = new Map(observations.map(row => [row.symbol, row]));
  const market = advanceResearchPath(
    progress.paths[0],
    book,
    at,
    disclosures,
    MODES[0]
  );
  const guarded = advanceResearchPath(
    progress.paths[1],
    book,
    at,
    disclosures,
    MODES[1]
  );
  const byMarket = new Map(market.decisions.map(row => [row.symbol, row]));
  const byGuard = new Map(guarded.decisions.map(row => [row.symbol, row]));
  const symbols = observations.map(row => ({
    ...row,
    marketOnly: byMarket.get(row.symbol) ?? null,
    guarded: byGuard.get(row.symbol) ?? null,
  }));
  let guardBlocks = 0;
  for (const { marketOnly: a, guarded: b } of symbols) {
    if (
      !a ||
      !b ||
      a.at !== at ||
      b.at !== at ||
      a.side !== "buy" ||
      b.side !== "buy" ||
      a.barAt === null ||
      a.barAt !== b.barAt
    )
      continue;
    report.sameEntrySignals++;
    if (
      a.action !== "intent" ||
      b.stage !== "filings" ||
      b.action !== "blocked"
    )
      continue;
    report.pairedGuardBlocks++;
    guardBlocks++;
    if (b.disclosureGuard?.status === "recent-filing") {
      report.pairedRecentFilingBlocks++;
      if (
        market.path.working?.symbol === a.symbol &&
        market.path.working.at === at
      )
        market.path.working.pairedFiling = true;
    } else report.pairedSourceBlocks++;
  }
  if (market.fill?.shares) {
    const { symbol, side } = market.fill;
    if (side === "buy" && market.pairedBuy)
      progress.paired[symbol] = { realizedPaise: 0 };
    if (side === "sell" && progress.paired[symbol]) {
      const position = progress.paired[symbol];
      position.realizedPaise += market.realizedChange ?? 0;
      if (!market.path.agent.book.positions[symbol]) {
        if (position.realizedPaise > 0) report.pairedModeledWinsMissed++;
        else if (position.realizedPaise < 0)
          report.pairedModeledLossesAvoided++;
        else report.pairedModeledEven++;
        report.pairedNetCounterfactual =
          (Math.round((report.pairedNetCounterfactual ?? 0) * 100) +
            position.realizedPaise) /
          100;
        delete progress.paired[symbol];
      }
    }
  }
  progress.paths = [market.path, guarded.path];
  report.paper = [market, guarded].map(({ path, overview }, i) => ({
    mode: MODES[i],
    plannedEntries: path.plannedEntries,
    modeledBuys: path.buys,
    modeledSells: path.sells,
    modeledPartial: path.partials,
    missed: path.missed,
    workingIntents: path.working ? 1 : 0,
    blocked: path.blocked,
    realizedPnl: qualifiedOrHeld(path) ? overview.realized : null,
    markedPnl:
      report.quoteAgeSamples && overview.equity !== null
        ? overview.equity - overview.initialCapital
        : null,
    modeledFees: path.buys || path.sells ? path.feesPaise / 100 : null,
    turnover: path.buys || path.sells ? path.turnoverPaise / 100 : null,
    maxObservedDrawdownPct: report.quoteAgeSamples ? path.maxDrawdownPct : null,
    unpricedScans: path.unpricedScans,
    openPositions: overview.positions
      .map(({ symbol, quantity, mark }) => ({ symbol, quantity, mark }))
      .sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0)),
  }));
  const intents = [market.intent, guarded.intent].filter(
    (item): item is ShadowIntentReceipt => item !== null
  );
  const fills = [market.fill, guarded.fill].filter(
    (item): item is ShadowFillReceipt => item !== null
  );
  const receipt = {
    sequence: report.scans,
    at,
    sampledSymbols: observations.length,
    qualifiedBooks,
    qualifiedBars,
    timing: timing as "normal" | "late",
    candidates: intents.length,
    guardBlocks,
    modeledFills: fills.filter(item => item.shares > 0).length,
  };
  const basis = {
    receipt,
    disclosureStatus: disclosures.status,
    symbols,
    intents,
    fills,
  };
  const digest = checksum([progress.previousDigest, input, basis]);
  progress.previousDigest = digest;
  return {
    progress,
    frame: { input, output: { ...basis, receipt: { ...receipt, digest } } },
  };
}

function qualifiedOrHeld(path: ResearchPath) {
  return path.buys > 0 || path.sells > 0;
}

/** End state is separate from archived frames. A stop never fabricates a fill or realized mark. */
export function closeShadow(
  run: ShadowRun,
  endedAt: number,
  reason: Exclude<ShadowStopReason, null>
): ShadowRun {
  return {
    ...run,
    endedAt,
    reason,
    state:
      reason === "owner"
        ? "stopped"
        : reason === "deadline" || reason === "frame-limit"
          ? "ended"
          : "interrupted",
  };
}

export async function replayShadow(
  run: ShadowRun,
  frames: AsyncIterable<ShadowFrame>,
  expected?: Pick<ShadowProgress, "previousDigest" | "report">
): Promise<Omit<ShadowReplay, "ownerId">> {
  const base = {
    runId: run.id,
    checkedFrames: 0,
    firstMismatch: null,
    digest: null,
  };
  if (
    Object.entries(SHADOW_VERSIONS).some(
      ([key, value]) => run[key as keyof typeof SHADOW_VERSIONS] !== value
    )
  )
    return { ...base, status: "unsupported-version" };
  let progress = initializeShadow(run);
  let checkedFrames = 0;
  for await (const saved of frames) {
    if (checkedFrames >= run.sequence)
      return {
        ...base,
        checkedFrames,
        status: "mismatch",
        firstMismatch: checkedFrames + 1,
      };
    try {
      const result = stepShadow(progress, saved.input);
      if (canonical(saved.output) !== canonical(result.frame.output))
        return {
          ...base,
          checkedFrames,
          status: "mismatch",
          firstMismatch: checkedFrames + 1,
        };
      progress = result.progress;
      checkedFrames++;
    } catch {
      return {
        ...base,
        checkedFrames,
        status: "mismatch",
        firstMismatch: checkedFrames + 1,
      };
    }
  }
  if (checkedFrames !== run.sequence)
    return {
      ...base,
      checkedFrames,
      status: "mismatch",
      firstMismatch: checkedFrames + 1,
    };
  if (
    expected &&
    (expected.previousDigest !== progress.previousDigest ||
      canonical(expected.report) !== canonical(progress.report))
  )
    return { ...base, checkedFrames, status: "mismatch", firstMismatch: null };
  if (!checkedFrames) return { ...base, status: "no-evidence" };
  return {
    ...base,
    checkedFrames,
    status: "match",
    digest: progress.previousDigest,
  };
}

export type ShadowStoredRun = {
  run: ShadowRun;
  progress: ShadowProgress;
  writer: string;
};
export type FrameCursor = Omit<ShadowFramePage, "ownerId" | "runId">;
