import { z } from "zod";
import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import type {
  PaperAnalystProposal,
  PaperAnalystReceipt,
} from "../../shared/lensAnalyst";
import { isRegularMarketWindow, istDate } from "../../shared/lensMarket";
import type { StrategyId } from "../../shared/lensStrategy";
import { LIVE_QUOTE_MAX_AGE_MS } from "../../shared/lensLimits";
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

const reasons = {
  enter: "The selected rule indicates entry.",
  wait: "The selected rule indicates waiting.",
  exit: "The selected rule indicates exit.",
  abstain: "Abstaining on the supplied evidence.",
} as const;
const proposalSchema = z
  .object({
    stance: z.enum(["long", "flat"]),
    preferredRule: z.enum(["trend", "breakout", "reversion", "none"]),
    abstain: z.boolean(),
    reason: z.string().min(1).max(280),
    citations: z.array(z.string()).min(1).max(24),
  })
  .strict();

/** The same protocol builder is usable with synthetic non-market facts for a smoke. */
export function buildPaperAnalystRequest(
  facts: PaperAnalystFacts
): InvokeParams {
  const safe = factsSchema.parse(facts);
  const citations = Object.entries(safe)
    .filter(([, value]) => value !== null)
    .map(([key]) => key);
  const permittedReasons = [reasons[safe.selectedStatus], reasons.abstain];
  return {
    model: "gpt-6-luna",
    temperature: 0,
    reasoning: { effort: "none" },
    max_completion_tokens: 320,
    messages: [
      {
        role: "system",
        content:
          "You are not a broker; you cannot order. Propose only, with no tools or functions. If evidence is insufficient, abstain. Do not compute new prices. Quote only fields present in the packet; never output a number not in the packet. Output only the strict JSON proposal. Reason must be an exact permittedReason, with no numerical or URL claims. Citations are present fact keys; always cite selectedStatus. Entry agreement requires long and the selectedRule without abstention; waiting and exit agreement require flat and none. You cannot authorize a trade.",
      },
      {
        role: "user",
        content: JSON.stringify({ facts: safe, permittedReasons }),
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
            reason: { type: "string", enum: permittedReasons, maxLength: 280 },
            citations: {
              type: "array",
              minItems: 1,
              maxItems: 24,
              items: { type: "string", enum: citations },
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
    if (!parsed.success) return null;
    const p = parsed.data;
    if (
      p.reason !== reasons[facts.selectedStatus] &&
      p.reason !== reasons.abstain
    )
      return null;
    if (
      (p.reason === reasons.abstain) !== p.abstain ||
      !p.citations.includes("selectedStatus") ||
      new Set(p.citations).size !== p.citations.length ||
      p.citations.some(
        key =>
          !Object.hasOwn(facts, key) ||
          facts[key as keyof PaperAnalystFacts] === null
      )
    )
      return null;
    return p;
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
): PaperAnalystReceipt => ({ status, completedAt, proposal });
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
