import type { AgentLedgerState } from "../../drizzle/schema";
import {
  AGENT_LIMITS,
  AGENT_UNIVERSE,
  isAgentSessionCurrent,
  type AgentDecision,
} from "../../shared/lensAgent";
import { PAPER_MAX_SHARES } from "../../shared/lensLimits";
import { istDate, type Candle, type Quote } from "../../shared/lensMarket";
import type { Signal } from "../../shared/lensStrategy";
import {
  createPaperFixture,
  evaluatePaperOrder,
  evaluatePaperOverview,
  PAPER_LIMITS,
  validatePaperQuote,
} from "./paper";

export type AgentObservation = {
  quote: Quote | undefined;
  signal: Signal;
  meanRangeBps: number | null;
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
    pendingExits: {},
    decisions: [],
    journal: [],
    counts: { buys: 0, sells: 0, blocked: 0 },
  };
}

/** Mean intrabar high–low range relative to close; it is not implied volatility. */
export function meanRangeBps(bars: readonly Candle[]): number | null {
  if (bars.length < 10) return null;
  const result =
    bars
      .slice(-10)
      .reduce((sum, b) => sum + ((b.high - b.low) / b.close) * 10_000, 0) / 10;
  return Number.isFinite(result) && result >= 0 ? result : null;
}

function usableTimes(symbol: string, q: Quote | undefined, now: number) {
  if (q?.symbol !== symbol || q.state !== "live") return null;
  const { exchangeAt, providerAt, receivedAt } = q;
  if (exchangeAt === null || providerAt === null || receivedAt === null)
    return null;
  const times = [exchangeAt, providerAt, receivedAt];
  if (
    !times.every(
      at =>
        Number.isSafeInteger(at) &&
        at > 0 &&
        at <= now &&
        now - at < PAPER_LIMITS.maxQuoteAgeMs
    )
  )
    return null;
  return { exchangeAt, providerAt, oldest: Math.min(...times) };
}

function eligibleBar(at: number | null, startedAt: number, now: number) {
  return (
    at !== null &&
    Number.isSafeInteger(at) &&
    at % 60_000 === 0 &&
    at > startedAt &&
    at <= now &&
    now - at <= AGENT_LIMITS.maxSignalAgeMs &&
    istDate(at) === istDate(now)
  );
}

/** No network, user instructions, broker adapter, or historical replay. All updates
 * (including deduplication and costs) persist in the same locked owner row. */
export function scanAgent(
  original: AgentLedgerState,
  observations: ReadonlyMap<string, AgentObservation>,
  now: number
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
  state.freshUntil = null;
  const quoteFor = (symbol: string) => observations.get(symbol)?.quote;
  state.book = evaluatePaperOverview(state.book, quoteFor, now).state;
  const previous = new Map(state.decisions.map(row => [row.symbol, row]));
  const candidates = new Map<string, AgentDecision>();
  const spreadOf = (symbol: string) => {
    const spread = quoteFor(symbol)?.spreadBps;
    return spread !== null && spread !== undefined && Number.isFinite(spread)
      ? spread
      : Infinity;
  };
  // Held symbols are reviewed first, so risk-reducing attempts take priority.
  // Among otherwise equal candidates prefer the narrower spread, then allowlist order.
  const order = [...AGENT_UNIVERSE].sort((a, b) => {
    const held =
      Number(Boolean(state.book.positions[b.symbol])) -
      Number(Boolean(state.book.positions[a.symbol]));
    return held || spreadOf(a.symbol) - spreadOf(b.symbol) || 0;
  });

  for (const { symbol } of order) {
    const seen = observations.get(symbol);
    const q = seen?.quote;
    const times = usableTimes(symbol, q, now);
    if (times)
      state.freshUntil = Math.max(
        state.freshUntil ?? 0,
        times.oldest + PAPER_LIMITS.maxQuoteAgeMs
      );
    const signal = seen?.signal;
    const asOf =
      signal && signal.strategy === run.strategy ? signal.asOf : null;
    const barAt = eligibleBar(asOf, run.startedAt, now) ? asOf : null;
    const range = times ? (seen?.meanRangeBps ?? null) : null;
    const held = state.book.positions[symbol];
    const row: AgentDecision = {
      symbol,
      strategy: run.strategy,
      action: "abstain",
      side: null,
      rule: "Fresh quote required",
      reason:
        "Waiting for a verified post-snapshot book in the continuous session.",
      risk: null,
      at: now,
      barAt,
      quoteAt: times?.exchangeAt ?? null,
      providerAt: times?.providerAt ?? null,
      evidenceUntil: times ? times.oldest + PAPER_LIMITS.maxQuoteAgeMs : null,
      spreadBps: times && Number.isFinite(q?.spreadBps) ? q!.spreadBps : null,
      meanRangeBps: range,
      quantity: null,
      fillPrice: null,
      fee: null,
    };
    candidates.set(symbol, row);
    if (!times) continue;
    if (barAt === null) {
      row.rule = "Completed candle required";
      row.reason =
        signal?.status === "warming"
          ? signal.reason
          : "Waiting for a broker-confirmed one-minute close after this run began. The agent does not catch up on older signals.";
      continue;
    }
    if (times.oldest < barAt) {
      row.rule = "Post-close book required";
      row.reason =
        "The latest book precedes the candle close. Waiting for a fresh update at or after the close.";
      continue;
    }
    const last = state.lastBarAt[symbol] ?? 0;
    if (last >= barAt) {
      const same = previous.get(symbol);
      if (same?.barAt === barAt && same.at >= run.startedAt)
        candidates.set(symbol, same);
      else {
        row.rule = "Candle already reviewed";
        row.reason =
          "The saved cursor prevents a second attempt on this completed candle.";
      }
      continue;
    }
    if (!signal || signal.status === "unavailable") continue;
    const quoteError = validatePaperQuote(symbol, q, now);
    const checked = evaluatePaperOverview(state.book, quoteFor, now);
    state.book = checked.state;
    const mark =
      checked.overview.positions.find(p => p.symbol === symbol)?.mark ?? null;
    const referenceLoss =
      held &&
      mark !== null &&
      BigInt(Math.round(mark * 100)) * BigInt(held.quantity) * 10_000n <=
        BigInt(held.costBasisPaise) *
          BigInt(10_000 - PAPER_LIMITS.referenceStopDistanceBps);
    const priorExit = state.pendingExits[symbol] !== undefined;
    const exit = Boolean(
      held &&
        (state.book.dayLocked ||
          referenceLoss ||
          priorExit ||
          signal.status === "exit")
    );
    if (signal.status === "warming" && !exit) {
      row.rule = signal.rule;
      row.reason = signal.reason;
      continue;
    }
    state.lastBarAt[symbol] = barAt;
    row.rule = signal.rule;
    row.reason = signal.reason;
    if (exit) {
      state.pendingExits[symbol] ??= barAt;
      row.side = "sell";
      if (state.book.dayLocked) {
        row.rule = "Observed day-loss exit";
        row.reason =
          "The virtual day-loss lock is set. Review a risk-reducing exit at this eligible close.";
      } else if (referenceLoss) {
        row.rule = "Observed reference-loss exit";
        row.reason =
          "The marked bid is at least 2% below fee-inclusive average entry cost. This is an observed virtual rule, not a resting stop.";
      } else if (priorExit) {
        row.rule = "Pending exit";
        row.reason =
          "A prior exit did not reduce the whole position. Recheck a sized exit on this new close.";
      }
    } else if (!held && signal.status === "enter") row.side = "buy";
    else {
      row.action = "hold";
      if (held && signal.status === "enter")
        row.reason += " Already holding; the agent does not add to a position.";
      if (!held && signal.status === "exit")
        row.reason += " No position to exit; short selling is disabled.";
      continue;
    }

    const record = () => {
      if (row.action === "buy") state.counts.buys++;
      else if (row.action === "sell") state.counts.sells++;
      else state.counts.blocked++;
      state.journal.unshift(row);
    };
    const block = (reason: string) => {
      row.action = "blocked";
      row.risk = reason;
      record();
    };
    if (quoteError) {
      block(quoteError);
      continue;
    }
    const top = q!.depth[0];
    const maximumAtLevel = Math.floor(
      ((row.side === "buy" ? top.askQty! : top.bidQty!) *
        PAPER_LIMITS.maxDisplayedParticipationBps) /
        10_000
    );
    let sizing: string;
    if (row.side === "buy") {
      if (state.book.dayLocked) {
        block("Daily loss cutoff latched; no new positions.");
        continue;
      }
      if (Object.keys(state.pendingExits).length) {
        block(
          "A virtual exit is still pending. Resolve held-position risk before adding exposure."
        );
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
      const costPerShare =
        top.ask! *
        (1 +
          (PAPER_LIMITS.adverseSlippageBps + PAPER_LIMITS.estimatedFeeBps) /
            10_000);
      row.quantity = Math.min(
        PAPER_MAX_SHARES,
        maximumAtLevel,
        Math.floor(allocation / costPerShare)
      );
      sizing = highRange
        ? "Range sizing: 2.5% of marked equity before limits."
        : "Base sizing: 5% of marked equity before limits.";
    } else {
      row.quantity = Math.min(PAPER_MAX_SHARES, maximumAtLevel, held!.quantity);
      sizing = "Exit size limited by held shares and displayed bid size.";
    }
    if (!row.quantity || row.quantity <= 0) {
      row.quantity = null;
      block(
        "No whole share fits the available cash, sizing or displayed-size limit."
      );
      continue;
    }
    const result = evaluatePaperOrder(
      state.book,
      {
        symbol,
        side: row.side,
        quantity: row.quantity,
        requestId: `agent-${symbol}-${barAt}`,
      },
      quoteFor,
      now
    );
    state.book = result.state;
    if (result.event.outcome === "blocked") block(result.event.reason);
    else {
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
