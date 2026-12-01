import type { AgentLedgerState } from "../../drizzle/schema";
import {
  AGENT_LIMITS,
  AGENT_UNIVERSE,
  isAgentSessionCurrent,
  type AgentDecision,
} from "../../shared/lensAgent";
import { PROFIT_TARGET_BPS } from "../../shared/lensEvidence";
import { PAPER_MAX_SHARES } from "../../shared/lensLimits";
import { SHADOW_WIND_DOWN_MS } from "../../shared/lensShadow";
import { istDate, type Quote } from "../../shared/lensMarket";
import type { Signal } from "../../shared/lensStrategy";
import {
  reviewEntryContext,
  type DisclosurePolicyInput,
} from "./disclosureGate";
import { freshTrade } from "./evidence";
import {
  observedExitReferences,
  observedExitTrigger,
  recordExecution,
} from "./executionAudit";
import {
  createPaperFixture,
  evaluatePaperOrder,
  evaluatePaperOverview,
  PAPER_LIMITS,
  sharesWithinPaperBudget,
  validatePaperQuote,
  type ResearchPaperPolicy,
} from "./paper";

export { meanRangeBps } from "./evidence";

export type AgentObservation = {
  quote: Quote | undefined;
  signal: Signal;
  meanRangeBps: number | null;
  confirmedAt: number | null;
};
type PlanOnly = {
  turnoverPaise: number;
  dpCharged: readonly string[];
  working: boolean;
  reducingRisk: boolean;
};

export function createAgentState(now: number): AgentLedgerState {
  return {
    revision: 0,
    paused: false,
    run: null,
    freshUntil: null,
    portfolioStrategy: null,
    book: createPaperFixture(now),
    lastBarAt: {},
    lastAttemptMinute: {},
    lastAttemptPacketAt: {},
    pendingExits: {},
    decisions: [],
    journal: [],
    counts: { buys: 0, sells: 0, blocked: 0 },
  };
}

function eligibleBar(at: number | null, startedAt: number, now: number) {
  return (
    at !== null &&
    Number.isSafeInteger(at) &&
    at % 60_000 === 0 &&
    at > startedAt &&
    at <= now &&
    now - at < AGENT_LIMITS.maxSignalAgeMs &&
    istDate(at) === istDate(now)
  );
}

function quoteBlock(symbol: string, quote: Quote | undefined): string {
  if (!quote || quote.symbol !== symbol)
    return "No matching NSE quote is available for this symbol.";
  switch (quote.state) {
    case "unconfigured":
      return "The trusted read-only NSE feed is not configured.";
    case "restricted":
      return "Feed access or quote validation is restricted.";
    case "closed":
      return "The broker does not report an eligible continuous cash session.";
    case "disconnected":
      return "The market stream is disconnected; the last cached quote cannot be used.";
    case "connecting":
      return "Waiting for broker phase and a verified post-snapshot market update.";
    case "stale":
      return "At least one required quote clock has expired; all three must be younger than 15 seconds.";
    default:
      return "Missing, invalid, future or out-of-order trade, envelope or receipt evidence.";
  }
}

/** No network, user instructions, broker adapter, or historical replay. All updates
 * (including deduplication and costs) persist in the same locked owner row. */
export function scanAgent(
  original: AgentLedgerState,
  observations: ReadonlyMap<string, AgentObservation>,
  now: number,
  disclosures?: DisclosurePolicyInput,
  plan?: PlanOnly
): AgentLedgerState {
  if (
    original.paused ||
    !original.run ||
    !isAgentSessionCurrent(original.run, now)
  )
    return original;
  const state = structuredClone(original);
  const run = state.run!;
  run.heartbeatAt = now;
  const windDown = Boolean(plan && now >= run.expiresAt - SHADOW_WIND_DOWN_MS);
  let hasNewPlan = Boolean(plan?.working);
  state.freshUntil = null;
  const minute = Math.floor(now / 60_000) * 60_000;
  const attemptMinutes =
    state.lastAttemptMinute ?? (state.lastAttemptMinute = {});
  const attemptPackets =
    state.lastAttemptPacketAt ?? (state.lastAttemptPacketAt = {});
  const quoteFor = (symbol: string) => observations.get(symbol)?.quote;
  state.book = evaluatePaperOverview(state.book, quoteFor, now).state;
  const previous = new Map(state.decisions.map(row => [row.symbol, row]));
  const candidates = new Map<string, AgentDecision>();
  const spreadOf = (symbol: string) => {
    const spread = quoteFor(symbol)?.spreadBps;
    return spread != null && Number.isFinite(spread) ? spread : Infinity;
  };
  // Held symbols are reviewed first; among otherwise equal candidates prefer narrower spreads.
  const order = [...AGENT_UNIVERSE].sort((a, b) => {
    const held =
      Number(Boolean(state.book.positions[b.symbol])) -
      Number(Boolean(state.book.positions[a.symbol]));
    return held || spreadOf(a.symbol) - spreadOf(b.symbol) || 0;
  });

  for (const { symbol } of order) {
    const seen = observations.get(symbol);
    const q = seen?.quote;
    const times = freshTrade(symbol, q, now);
    const evidenceUntil = times
      ? times.lastTradeAt + PAPER_LIMITS.maxQuoteAgeMs
      : null;
    const signal = seen?.signal.strategy === run.strategy ? seen.signal : null;
    const asOf = signal?.asOf ?? null;
    const barAt = eligibleBar(asOf, run.startedAt, now) ? asOf : null;
    const confirmation = seen?.confirmedAt ?? null;
    const range = times ? (seen?.meanRangeBps ?? null) : null;
    const held = state.book.positions[symbol];
    const row: AgentDecision = {
      symbol,
      strategy: run.strategy,
      ...(run.inputMode === undefined ? {} : { inputMode: run.inputMode }),
      action: "abstain",
      side: null,
      stage: "quote",
      rule: "Fresh quote required",
      reason: times ? "Fresh trade verified." : quoteBlock(symbol, q),
      risk: null,
      at: now,
      barAt: null,
      barConfirmedAt: null,
      quoteAt: times?.lastTradeAt ?? null,
      providerAt: times?.packetAt ?? null,
      quoteReceivedAt: times?.receiptAt ?? null,
      evidenceUntil,
      spreadBps: times && Number.isFinite(q?.spreadBps) ? q!.spreadBps : null,
      meanRangeBps: range,
      quantity: null,
      fillPrice: null,
      fee: null,
    };
    candidates.set(symbol, row);
    if (!times) continue;
    const quoteError = validatePaperQuote(symbol, q, now);
    if (quoteError === null && evidenceUntil !== null)
      state.freshUntil = Math.max(state.freshUntil ?? 0, evidenceUntil);
    const checked = evaluatePaperOverview(state.book, quoteFor, now);
    state.book = checked.state;
    const mark =
      checked.overview.positions.find(p => p.symbol === symbol)?.mark ?? null;
    const postArm =
      times.lastTradeAt >= run.startedAt && times.packetAt > run.startedAt;
    const bidTrigger =
      held && postArm && mark !== null ? observedExitTrigger(held, mark) : null;
    const priorExit = state.pendingExits[symbol] !== undefined;
    const riskExit =
      held &&
      postArm &&
      (state.book.dayLocked || bidTrigger !== null || priorExit || windDown);
    const lastBar = state.lastBarAt[symbol] ?? 0;
    // Legacy rows had only the candle cursor. Also avoid reusing the same evidence
    // packet across a minute boundary, even when the book is still fresh.
    const lastMinute = attemptMinutes[symbol] ?? lastBar;
    const lastDecision = previous.get(symbol);
    const repeatedPacket = (attemptPackets[symbol] ?? 0) >= times.packetAt;
    if (riskExit) {
      state.pendingExits[symbol] ??= now;
      row.stage = "risk";
      if (state.book.dayLocked) {
        row.rule = "Observed day-loss exit";
        row.reason =
          "The virtual day-loss lock is set. Reduce only from eligible fresh bids.";
      } else if (bidTrigger === "loss") {
        row.rule = "Observed reference-loss exit";
        row.reason =
          "The marked bid is at least 2% below fee-inclusive average entry cost. This is an observed virtual rule, not a resting stop.";
      } else if (bidTrigger === "target") {
        row.rule = "Observed reference-target exit";
        row.reason = `The marked bid meets the ${PROFIT_TARGET_BPS / 100}% reference target before exit fees and slippage. This is not a resting take-profit order.`;
      } else if (windDown && !priorExit) {
        row.rule = "End-of-run virtual wind-down";
        row.reason =
          "Only risk-reducing modeled exits are considered before the session deadline. Exit is not guaranteed.";
      } else {
        row.rule = "Pending exit";
        row.reason =
          "A prior exit did not reduce the whole position. Recheck its virtual remainder on a new eligible bid.";
      }
      if (lastMinute >= minute || repeatedPacket) {
        row.stage = "cadence";
        row.reason +=
          " Waiting for another minute and a new book packet before another attempt.";
        continue;
      }
      row.side = "sell";
    } else {
      if (barAt === null || !signal || signal.status === "unavailable") {
        row.stage = "candle";
        row.rule = "Completed candle required";
        row.reason =
          signal?.status === "warming"
            ? signal.reason
            : "Waiting for a qualified one-minute close after this run began. The agent does not catch up on older signals.";
        continue;
      }
      row.barAt = barAt;
      if (
        times.lastTradeAt < barAt ||
        confirmation === null ||
        !Number.isSafeInteger(confirmation) ||
        confirmation < barAt ||
        confirmation > times.packetAt
      ) {
        row.stage = "timing";
        row.rule = "Post-close book required";
        row.reason =
          "A current book at or after the completed close and its confirmation is required.";
        continue;
      }
      row.barConfirmedAt = confirmation;
      if (lastBar >= barAt) {
        if (
          !plan &&
          lastDecision?.barAt === barAt &&
          lastDecision.at >= run.startedAt
        )
          candidates.set(symbol, lastDecision);
        else {
          row.stage = "cadence";
          row.rule = "Candle already reviewed";
          row.reason =
            "The saved cursor prevents a second rule review on this completed candle.";
        }
        continue;
      }
      row.rule = signal.rule;
      row.reason = signal.reason;
      row.stage = signal.status === "warming" ? "candle" : "rule";
      if (signal.status === "warming") continue;
      state.lastBarAt[symbol] = barAt;
      if (held && signal.status === "exit") {
        state.pendingExits[symbol] ??= now;
        row.side = "sell";
      } else if (!held && signal.status === "enter") row.side = "buy";
      else {
        row.action = "hold";
        if (held && signal.status === "enter")
          row.reason +=
            " Already holding; the agent does not add to a position.";
        if (!held && signal.status === "exit")
          row.reason += " No position to exit; short selling is disabled.";
        continue;
      }
      if (lastMinute >= minute || repeatedPacket) {
        row.side = null;
        row.stage = "cadence";
        row.reason +=
          " This symbol already had an attempt for the minute or packet; this signal will not be replayed.";
        continue;
      }
    }

    const top = q?.depth[0];
    let wanted: number | null =
      row.side === "sell" && held ? held.quantity : null;
    const record = (modeledAttempt = true) => {
      const position = row.side === "buy" ? state.book.positions[symbol] : held;
      if (modeledAttempt && !plan)
        row.execution = recordExecution({
          decision: row,
          wanted,
          top: quoteError ? undefined : top,
          times,
          stopAndTarget: position ? observedExitReferences(position) : null,
        });
      attemptMinutes[symbol] = minute;
      attemptPackets[symbol] = times.packetAt;
      if (row.action === "buy") state.counts.buys++;
      else if (row.action === "sell") state.counts.sells++;
      else if (row.action === "blocked") state.counts.blocked++;
      state.journal.unshift(row);
    };
    const block = (
      reason: string,
      stage: "book" | "filings" | "risk" = "risk"
    ) => {
      row.stage = stage;
      row.action = "blocked";
      row.risk = reason;
      // An input-policy veto is not a fill-model rejection or an execution sample.
      record(stage !== "filings");
    };
    if (quoteError || !top) {
      block(quoteError ?? "Two-sided positive book required", "book");
      continue;
    }
    const available = Number(
      (BigInt(row.side === "buy" ? top.askQty! : top.bidQty!) *
        BigInt(PAPER_LIMITS.maxDisplayedParticipationBps)) /
        10_000n
    );
    let sizing: string;
    let filingBlock: string | null = null;
    if (row.side === "buy") {
      if (windDown) {
        block("Wind-down window: no new virtual exposure.");
        continue;
      }
      if (state.book.dayLocked) {
        block("Daily loss cutoff latched; no new positions.");
        continue;
      }
      if (Object.keys(state.pendingExits).length || plan?.reducingRisk) {
        block(
          plan
            ? "Held risk is unresolved or lacks a qualified mark. No new virtual exposure."
            : "A virtual exit is still pending. Resolve held-position risk before adding exposure."
        );
        continue;
      }
      const entry = reviewEntryContext(run.inputMode, symbol, now, disclosures);
      if (entry.receipt) row.disclosureGuard = entry.receipt;
      filingBlock = entry.block;
      if (entry.block && !plan) {
        block(entry.block, "filings");
        continue;
      }
      if (
        checked.overview.equity === null ||
        range === null ||
        !Number.isFinite(range) ||
        range < 0
      ) {
        block(
          "Current portfolio marks and ten eligible ranges are required to size an entry."
        );
        continue;
      }
      const highRange = range >= AGENT_LIMITS.highRangeBps;
      const allocationBps = highRange
        ? AGENT_LIMITS.highRangeAllocationBps
        : AGENT_LIMITS.entryAllocationBps;
      const allocation = Math.min(
        checked.overview.cash,
        (checked.overview.equity * allocationBps) / 10_000
      );
      wanted = sharesWithinPaperBudget(
        allocation,
        top.ask!,
        plan ? now : undefined
      );
      sizing = `Cash and ${allocationBps / 100}% marked-equity budget after estimated costs, then whole-share and displayed-size caps.`;
    } else sizing = "Exit size limited by held shares and displayed bid size.";
    const allowed = Math.min(PAPER_MAX_SHARES, available, wanted ?? 0);
    if (allowed <= 0) {
      block(
        "No whole share fits the available cash, sizing or displayed-size limit."
      );
      continue;
    }
    row.quantity = allowed;
    const policy: ResearchPaperPolicy | undefined = plan && {
      turnoverPaise: plan.turnoverPaise,
      chargeDp: !plan.dpCharged.includes(symbol),
      dpCharged: plan.dpCharged,
    };
    const result = evaluatePaperOrder(
      state.book,
      {
        symbol,
        side: row.side,
        quantity: allowed,
        requestId: `agent-${symbol}-${minute}`,
      },
      quoteFor,
      now,
      undefined,
      policy
    );
    if (plan) {
      if (result.event.outcome === "blocked") block(result.event.reason);
      else if (hasNewPlan)
        block("Another virtual intent is unresolved; no parallel reservation.");
      else if (filingBlock) block(filingBlock, "filings");
      else {
        row.action = "intent";
        row.stage = "risk";
        row.risk = sizing;
        hasNewPlan = true;
        record(false);
      }
      continue;
    }
    state.book = result.state;
    if (result.event.outcome === "blocked") block(result.event.reason);
    else {
      row.stage = "simulation";
      row.action = row.side;
      row.fillPrice = result.event.price;
      row.fee = result.event.fee;
      row.risk = sizing;
      if (row.side === "buy") state.portfolioStrategy = run.strategy;
      if (!state.book.positions[symbol]) delete state.pendingExits[symbol];
      record();
    }
  }
  state.decisions = AGENT_UNIVERSE.map(({ symbol }) => candidates.get(symbol)!);
  state.journal = state.journal.slice(0, AGENT_LIMITS.journalSize);
  if (!Object.keys(state.book.positions).length) state.portfolioStrategy = null;
  return state;
}
