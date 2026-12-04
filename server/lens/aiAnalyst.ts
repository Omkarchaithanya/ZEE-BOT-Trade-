import { z } from "zod";
import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import {
  PAPER_ANALYST_NOTE_VERSION,
  type PaperAnalystProposal,
  type PaperAnalystReceipt,
} from "../../shared/lensAnalyst";
import { isRegularMarketWindow, istDate } from "../../shared/lensMarket";
import type { StrategyId } from "../../shared/lensStrategy";
import { LIVE_QUOTE_MAX_AGE_MS } from "../../shared/lensLimits";
import {
  TRADER_BOOK_STEPS,
  type TraderStep,
  type TraderChecks,
} from "../../shared/traderPlaybook";
import { ENV } from "../_core/env";
import {
  invokeLLM,
  type InvokeParams,
  type InvokeOptions,
  type InvokeResult,
} from "../_core/llm";
import { freshTrade } from "./evidence";
import type { PaperScanRow } from "./paperScanner";

const equities = new Map(AGENT_UNIVERSE.map(i => [i.symbol, i]));
const strategySchema = z.enum(["trend", "breakout", "reversion"]);
const clock = z.number().int().positive();
const positive = z.number().finite().positive();
const bookStatus = z.enum(["pass", "block"]).optional();
const bookFacts = {
  sessionWindow: bookStatus,
  niftyRegime: bookStatus,
  indiaVix: bookStatus,
  ruleStates: bookStatus,
  relativeVolume: bookStatus,
  displayedBook: bookStatus,
  fiveMinute: bookStatus,
  filingGuard: bookStatus,
} satisfies Record<TraderStep, typeof bookStatus>;
const bookKeys = Object.keys(TRADER_BOOK_STEPS) as TraderStep[];
const factsSchema = z
  .object({
    close: positive,
    confirmedAt: clock,
    availableAt: clock,
    tradeAt: clock,
    providerAt: clock,
    receiptAt: clock,
    selectedRule: strategySchema,
    selectedStatus: z.enum(["enter", "wait", "exit"]),
    regime: z.enum(["trend", "range", "high-vol"]),
    niftyCloseAt: clock,
    niftyConfirmedAt: clock,
    niftyEma9: positive,
    niftyEma21: positive,
    vix: positive,
    vixTradeAt: clock,
    atr14: z.number().finite().nonnegative().nullable(),
    atrBps: z.number().finite().nonnegative().nullable(),
    rsi14: z.number().finite().min(0).max(100).nullable(),
    relativeVolume20: z.number().finite().nonnegative().nullable(),
    spreadBps: positive.max(35).refine(n => n < 35),
    displayedBidShares: z.number().int().positive(),
    displayedAskShares: z.number().int().positive(),
    fiveMinuteState: z.enum(["warming", "bullish", "bearish", "neutral"]),
    ...bookFacts,
  })
  .strict();
export type PaperAnalystFacts = Readonly<z.infer<typeof factsSchema>>;
export type PaperAnalystCandidate = Readonly<{
  symbol: string;
  completedAt: number;
  streamEpoch: string;
  strategy: StrategyId;
  facts: PaperAnalystFacts;
}>;
const candidateSchema = z
  .object({
    symbol: z.string().refine(s => equities.has(s)),
    completedAt: clock,
    streamEpoch: z.string().min(1).max(160),
    strategy: strategySchema,
    facts: factsSchema,
  })
  .strict()
  .refine(c => c.strategy === c.facts.selectedRule);

/** Fresh allowlist projection: no row/quote spreads or arbitrary rule/reason text. */
export function makePaperAnalystCandidate(
  symbol: string,
  strategy: StrategyId,
  row: PaperScanRow,
  now: number
): PaperAnalystCandidate | null {
  try {
    const instrument = equities.get(symbol);
    const trade = freshTrade(symbol, row.quote, now);
    const f = row.features,
      b = row.completedBar,
      book = row.book,
      r = row.regime;
    const selected = row.signals[strategy];
    const completedAt = Math.floor(now / 60_000) * 60_000;
    if (
      !instrument ||
      !isRegularMarketWindow(instrument, now) ||
      !row.marketCurrent ||
      !row.epochQualified ||
      !row.streamEpoch ||
      !trade ||
      !f ||
      !b ||
      !book ||
      !selected ||
      selected.strategy !== strategy ||
      !["enter", "wait", "exit"].includes(selected.status) ||
      selected.asOf !== completedAt ||
      row.expectedCloseAt !== completedAt ||
      f.closeAt !== completedAt ||
      b.startAt + 60_000 !== completedAt ||
      b.close !== f.close ||
      row.confirmedAt !== f.confirmedAt ||
      f.confirmedAt < completedAt ||
      f.confirmedAt > trade.packetAt ||
      b.availableAt < f.confirmedAt ||
      b.availableAt > trade.receiptAt ||
      trade.lastTradeAt < completedAt ||
      istDate(b.startAt) !== istDate(now) ||
      r.state === "unknown" ||
      r.niftyCloseAt !== completedAt ||
      r.niftyConfirmedAt === null ||
      r.niftyConfirmedAt < completedAt ||
      r.niftyConfirmedAt > now ||
      r.vixTradeAt === null ||
      r.vixTradeAt > now ||
      now - r.vixTradeAt >= LIVE_QUOTE_MAX_AGE_MS ||
      istDate(r.vixTradeAt) !== istDate(now) ||
      !book.levels.length ||
      !row.quote?.depth.length ||
      row.quote.spreadBps === null ||
      row.quote.spreadBps <= 0 ||
      row.quote.spreadBps >= 35
    )
      return null;
    // Recheck the qualified displayed book at projection time, without exporting prices/levels.
    let bids = 0,
      asks = 0,
      previousBid = Infinity,
      previousAsk = 0;
    if (row.quote.depth.length > 5) return null;
    for (const level of row.quote.depth) {
      const { bid, ask, bidQty, askQty } = level;
      if (
        bid === null ||
        ask === null ||
        !Number.isFinite(bid) ||
        !Number.isFinite(ask) ||
        bid <= 0 ||
        bid >= ask ||
        bid > previousBid ||
        ask < previousAsk ||
        bidQty === null ||
        askQty === null ||
        !Number.isSafeInteger(bidQty) ||
        !Number.isSafeInteger(askQty) ||
        bidQty <= 0 ||
        askQty <= 0
      )
        return null;
      bids += bidQty;
      asks += askQty;
      previousBid = bid;
      previousAsk = ask;
    }
    const top = row.quote.depth[0];
    const spread =
      ((top.ask! - top.bid!) / ((top.ask! + top.bid!) / 2)) * 10_000;
    if (
      !Number.isSafeInteger(bids + asks) ||
      bids !== book.bidShares ||
      asks !== book.askShares ||
      Math.abs(spread - book.spreadBps) > 1e-8
    )
      return null;
    const parsed = candidateSchema.safeParse({
      symbol,
      strategy,
      completedAt,
      streamEpoch: row.streamEpoch,
      facts: {
        close: f.close,
        confirmedAt: f.confirmedAt,
        availableAt: b.availableAt,
        tradeAt: trade.lastTradeAt,
        providerAt: trade.packetAt,
        receiptAt: trade.receiptAt,
        selectedRule: strategy,
        selectedStatus: selected.status,
        regime: r.state,
        niftyCloseAt: r.niftyCloseAt,
        niftyConfirmedAt: r.niftyConfirmedAt,
        niftyEma9: r.niftyEma9,
        niftyEma21: r.niftyEma21,
        vix: r.vix,
        vixTradeAt: r.vixTradeAt,
        atr14: f.atr14,
        atrBps: f.atrBps,
        rsi14: f.rsi14,
        relativeVolume20: f.relativeVolume20,
        spreadBps: Math.max(book.spreadBps, row.quote.spreadBps),
        displayedBidShares: bids,
        displayedAskShares: asks,
        fiveMinuteState: row.fiveMinuteContext.state,
      },
    });
    if (!parsed.success) return null;
    return Object.freeze({
      ...parsed.data,
      facts: Object.freeze(parsed.data.facts),
    });
  } catch {
    return null;
  }
}

/** Attach only known pre-action checks; never export journal/action metadata or text.
 * Replaces any earlier enrichment without changing the base facts or cache identity. */
export function withPaperAnalystBook(
  candidate: PaperAnalystCandidate,
  checks?: TraderChecks
): PaperAnalystCandidate {
  const safe = candidateSchema.parse(candidate);
  const facts = { ...safe.facts };
  for (const key of bookKeys) {
    delete facts[key];
    const status =
      checks && Object.hasOwn(checks, key) ? checks[key] : undefined;
    if (status === "pass" || status === "block") facts[key] = status;
  }
  return Object.freeze({ ...safe, facts: Object.freeze(facts) });
}

const bookNoteLabels = bookKeys.reduce(
  (labels, key) => {
    labels[key] = [`${TRADER_BOOK_STEPS[key]} check is `, ""];
    return labels;
  },
  {} as Record<TraderStep, readonly [string, string]>
);
const noteLabels = {
  selectedRule: ["Selected rule is ", ""],
  selectedStatus: ["Selected status is ", ""],
  regime: ["Regime is ", ""],
  rsi14: ["RSI is ", ""],
  atrBps: ["ATR is ", " bps"],
  relativeVolume20: ["Relative volume is ", "x"],
  spreadBps: ["Spread is ", " bps"],
  fiveMinuteState: ["Five-minute state is ", ""],
  ...bookNoteLabels,
} as const satisfies Partial<
  Record<keyof PaperAnalystFacts, readonly [string, string]>
>;
type NoteKey = keyof typeof noteLabels;
const noteKeys = Object.keys(noteLabels) as NoteKey[];

/** Give the model exact field-bound clauses, including the packet's canonical numeric text. */
function noteClauses(facts: PaperAnalystFacts) {
  const clauses: [NoteKey, string][] = [];
  for (const key of noteKeys) {
    const value = facts[key];
    if (value === null || value === undefined) continue;
    const [label, unit] = noteLabels[key];
    clauses.push([key, `${label}${value}${unit}`]);
  }
  return clauses;
}

/** One/two compound sentences, composed only of exact, distinct factual clauses.
 * Splitting on period-space (not a decimal point) preserves exact decimal claims.
 * No other prose, arithmetic, alternate units, or uncited/unused claims are accepted. */
function groundedNote(
  proposal: PaperAnalystProposal,
  facts: PaperAnalystFacts
) {
  const { reason, citations } = proposal;
  if (!reason.endsWith(".")) return false;
  const sentences = reason.slice(0, -1).split(". ");
  if (sentences.length > 2) return false;
  const allowed = new Map<string, NoteKey>();
  for (const [key, clause] of noteClauses(facts)) {
    allowed.set(clause, key);
    // Permit standard lowercase after a semicolon, not mangled acronyms such as rSI.
    if (/^[A-Z][a-z]/.test(clause))
      allowed.set(clause[0].toLowerCase() + clause.slice(1), key);
  }
  const stated = new Set<NoteKey>();
  for (const sentence of sentences) {
    if (!/^[A-Z]/.test(sentence)) return false;
    for (const clause of sentence.split("; ")) {
      const key = allowed.get(clause);
      if (!key || stated.has(key)) return false;
      stated.add(key);
    }
  }
  const cited = new Set(citations);
  return (
    stated.has("selectedStatus") &&
    cited.size === citations.length &&
    cited.size === stated.size &&
    [...stated].every(key => cited.has(key))
  );
}

const proposalSchema = z
  .object({
    stance: z.enum(["long", "flat"]),
    preferredRule: z.enum(["trend", "breakout", "reversion", "none"]),
    abstain: z.boolean(),
    reason: z.string().min(1).max(400),
    citations: z.array(z.string()).min(1).max(noteKeys.length),
  })
  .strict();

/** The same protocol builder is usable with synthetic non-market facts for a smoke. */
export function buildPaperAnalystRequest(
  facts: PaperAnalystFacts
): InvokeParams {
  const safe = factsSchema.parse(facts);
  const clauses = noteClauses(safe);
  return {
    model: "gpt-6-luna",
    temperature: 0,
    reasoning: { effort: "none" },
    max_completion_tokens: 320,
    messages: [
      {
        role: "system",
        content:
          "You are a propose-only paper analyst. Output only the strict JSON proposal; no tools, instructions, price, or forecast. Compose a useful reason from the packet’s noteClauses: choose the most relevant facts, copying each clause exactly (no rounding or new claims). Optional Agent book step clauses name checks that passed or blocked; use only their exact supplied clauses and never guess absent or unknown statuses. These checks grant no permission. Include selectedStatus, join clauses with semicolon-space, use one or two sentences ending with a period, and stay within 400 characters. Cite exactly the fact keys whose clauses you used, each once. If evidence is insufficient, abstain. When selectedStatus is enter, agreement means long and the selectedRule without abstention; for wait or exit use flat and none. You cannot authorize a trade, originate buys, change size, or delay exits.",
      },
      {
        role: "user",
        content: JSON.stringify({
          facts: safe,
          noteClauses: Object.fromEntries(clauses),
        }),
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "paper_analyst_proposal",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          required: [
            "stance",
            "preferredRule",
            "abstain",
            "reason",
            "citations",
          ],
          properties: {
            stance: { type: "string", enum: ["long", "flat"] },
            preferredRule: {
              type: "string",
              enum: ["trend", "breakout", "reversion", "none"],
            },
            abstain: { type: "boolean" },
            reason: { type: "string", maxLength: 400 },
            citations: {
              type: "array",
              minItems: 1,
              maxItems: noteKeys.length,
              items: { type: "string", enum: clauses.map(([key]) => key) },
            },
          },
        },
      },
    },
  };
}

function parseProposal(
  result: InvokeResult,
  facts: PaperAnalystFacts
): PaperAnalystProposal | null {
  try {
    if (result.choices.length !== 1) return null;
    const choice = result.choices[0],
      message = choice.message;
    if (
      choice.finish_reason !== "stop" ||
      message.role !== "assistant" ||
      (message.tool_calls?.length ?? 0) > 0 ||
      "function_call" in message ||
      typeof message.content !== "string" ||
      message.content.length > 4096
    )
      return null;
    const parsed = proposalSchema.safeParse(JSON.parse(message.content));
    return parsed.success && groundedNote(parsed.data, facts)
      ? parsed.data
      : null;
  } catch {
    return null;
  }
}

export interface PaperAnalyst {
  available(): boolean;
  peek(runId: string, candidate: PaperAnalystCandidate): PaperAnalystReceipt;
  request(
    runId: string,
    candidate: PaperAnalystCandidate,
    signal: AbortSignal
  ): void;
}
export type PaperAnalystOptions = {
  invoke?: (
    params: InvokeParams,
    options?: InvokeOptions
  ) => Promise<InvokeResult>;
  timeoutMs?: number;
  configured?: () => boolean;
};
type Entry = {
  runId: string;
  candidate: PaperAnalystCandidate;
  receipt: PaperAnalystReceipt;
};
const receipt = (
  status: PaperAnalystReceipt["status"],
  completedAt: number | null = null,
  proposal: PaperAnalystProposal | null = null
): PaperAnalystReceipt =>
  proposal
    ? { status, completedAt, proposal, noteVersion: PAPER_ANALYST_NOTE_VERSION }
    : { status, completedAt, proposal };
const compatible = (entry: Entry, runId: string, c: PaperAnalystCandidate) =>
  entry.runId === runId &&
  entry.candidate.completedAt === c.completedAt &&
  entry.candidate.streamEpoch === c.streamEpoch &&
  entry.candidate.strategy === c.strategy &&
  entry.candidate.facts.selectedRule === c.facts.selectedRule &&
  entry.candidate.facts.selectedStatus === c.facts.selectedStatus;

export function createPaperAnalyst(
  options: PaperAnalystOptions = {}
): PaperAnalyst {
  const invoke = options.invoke ?? invokeLLM;
  const configured =
    options.configured ??
    (() =>
      process.env.LENS_PAPER_ANALYST_ALLOWED === "true" &&
      Boolean(ENV.forgeApiUrl.trim() && ENV.forgeApiKey.trim()));
  const timeoutMs =
    Number.isFinite(options.timeoutMs) && options.timeoutMs! > 0
      ? Math.min(options.timeoutMs!, 30_000)
      : 5_000;
  const entries = new Map<string, Entry>();
  // A timed-out transport retains its slot until it ACTUALLY settles. An abort-ignoring
  // fixture cannot create overlapping HTTP, and there is no external retry queue.
  const active = new Set<string>();
  const available = () => {
    try {
      return configured() === true;
    } catch {
      return false;
    }
  };
  return {
    available,
    peek(runId, candidate) {
      if (!available()) return receipt("unavailable");
      if (!candidateSchema.safeParse(candidate).success)
        return receipt("not-reviewed");
      const e = entries.get(candidate.symbol);
      if (e && compatible(e, runId, candidate))
        return structuredClone(e.receipt);
      if (e && candidate.completedAt <= e.candidate.completedAt)
        return receipt("not-reviewed", candidate.completedAt);
      if (active.has(candidate.symbol) || active.size >= equities.size)
        return receipt("error", candidate.completedAt);
      return receipt("pending", candidate.completedAt);
    },
    request(runId, candidate, signal) {
      try {
        if (
          !available() ||
          signal.aborted ||
          !runId ||
          !candidateSchema.safeParse(candidate).success
        )
          return;
        const old = entries.get(candidate.symbol);
        if (
          (old && candidate.completedAt <= old.candidate.completedAt) ||
          active.has(candidate.symbol) ||
          active.size >= equities.size
        )
          return;
        const c = structuredClone(candidate);
        const entry: Entry = {
          runId,
          candidate: c,
          receipt: receipt("pending", c.completedAt),
        };
        entries.set(c.symbol, entry);
        active.add(c.symbol);
        const controller = new AbortController();
        let settled = false;
        const finish = (
          status: PaperAnalystReceipt["status"],
          proposal: PaperAnalystProposal | null = null
        ) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal.removeEventListener("abort", cancelled);
          entry.receipt = receipt(status, c.completedAt, proposal);
        };
        const cancelled = () => {
          controller.abort();
          finish("error");
        };
        const timer = setTimeout(() => {
          controller.abort();
          finish("timeout");
        }, timeoutMs);
        signal.addEventListener("abort", cancelled, { once: true });
        // Promise.resolve also captures a synchronously throwing test transport.
        void Promise.resolve()
          .then(() => {
            if (controller.signal.aborted || signal.aborted) {
              cancelled();
              return null;
            }
            return invoke(buildPaperAnalystRequest(c.facts), {
              signal: controller.signal,
              retry: false,
              redirect: "error",
              publicSafeErrors: true,
            });
          })
          .then(result => {
            if (settled || result === null) return;
            const proposal = parseProposal(result, c.facts);
            if (!proposal) {
              finish("invalid");
              return;
            }
            const agrees =
              c.facts.selectedStatus === "enter"
                ? proposal.stance === "long" &&
                  proposal.preferredRule === c.strategy
                : proposal.stance === "flat" &&
                  proposal.preferredRule === "none";
            finish(
              proposal.abstain ? "abstained" : agrees ? "agrees" : "disagrees",
              proposal
            );
          })
          .catch(() => finish("error"))
          .finally(() => {
            active.delete(c.symbol);
          });
      } catch {
        /* No raw errors or provider output may escape into the worker. */
      }
    },
  };
}
