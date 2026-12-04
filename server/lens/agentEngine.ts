import type { AgentLedgerState } from "../../drizzle/schema";
import {
  AGENT_LIMITS,
  AGENT_UNIVERSE,
  PAPER_V2_TAPE_LIMIT,
  isAgentSessionCurrent,
  type AgentDecision,
} from "../../shared/lensAgent";
import {
  emptyPaperAnalystReceipt,
  paperAnalystLabel,
  type PaperAnalystReceipt,
} from "../../shared/lensAnalyst";
import { PROFIT_TARGET_BPS } from "../../shared/lensEvidence";
import { PAPER_MAX_SHARES } from "../../shared/lensLimits";
import { SHADOW_WIND_DOWN_MS } from "../../shared/lensShadow";
import {
  isRegularMarketWindow,
  istDate,
  type Quote,
} from "../../shared/lensMarket";
import {
  STRATEGY_RULESET_VERSION_V2,
  type Signal,
} from "../../shared/lensStrategy";
import {
  TRADER_BLOCKER_LABELS,
  firstUnpassedTraderCheck,
  type TraderScanEvidence,
} from "../../shared/traderPlaybook";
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
  DATED_PAPER_DELIVERY,
  evaluatePaperOrder,
  evaluatePaperOverview,
  PAPER_LIMITS,
  remainingPaperLossRoomPaise,
  sharesWithinPaperBudget,
  validatePaperQuote,
  type ResearchPaperPolicy,
} from "./paper";
import {
  finishTraderBook,
  firstTraderWorkflowBlocker,
  recordTraderFiling,
  startTraderBook,
} from "./traderBook";
import { sizeTraderEntry } from "./traderSizing";

export { meanRangeBps } from "./evidence";

// Paper-only ceiling; it is not broker authorization or a bound on realized loss.
const PAPER_V2_MAX_ENTRY_RUPEES = 10_000;

export type AgentObservation = {
  quote: Quote | undefined;
  signal: Signal;
  meanRangeBps: number | null;
  confirmedAt: number | null;
  /** Attached by the paper worker only after a local cache lookup. */
  analyst?: PaperAnalystReceipt;
  regime?: AgentDecision["regime"];
  fiveMinuteContext?: AgentDecision["fiveMinuteContext"];
  ruleStates?: AgentDecision["ruleStates"];
  traderEvidence?: TraderScanEvidence;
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

function settleAnalyst(
  row: AgentDecision,
  review: PaperAnalystReceipt | undefined
) {
  if (
    !review ||
    row.analyst?.status !== "pending" ||
    review.completedAt === null ||
    row.analyst.completedAt !== review.completedAt ||
    review.status === "pending" ||
    review.status === "not-reviewed" ||
    review.status === "unavailable"
  )
    return row;
  return { ...row, analyst: review };
}

/** Record a settled proposal on the original minute even if its market evidence
 * expired. This updates only audit metadata, never the action or entry cursor. */
export function settleAgentAnalystAudit(
  state: AgentLedgerState,
  sessionId: string,
  reviews: ReadonlyMap<string, PaperAnalystReceipt>
) {
  if (!reviews.size) return state;
  const attach = (row: AgentDecision) =>
    row.sessionId === sessionId
      ? settleAnalyst(row, reviews.get(row.symbol))
      : row;
  return {
    ...state,
    decisions: state.decisions.map(attach),
    journal: state.journal.map(attach),
  };
}

const finalizedAttempt = (row: AgentDecision) =>
  row.action === "buy" || row.action === "sell" || row.action === "blocked";

/** Keep a finalized attempt over a later wait. Never invent missed minute rows. */
function updateMinuteTape(
  journal: AgentDecision[],
  decisions: readonly AgentDecision[],
  sessionId: string,
  minute: number
) {
  const rows = new Map<string, AgentDecision>();
  const older: AgentDecision[] = [];
  for (const old of journal) {
    if (old.sessionId === sessionId && old.minuteAt === minute)
      rows.set(old.symbol, old);
    else older.push(old);
  }
  for (const row of decisions) {
    if (row.minuteAt !== minute) continue;
    const prior = rows.get(row.symbol);
    if (
      prior &&
      (finalizedAttempt(prior) ||
        (prior.barAt !== null && row.barAt === null && !finalizedAttempt(row)))
    ) {
      rows.set(row.symbol, settleAnalyst(prior, row.analyst));
    } else if (
      prior?.analyst &&
      prior.analyst.completedAt === minute &&
      row.analyst?.completedAt !== minute
    ) {
      // Market gates can change before a minute ends. Keep the recorded model's
      // original rule context in the tape, not in a new entry decision.
      rows.set(row.symbol, { ...row, analyst: prior.analyst });
    } else rows.set(row.symbol, row);
  }
  return [
    ...Array.from(rows.values()).sort((a, b) => b.at - a.at),
    ...older,
  ].slice(0, PAPER_V2_TAPE_LIMIT);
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
  const v2 = run.ruleset === STRATEGY_RULESET_VERSION_V2;
  const bookEnabled = v2 && !plan && state.bookSession?.id === run.id;
  const workflowEnabled =
    bookEnabled && state.bookSession?.entrySymbol !== undefined;
  const costs = v2 ? DATED_PAPER_DELIVERY : undefined;
  run.heartbeatAt = now;
  const windDown = Boolean(plan && now >= run.expiresAt - SHADOW_WIND_DOWN_MS);
  let hasNewPlan = Boolean(plan?.working);
  state.freshUntil = null;
  const minute = Math.floor(now / 60_000) * 60_000;
  const attemptMinutes =
    state.lastAttemptMinute ?? (state.lastAttemptMinute = {});
  const attemptPackets =
    state.lastAttemptPacketAt ?? (state.lastAttemptPacketAt = {});
  const quoteFor = (symbol: string) => {
    const quote = observations.get(symbol)?.quote;
    if (v2 && quote?.state === "live") {
      const instrument = AGENT_UNIVERSE.find(item => item.symbol === symbol);
      if (
        !instrument ||
        ![quote.exchangeAt, quote.providerAt, quote.receivedAt].every(
          at =>
            at !== null &&
            Number.isSafeInteger(at) &&
            isRegularMarketWindow(instrument, at) &&
            istDate(at) === istDate(now)
        )
      )
        return undefined;
    }
    return quote;
  };
  state.book = evaluatePaperOverview(
    state.book,
    quoteFor,
    now,
    [],
    costs
  ).state;
  const previous = new Map(state.decisions.map(row => [row.symbol, row]));
  const candidates = new Map<string, AgentDecision>();
  const finalizeBook: (() => void)[] = [];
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
    const q = quoteFor(symbol);
    const times = freshTrade(symbol, q, now);
    const quoteError = times ? validatePaperQuote(symbol, q, now) : null;
    const evidenceUntil = times
      ? times.lastTradeAt + PAPER_LIMITS.maxQuoteAgeMs
      : null;
    const signal = seen?.signal.strategy === run.strategy ? seen.signal : null;
    const asOf = signal?.asOf ?? null;
    const barAt =
      eligibleBar(asOf, run.startedAt, now) &&
      (!v2 || (asOf === minute && asOf - 60_000 >= run.startedAt))
        ? asOf
        : null;
    const confirmation = seen?.confirmedAt ?? null;
    const range = times ? (seen?.meanRangeBps ?? null) : null;
    const held = state.book.positions[symbol];
    const row: AgentDecision = {
      symbol,
      strategy: run.strategy,
      ...(run.inputMode === undefined ? {} : { inputMode: run.inputMode }),
      ...(v2
        ? ({
            ruleset: STRATEGY_RULESET_VERSION_V2,
            sessionId: run.id,
            minuteAt: minute,
            ruleStatus: signal?.status ?? "unavailable",
            ...(!plan && {
              ruleStates: seen?.ruleStates
                ? { ...seen.ruleStates }
                : {
                    trend: "warming",
                    breakout: "warming",
                    reversion: "warming",
                  },
              analyst: emptyPaperAnalystReceipt(
                seen?.analyst && seen.analyst.status !== "unavailable"
                  ? "not-reviewed"
                  : "unavailable"
              ),
            }),
            regime: seen?.regime ?? "unknown",
            fiveMinuteContext: seen?.fiveMinuteContext ?? "warming",
          } as const)
        : {}),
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
    if (bookEnabled) {
      const evidence = signal ? seen?.traderEvidence : undefined;
      row.playbook = startTraderBook(
        evidence,
        run.inputMode === "guarded",
        workflowEnabled
          ? {
              symbol,
              entrySymbol: state.bookSession!.entrySymbol!,
              now,
              sessionCurrent: Boolean(
                times &&
                  isRegularMarketWindow(
                    AGENT_UNIVERSE.find(i => i.symbol === symbol)!,
                    now
                  ) &&
                  times.lastTradeAt >= run.startedAt &&
                  times.packetAt > run.startedAt
              ),
              premiseCurrent: Boolean(
                barAt !== null &&
                  evidence?.premise?.at === barAt &&
                  evidence.validUntil !== null &&
                  evidence.validUntil > now
              ),
              signalStatus: signal?.status ?? "unavailable",
              signalReason:
                signal?.reason ?? "Qualified completed minute required.",
              fiveMinuteState: seen?.fiveMinuteContext ?? "warming",
              executableBook: Boolean(times && quoteError === null),
              qualifiedAsk:
                times && quoteError === null
                  ? (q?.depth[0]?.ask ?? undefined)
                  : undefined,
              held: Boolean(held),
              savedInvalidation:
                state.entryInvalidations?.[symbol]?.price ?? null,
            }
          : undefined
      );
      finalizeBook.push(() => {
        if (candidates.get(symbol) === row)
          finishTraderBook(row, evidence?.firstBlocker ?? null, Boolean(held));
      });
    }
    candidates.set(symbol, row);
    if (!times) continue;
    if (quoteError === null && evidenceUntil !== null)
      state.freshUntil = Math.max(state.freshUntil ?? 0, evidenceUntil);
    const checked = evaluatePaperOverview(state.book, quoteFor, now, [], costs);
    state.book = checked.state;
    const mark =
      checked.overview.positions.find(p => p.symbol === symbol)?.mark ?? null;
    const postArm =
      times.lastTradeAt >= run.startedAt && times.packetAt > run.startedAt;
    const savedInvalidation = workflowEnabled
      ? state.entryInvalidations?.[symbol]
      : undefined;
    const premise = seen?.traderEvidence?.premise;
    const savedStopExit = Boolean(
      held &&
        savedInvalidation &&
        Number.isFinite(savedInvalidation.price) &&
        savedInvalidation.price > 0 &&
        barAt !== null &&
        premise?.at === barAt &&
        barAt > savedInvalidation.at &&
        barAt > (state.lastBarAt[symbol] ?? 0) &&
        Number.isFinite(premise.close) &&
        premise.close > 0 &&
        premise.close <= savedInvalidation.price &&
        times.lastTradeAt >= barAt &&
        confirmation !== null &&
        Number.isSafeInteger(confirmation) &&
        confirmation >= barAt &&
        confirmation <= times.packetAt
    );
    const bidTrigger =
      held && !savedInvalidation && postArm && mark !== null
        ? observedExitTrigger(held, mark)
        : null;
    const priorExit = state.pendingExits[symbol] !== undefined;
    const riskExit =
      held &&
      postArm &&
      (state.book.dayLocked ||
        savedStopExit ||
        bidTrigger !== null ||
        priorExit ||
        windDown);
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
      } else if (savedStopExit) {
        row.barAt = barAt;
        row.barConfirmedAt = confirmation;
        state.lastBarAt[symbol] = barAt!;
        row.rule = "Saved completed-close invalidation exit";
        row.reason =
          "Qualified current completed close is at or below the original filled-entry invalidation; reduce only on a fresh eligible bid.";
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
            : v2
              ? "Waiting for a qualified completed minute wholly after Start. Older observations cannot be replayed."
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
      if (v2 && !plan && seen?.analyst?.completedAt === barAt)
        row.analyst = seen.analyst;
      if (lastBar >= barAt) {
        if (
          !plan &&
          lastDecision?.barAt === barAt &&
          lastDecision.at >= run.startedAt
        )
          candidates.set(
            symbol,
            v2 ? settleAnalyst(lastDecision, row.analyst) : lastDecision
          );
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
      if (
        workflowEnabled &&
        !held &&
        symbol !== state.bookSession!.entrySymbol
      ) {
        row.action = "hold";
        row.reason += ` Skipped: ${state.bookSession!.entrySymbol} is the frozen new-entry equity.`;
        continue;
      }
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
      if (!v2) state.journal.unshift(row);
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
      if (
        Object.keys(state.pendingExits).length ||
        plan?.reducingRisk ||
        (workflowEnabled &&
          checked.overview.positions.some(p => p.mark === null))
      ) {
        block(
          plan
            ? "Held risk is unresolved or lacks a qualified mark. No new virtual exposure."
            : "A virtual exit is still pending. Resolve held-position risk before adding exposure."
        );
        continue;
      }
      const entry = reviewEntryContext(run.inputMode, symbol, now, disclosures);
      if (entry.receipt) {
        row.disclosureGuard = entry.receipt;
        recordTraderFiling(row.playbook, entry.receipt);
      }
      filingBlock = entry.block;
      if (entry.block && !plan) {
        block(entry.block, "filings");
        continue;
      }
      // This is an entry veto only. The book cannot originate an entry,
      // substitute for the v2 rule, or participate in the sell path.
      if (row.playbook) {
        const first = row.playbook.workflow
          ? firstTraderWorkflowBlocker(row.playbook)
          : firstUnpassedTraderCheck(row.playbook.checks);
        if (first !== null) {
          row.playbook.firstBlocker = first;
          block(
            `Agent book · ${TRADER_BLOCKER_LABELS[first]} did not pass; no new paper buy.`
          );
          continue;
        }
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
        (checked.overview.equity * allocationBps) / 10_000,
        v2 ? PAPER_V2_MAX_ENTRY_RUPEES : Infinity
      );
      wanted = sharesWithinPaperBudget(
        allocation,
        top.ask!,
        plan || v2 ? now : undefined
      );
      sizing = `Cash and ${allocationBps / 100}% marked-equity budget after estimated costs, then whole-share and displayed-size caps.`;
      if (workflowEnabled) {
        const workflow = row.playbook?.workflow;
        const lossRoom = remainingPaperLossRoomPaise(
          state.book,
          checked.equityPaise
        );
        const sized =
          workflow &&
          workflow.invalidationPrice !== null &&
          workflow.costPerShare !== null &&
          premise &&
          lossRoom !== null
            ? sizeTraderEntry({
                capPaise: PAPER_V2_MAX_ENTRY_RUPEES * 100,
                dailyRoomPaise: lossRoom,
                close: premise.close,
                invalidation: workflow.invalidationPrice,
                costPerShare: workflow.costPerShare,
                depthShares: available,
                notionalShares: wanted,
              })
            : null;
        if (!workflow || !sized) {
          block(
            "Qualified stop distance and marked daily paper-loss room are required to size an entry."
          );
          continue;
        }
        workflow.sizing = sized;
        if (sized.shares === 0) {
          row.action = "hold";
          row.side = null;
          row.stage = "risk";
          row.reason = "size below one share";
          row.risk = row.reason;
          continue;
        }
        wanted = sized.shares;
        sizing =
          "Hypothetical stop budget floored to whole shares; existing fee-inclusive cash, allocation and displayed-size caps still apply.";
      }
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
      policy,
      costs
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
    const model = row.analyst;
    const modelAgrees =
      model?.status === "agrees" &&
      model.completedAt === row.barAt &&
      model.proposal?.stance === "long" &&
      model.proposal.preferredRule === run.strategy &&
      !model.proposal.abstain;
    if (
      v2 &&
      row.side === "buy" &&
      result.event.outcome !== "blocked" &&
      model &&
      model.status !== "unavailable" &&
      !modelAgrees
    ) {
      // Risk would have permitted this purely hypothetical fill. Do not commit it,
      // add an execution sample, or consume the candle while a proposal is pending.
      // A later cycle must recheck every rule/book/risk gate; it cannot replay an old close.
      if (model.status === "pending") {
        if (lastBar) state.lastBarAt[symbol] = lastBar;
        else delete state.lastBarAt[symbol];
      }
      row.side = null;
      row.quantity = null;
      row.stage = "analyst";
      row.risk = sizing;
      row.reason += ` ${
        model.status === "agrees"
          ? "Model abstained: proposal not aligned with this entry"
          : paperAnalystLabel(model)
      }; no hypothetical buy.`;
      continue;
    }
    state.book = result.state;
    if (result.event.outcome === "blocked") block(result.event.reason);
    else {
      row.stage = "simulation";
      row.action = row.side;
      row.fillPrice = result.event.price;
      row.fee = result.event.fee;
      if (row.playbook?.workflow && result.cashCost)
        row.playbook.cashCost = result.cashCost;
      row.risk = sizing;
      if (row.side === "buy") {
        state.portfolioStrategy = run.strategy;
        const level = row.playbook?.workflow?.invalidationPrice;
        if (workflowEnabled && level != null && row.barAt !== null) {
          (state.entryInvalidations ??= {})[symbol] = {
            price: level,
            at: row.barAt,
            rule: run.strategy,
          };
        }
      }
      if (!state.book.positions[symbol]) {
        delete state.pendingExits[symbol];
        if (state.entryInvalidations) delete state.entryInvalidations[symbol];
      }
      if (v2) {
        const equity = evaluatePaperOverview(
          state.book,
          quoteFor,
          now,
          [],
          costs
        ).overview.equity;
        const sequence = state.counts.buys + state.counts.sells + 1;
        if (
          equity !== null &&
          Number.isFinite(equity) &&
          Number.isSafeInteger(sequence) &&
          sequence > 0
        )
          row.equityAfterFill = { sequence, equity };
      }
      record();
    }
  }
  for (const finalize of finalizeBook) finalize();
  state.decisions = AGENT_UNIVERSE.map(({ symbol }) => candidates.get(symbol)!);
  state.journal = v2
    ? updateMinuteTape(state.journal, state.decisions, run.id, minute)
    : state.journal.slice(0, AGENT_LIMITS.journalSize);
  if (!Object.keys(state.book.positions).length) state.portfolioStrategy = null;
  return state;
}
