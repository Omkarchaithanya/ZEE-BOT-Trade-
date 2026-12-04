import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../db";
import {
  paperAccounts,
  paperEvents,
  type PaperLedgerState,
} from "../../drizzle/schema";
import { INSTRUMENTS, istDate, type Quote } from "../../shared/lensMarket";
import {
  LIVE_QUOTE_MAX_AGE_MS,
  PAPER_MAX_SHARES,
} from "../../shared/lensLimits";
import { SHADOW_COST_PRODUCT } from "../../shared/lensShadow";
import type { TraderCashCost } from "../../shared/traderPlaybook";
import { freshTrade } from "./evidence";
import { CASH_COSTS_VERSION, cashChargeEstimate } from "./cashCosts";
export type { Quote } from "../../shared/lensMarket";

/** Hypothetical only. No broker connection, stop orders or continuous protection.
 * Limits/day-loss are checked on observations (overview and before/after orders),
 * not continuously. The 2% reference stop is a sizing assumption, NOT a stop.
 * Marks use fresh best bid; avgPrice includes estimated entry fees.
 */
export const PAPER_LIMITS = Object.freeze({
  initialCapitalPaise: 10_000_000,
  maxQuoteAgeMs: LIVE_QUOTE_MAX_AGE_MS,
  maxSpreadBps: 35,
  adverseSlippageBps: 5,
  estimatedFeeBps: 15,
  maxSymbolExposureBps: 2_000,
  maxGrossExposureBps: 5_000,
  maxOrderRiskBps: 50,
  referenceStopDistanceBps: 200,
  maxDisplayedParticipationBps: 1_000,
  dailyLossCutoffBps: 200,
});

export type PaperOrderInput = {
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  requestId: string;
};
export const SHADOW_PAPER_LIMITS = Object.freeze({
  maxBankExposureBps: 1_500,
  maxTurnoverBps: 10_000,
  maxOpenRiskBps: 100,
});
const BANKS = new Set(["HDFCBANK", "ICICIBANK", "SBIN"]);
export type ResearchPaperPolicy = {
  turnoverPaise: number;
  chargeDp: boolean;
  dpCharged?: readonly string[];
};
export const DATED_PAPER_DELIVERY = "dated-paper-delivery" as const;
type PaperValuationMode = typeof DATED_PAPER_DELIVERY;
export type PaperEvent = {
  id: string;
  requestId: string;
  at: number;
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  outcome: "filled" | "blocked";
  reason: string;
  price: number | null;
  fee: number | null;
  quoteAt: number | null;
};
export type PaperOverview = {
  valuedAt: number;
  cash: number;
  initialCapital: number;
  equity: number | null;
  realized: number;
  unrealized: number | null;
  paused: boolean;
  dayLossPct: number | null;
  dayLocked: boolean;
  positions: Array<{
    symbol: string;
    quantity: number;
    avgPrice: number;
    mark: number | null;
    markValidUntil: number | null;
    unrealized: number | null;
  }>;
  events: PaperEvent[];
};
type QuoteFor = (symbol: string) => Quote | undefined;
// Only shared allowlisted cash equities; indexes/derivatives cannot pass.
const PAPER_CASH_SYMBOLS = new Set(
  INSTRUMENTS.filter(i => i.kind === "equity" && i.casEligible).map(
    i => i.symbol
  )
);
const positive = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;
const rupees = (p: number) => p / 100;
const ceilBps = (n: number, bps: number) =>
  Number((BigInt(n) * BigInt(bps) + 9999n) / 10000n);
const floorBps = (n: number, bps: number) =>
  Number((BigInt(n) * BigInt(bps)) / 10000n);
export const paperDayKey = istDate;
const dailyLossFloorPaise = (baselinePaise: number) =>
  baselinePaise - ceilBps(baselinePaise, PAPER_LIMITS.dailyLossCutoffBps);

/** Distance to the existing day's loss floor, using the exact fee-adjusted
 * equity from the same observation. The independent entry cap still applies. */
export function remainingPaperLossRoomPaise(
  state: PaperLedgerState,
  equityPaise: number | null
) {
  const baseline = state.dayBaselinePaise;
  if (
    baseline === null ||
    !Number.isSafeInteger(baseline) ||
    baseline <= 0 ||
    equityPaise === null ||
    !Number.isSafeInteger(equityPaise)
  )
    return null;
  if (state.dayLocked || equityPaise <= 0) return 0;
  return Math.max(0, equityPaise - dailyLossFloorPaise(baseline));
}

export function modelUnitPricePaise(
  side: PaperOrderInput["side"],
  sidePrice: number
) {
  return side === "buy"
    ? ceilBps(
        Math.ceil(sidePrice * 100),
        10_000 + PAPER_LIMITS.adverseSlippageBps
      )
    : floorBps(
        Math.floor(sidePrice * 100),
        10_000 - PAPER_LIMITS.adverseSlippageBps
      );
}

/** Budget after allowing for the order's aggregate fee, with conservative integer rounding. */
export function sharesWithinPaperBudget(
  budgetRupees: number,
  ask: number,
  researchAt?: number
) {
  const budget = Math.floor(budgetRupees * 100);
  if (!Number.isSafeInteger(budget) || budget <= 0) return 0;
  if (researchAt !== undefined) {
    const price = modelUnitPricePaise("buy", ask);
    if (!Number.isSafeInteger(price) || price <= 0) return 0;
    let low = 0,
      high = Math.min(PAPER_MAX_SHARES, Math.floor(budget / price));
    while (low < high) {
      const shares = Math.ceil((low + high) / 2);
      const notional = price * shares;
      const charge = cashChargeEstimate(
        notional,
        "buy",
        SHADOW_COST_PRODUCT,
        researchAt
      );
      if (charge && notional + charge.totalPaise <= budget) low = shares;
      else high = shares - 1;
    }
    return low;
  }
  const notionalCap = Number(
    (BigInt(budget) * 10_000n) / BigInt(10_000 + PAPER_LIMITS.estimatedFeeBps)
  );
  const price = modelUnitPricePaise("buy", ask);
  return price > 0 ? Math.floor(notionalCap / price) : 0;
}

export function createPaperFixture(now = Date.now()): PaperLedgerState {
  return {
    cashPaise: PAPER_LIMITS.initialCapitalPaise,
    realizedPaise: 0,
    positions: {},
    paused: false,
    dayKey: paperDayKey(now),
    dayBaselinePaise: null,
    dayLocked: false,
  };
}

export function validatePaperQuote(
  symbol: string,
  quote: Quote | undefined,
  now: number
): string | null {
  if (!quote || quote.symbol !== symbol)
    return "Quote missing or symbol mismatch";
  if (quote.state !== "live") return "Quote is not live";
  if (!freshTrade(symbol, quote, now))
    return "Quote timestamps missing, future or stale, or last price invalid";
  const top = quote.depth?.[0];
  if (
    !top ||
    !positive(top.bid) ||
    !positive(top.ask) ||
    !positive(top.bidQty) ||
    !positive(top.askQty) ||
    !Number.isSafeInteger(top.bidQty) ||
    !Number.isSafeInteger(top.askQty)
  )
    return "Two-sided positive book required";
  if (top.bid >= top.ask) return "Crossed or locked book";
  if (
    !Number.isSafeInteger(Math.ceil(top.ask * 100)) ||
    Math.floor(top.bid * 100) <= 0
  )
    return "Book price out of range";
  const spread = ((top.ask - top.bid) / ((top.ask + top.bid) / 2)) * 10_000;
  if (
    !positive(quote.spreadBps) ||
    quote.spreadBps >= PAPER_LIMITS.maxSpreadBps ||
    spread >= PAPER_LIMITS.maxSpreadBps
  )
    return "Spread must be below 35 bps";
  return null;
}

function valuation(
  state: PaperLedgerState,
  quoteFor: QuoteFor,
  now: number,
  mode?: PaperValuationMode
) {
  let grossPaise = 0;
  let netPaise = 0;
  let costPaise = 0;
  let fullyPriced = true;
  const positions = Object.entries(state.positions).map(([symbol, pos]) => {
    const q = quoteFor(symbol);
    const valid = q && validatePaperQuote(symbol, q, now) === null ? q : null;
    const markPaise = valid ? Math.floor(valid.depth[0].bid! * 100) : null;
    const markValidUntil = valid
      ? Math.min(valid.exchangeAt!, valid.providerAt!, valid.receivedAt!) +
        PAPER_LIMITS.maxQuoteAgeMs
      : null;
    const gross = markPaise === null ? null : markPaise * pos.quantity;
    const proceeds =
      valid && mode
        ? modelUnitPricePaise("sell", valid.depth[0].bid!) * pos.quantity
        : gross;
    const exitCost =
      proceeds !== null && mode
        ? cashChargeEstimate(
            proceeds,
            "sell",
            "delivery",
            now,
            state.dayKey !== istDate(now) ||
              !state.deliveryDpCharged?.includes(symbol)
          )
        : null;
    const value =
      proceeds === null || (mode && !exitCost)
        ? null
        : proceeds - (exitCost?.totalPaise ?? 0);
    if (value === null) fullyPriced = false;
    else netPaise += value;
    if (gross !== null) grossPaise += gross;
    costPaise += pos.costBasisPaise;
    return {
      symbol,
      quantity: pos.quantity,
      avgPrice: pos.costBasisPaise / (pos.quantity * 100),
      mark: markPaise === null ? null : rupees(markPaise),
      markValidUntil,
      unrealized: value === null ? null : rupees(value - pos.costBasisPaise),
    };
  });
  return {
    positions,
    grossPaise,
    equityPaise: fullyPriced ? state.cashPaise + netPaise : null,
    unrealizedPaise: fullyPriced ? netPaise - costPaise : null,
  };
}
function observeDay(
  state: PaperLedgerState,
  equity: number | null,
  now: number
) {
  const key = paperDayKey(now);
  if (state.dayKey !== key) {
    state.dayKey = key;
    state.dayBaselinePaise = null;
    state.dayLocked = false;
    delete state.deliveryDpCharged;
  }
  if (equity === null) return;
  if (state.dayBaselinePaise === null) state.dayBaselinePaise = equity;
  if (
    state.dayBaselinePaise > 0 &&
    equity <= dailyLossFloorPaise(state.dayBaselinePaise)
  )
    state.dayLocked = true;
}

/** Pure evaluator; input state is never mutated. Callers persist state + event atomically. */
export function evaluatePaperOrder(
  original: PaperLedgerState,
  input: PaperOrderInput,
  quoteFor: QuoteFor,
  now = Date.now(),
  id = "fixture",
  researchPolicy?: ResearchPaperPolicy,
  mode?: PaperValuationMode
): { state: PaperLedgerState; event: PaperEvent; cashCost?: TraderCashCost } {
  const state = structuredClone(original);
  // Snapshot each symbol once: a feed update cannot split the risk checks and fill.
  const cache = new Map<string, Quote | undefined>();
  const snapshot: QuoteFor = symbol => {
    if (!cache.has(symbol))
      cache.set(symbol, structuredClone(quoteFor(symbol)));
    return cache.get(symbol);
  };
  const quote = snapshot(input.symbol);
  const event: PaperEvent = {
    id,
    requestId: input.requestId,
    at: now,
    symbol: input.symbol,
    side: input.side,
    quantity: input.quantity,
    outcome: "blocked",
    reason: "",
    price: null,
    fee: null,
    quoteAt: positive(quote?.exchangeAt) ? quote.exchangeAt : null,
  };
  const before = valuation(state, snapshot, now, mode);
  observeDay(state, before.equityPaise, now);
  const block = (reason: string) => {
    event.reason = reason;
    return { state, event };
  };
  if (!PAPER_CASH_SYMBOLS.has(input.symbol))
    return block("Only allowlisted NSE cash equities; indexes disabled");
  if (
    !Number.isSafeInteger(input.quantity) ||
    input.quantity <= 0 ||
    input.quantity > PAPER_MAX_SHARES
  )
    return block("Quantity must be a positive bounded integer");
  if (input.side !== "buy" && input.side !== "sell")
    return block("Invalid side");
  if (state.paused) return block("Paper engine paused: all fills blocked");
  const quoteError = validatePaperQuote(input.symbol, quote, now);
  if (quoteError) return block(quoteError);
  const top = quote!.depth![0];
  const sideSize = input.side === "buy" ? top.askQty! : top.bidQty!;
  if (
    input.quantity >
    Math.floor((sideSize * PAPER_LIMITS.maxDisplayedParticipationBps) / 10_000)
  )
    return block("Exceeds 10% displayed top-of-book side quantity");
  const held = state.positions[input.symbol];
  if (input.side === "sell" && (!held || input.quantity > held.quantity))
    return block("Insufficient shares: short selling disabled");
  const pricePaise = modelUnitPricePaise(
    input.side,
    input.side === "buy" ? top.ask! : top.bid!
  );
  const notional = pricePaise * input.quantity;
  if (pricePaise <= 0 || !Number.isSafeInteger(notional))
    return block("Order notional out of safe range");
  const useDatedFees = Boolean(researchPolicy || mode);
  const chargeDp =
    researchPolicy?.chargeDp ??
    !state.deliveryDpCharged?.includes(input.symbol);
  const fees = useDatedFees
    ? cashChargeEstimate(
        notional,
        input.side,
        SHADOW_COST_PRODUCT,
        now,
        chargeDp
      )
    : undefined;
  if (fees === null)
    return block("No dated delivery charge estimate covers this sample");
  const feePaise =
    fees?.totalPaise ?? ceilBps(notional, PAPER_LIMITS.estimatedFeeBps);
  if (
    !Number.isSafeInteger(notional + feePaise) ||
    !Number.isSafeInteger(state.cashPaise + notional)
  )
    return block("Order accounting out of safe integer range");
  if (input.side === "buy") {
    if (state.dayLocked)
      return block(
        "Daily loss cutoff latched; only risk-reducing exits allowed"
      );
    if (before.equityPaise === null)
      return block("Unknown position marks: cannot add exposure");
    if (notional + feePaise > state.cashPaise)
      return block("Insufficient virtual cash: leverage disabled");
    const bidPaise = Math.floor(top.bid! * 100);
    const modeledExitNotional = mode
      ? modelUnitPricePaise("sell", top.bid!) * input.quantity
      : bidPaise * input.quantity;
    const markCharge = mode
      ? cashChargeEstimate(
          modeledExitNotional,
          "sell",
          "delivery",
          now,
          chargeDp
        )
      : null;
    if (mode && !markCharge)
      return block("No dated modeled liquidation estimate");
    const afterEquity =
      before.equityPaise -
      notional -
      feePaise +
      modeledExitNotional -
      (markCharge?.totalPaise ?? 0);
    if (mode && afterEquity <= 0)
      return block("Insufficient marked virtual equity");
    const symbolExposure = (held?.quantity ?? 0) * bidPaise + notional;
    const grossExposure = before.grossPaise + notional;
    if (
      symbolExposure > floorBps(afterEquity, PAPER_LIMITS.maxSymbolExposureBps)
    )
      return block("20% equity per-symbol cap");
    if (grossExposure > floorBps(afterEquity, PAPER_LIMITS.maxGrossExposureBps))
      return block("50% equity gross exposure cap");
    if (researchPolicy) {
      if (BANKS.has(input.symbol)) {
        const bankNotional = before.positions.reduce(
          (sum, p) =>
            BANKS.has(p.symbol) && p.mark !== null
              ? sum + Math.round(p.mark * 100) * p.quantity
              : sum,
          notional
        );
        if (
          bankNotional >
          floorBps(afterEquity, SHADOW_PAPER_LIMITS.maxBankExposureBps)
        )
          return block("15% equity aggregate bank exposure cap");
      }
      if (
        !Number.isSafeInteger(researchPolicy.turnoverPaise) ||
        researchPolicy.turnoverPaise < 0 ||
        researchPolicy.turnoverPaise + notional >
          floorBps(
            state.dayBaselinePaise ?? afterEquity,
            SHADOW_PAPER_LIMITS.maxTurnoverBps
          )
      )
        return block(
          "Modeled daily turnover cap; reducing risk remains permitted"
        );
    }
    // Reference loss includes hypothetical 2% price distance, both estimated fees,
    // and an extra adverse exit slippage allowance. It is not an automatic stop.
    const refExitNotional =
      notional -
      ceilBps(
        notional,
        PAPER_LIMITS.referenceStopDistanceBps + PAPER_LIMITS.adverseSlippageBps
      );
    const exitFees = useDatedFees
      ? cashChargeEstimate(
          refExitNotional,
          "sell",
          SHADOW_COST_PRODUCT,
          now,
          chargeDp
        )?.totalPaise
      : feePaise;
    if (exitFees === undefined)
      return block("No dated modeled exit charge estimate");
    const modeledRisk =
      ceilBps(
        notional,
        PAPER_LIMITS.referenceStopDistanceBps + PAPER_LIMITS.adverseSlippageBps
      ) +
      feePaise +
      exitFees;
    if (modeledRisk > floorBps(afterEquity, PAPER_LIMITS.maxOrderRiskBps))
      return block(
        "0.5% equity modeled order-risk cap (hypothetical 2% reference stop)"
      );
    if (
      mode &&
      state.dayBaselinePaise !== null &&
      before.equityPaise -
        Math.max(modeledRisk, before.equityPaise - afterEquity) <=
        dailyLossFloorPaise(state.dayBaselinePaise)
    )
      return block("Insufficient modeled headroom above the daily loss cutoff");
    if (researchPolicy) {
      let openRiskPaise = modeledRisk;
      // The after-equity mark already includes the entry cost and bid spread.
      // Stress only incremental deterioration from those observed bid marks here.
      let incrementalStressPaise =
        Math.max(0, bidPaise * input.quantity - refExitNotional) + exitFees;
      for (const mark of before.positions) {
        const basis = state.positions[mark.symbol].costBasisPaise;
        const markedPaise = Math.round(mark.mark! * 100) * mark.quantity;
        const exposure = Math.min(basis, markedPaise);
        const riskDistance = ceilBps(
          exposure,
          PAPER_LIMITS.referenceStopDistanceBps +
            PAPER_LIMITS.adverseSlippageBps
        );
        const referenceExit = exposure - riskDistance;
        const closeCost = cashChargeEstimate(
          referenceExit,
          "sell",
          SHADOW_COST_PRODUCT,
          now,
          !researchPolicy.dpCharged?.includes(mark.symbol)
        );
        if (!closeCost)
          return block("Reference exit charges unavailable for held exposure");
        openRiskPaise += basis - referenceExit + closeCost.totalPaise;
        incrementalStressPaise +=
          markedPaise - referenceExit + closeCost.totalPaise;
      }
      if (
        openRiskPaise >
        floorBps(afterEquity, SHADOW_PAPER_LIMITS.maxOpenRiskBps)
      )
        return block(
          "1% equity aggregate modeled loss budget, not a guaranteed maximum loss"
        );
      const baseline = state.dayBaselinePaise!;
      if (
        afterEquity - incrementalStressPaise <=
        baseline - ceilBps(baseline, PAPER_LIMITS.dailyLossCutoffBps)
      )
        return block(
          "Insufficient modeled headroom above the daily loss cutoff"
        );
    }
    state.cashPaise -= notional + feePaise;
    state.positions[input.symbol] = {
      quantity: (held?.quantity ?? 0) + input.quantity,
      costBasisPaise: (held?.costBasisPaise ?? 0) + notional + feePaise,
    };
  } else {
    // Pro-rata entry cost (including entry fees), rounded against realized P&L.
    const allocatedCost = Number(
      (BigInt(held!.costBasisPaise) * BigInt(input.quantity) +
        BigInt(held!.quantity - 1)) /
        BigInt(held!.quantity)
    );
    state.cashPaise += notional - feePaise;
    state.realizedPaise += notional - feePaise - allocatedCost;
    if (mode && fees?.dpPaise)
      (state.deliveryDpCharged ??= []).push(input.symbol);
    if (held!.quantity === input.quantity) delete state.positions[input.symbol];
    else
      state.positions[input.symbol] = {
        quantity: held!.quantity - input.quantity,
        costBasisPaise: held!.costBasisPaise - allocatedCost,
      };
  }
  observeDay(state, valuation(state, snapshot, now, mode).equityPaise, now);
  return {
    state,
    ...(mode &&
      !researchPolicy &&
      fees && {
        cashCost: {
          version: CASH_COSTS_VERSION,
          effectiveFrom: fees.effectiveFrom,
          reviewedOn: fees.reviewedOn,
          afterReview: fees.afterReview,
          dpCharged: fees.dpPaise > 0,
        },
      }),
    event: {
      ...event,
      outcome: "filled",
      reason: useDatedFees
        ? "Hypothetical book-based fill; dated delivery cost estimate; no protective stop"
        : "Hypothetical market fill; estimated costs; no protective stop",
      price: rupees(pricePaise),
      fee: rupees(feePaise),
    },
  };
}

export function evaluatePaperOverview(
  original: PaperLedgerState,
  quoteFor: QuoteFor,
  now = Date.now(),
  events: PaperEvent[] = [],
  mode?: PaperValuationMode
): {
  state: PaperLedgerState;
  overview: PaperOverview;
  equityPaise: number | null;
} {
  const state = structuredClone(original);
  const marked = valuation(state, quoteFor, now, mode);
  observeDay(state, marked.equityPaise, now);
  return {
    state,
    equityPaise: marked.equityPaise,
    overview: {
      valuedAt: now,
      cash: rupees(state.cashPaise),
      initialCapital: rupees(PAPER_LIMITS.initialCapitalPaise),
      equity: marked.equityPaise === null ? null : rupees(marked.equityPaise),
      realized: rupees(state.realizedPaise),
      unrealized:
        marked.unrealizedPaise === null ? null : rupees(marked.unrealizedPaise),
      paused: state.paused,
      dayLossPct:
        marked.equityPaise === null || !state.dayBaselinePaise
          ? null
          : Math.max(
              0,
              ((state.dayBaselinePaise - marked.equityPaise) /
                state.dayBaselinePaise) *
                100
            ),
      dayLocked: state.dayLocked,
      positions: marked.positions,
      events,
    },
  };
}

function owner(userId: number) {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    throw new Error("Authenticated owner required");
}
async function database() {
  const db = await getDb();
  if (!db)
    throw new Error("Paper database unavailable; no simulation was submitted");
  return db;
}
type Tx = Parameters<
  Parameters<NonNullable<Awaited<ReturnType<typeof getDb>>>["transaction"]>[0]
>[0];
async function lockedAccount(tx: Tx, userId: number, now: number) {
  // The no-op duplicate update and SELECT FOR UPDATE serialize this owner's
  // creation, duplicate-ID lookup, cap checks and write in one transaction.
  await tx
    .insert(paperAccounts)
    .values({ userId, state: createPaperFixture(now) })
    .onDuplicateKeyUpdate({ set: { userId } });
  const [row] = await tx
    .select()
    .from(paperAccounts)
    .where(eq(paperAccounts.userId, userId))
    .for("update");
  if (!row) throw new Error("Paper account unavailable");
  return row.state;
}
function publicEvent(row: typeof paperEvents.$inferSelect): PaperEvent {
  return {
    id: row.id,
    requestId: row.requestId,
    at: row.at,
    symbol: row.symbol,
    side: row.side,
    quantity: row.quantity,
    outcome: row.outcome,
    reason: row.reason,
    price: row.pricePaise === null ? null : rupees(row.pricePaise),
    fee: row.feePaise === null ? null : rupees(row.feePaise),
    quoteAt: row.quoteAt,
  };
}

export async function getPaperTicket(
  userId: number,
  requestId: string
): Promise<PaperEvent | null> {
  owner(userId);
  const db = await database();
  const [row] = await db
    .select()
    .from(paperEvents)
    .where(
      and(eq(paperEvents.userId, userId), eq(paperEvents.requestId, requestId))
    )
    .limit(1);
  return row ? publicEvent(row) : null;
}

export async function submitPaper(
  userId: number,
  input: PaperOrderInput,
  quoteFor: QuoteFor,
  fixedNow?: number,
  mode: "simulate" | "close-unresolved" = "simulate"
): Promise<PaperEvent> {
  owner(userId);
  // Invalid transport shape is rejected before journaling; valid order attempts,
  // including all risk/quote blocks, receive immutable journal entries.
  if (
    !/^[A-Za-z0-9_-]{8,96}$/.test(input.requestId) ||
    typeof input.symbol !== "string" ||
    input.symbol.length > 64 ||
    !Number.isSafeInteger(input.quantity) ||
    (input.side !== "buy" && input.side !== "sell")
  )
    throw new Error("Invalid paper order request");
  const db = await database();
  // NEVER auto-retry an uncertain transaction under a different request ID.
  return db.transaction(async tx => {
    const state = await lockedAccount(tx, userId, fixedNow ?? Date.now());
    const [prior] = await tx
      .select()
      .from(paperEvents)
      .where(
        and(
          eq(paperEvents.userId, userId),
          eq(paperEvents.requestId, input.requestId)
        )
      )
      .limit(1);
    if (prior) {
      if (
        prior.symbol !== input.symbol ||
        prior.side !== input.side ||
        prior.quantity !== input.quantity
      )
        throw new Error("Request ID already used for a different order");
      return publicEvent(prior);
    }
    const now = fixedNow ?? Date.now();
    // A no-fill resolution serializes against any delayed copy of the original request.
    // The existing event always wins; otherwise a blocked event permanently reserves the ID.
    const result =
      mode === "close-unresolved"
        ? {
            state,
            event: {
              ...input,
              id: randomUUID(),
              at: now,
              outcome: "blocked" as const,
              reason: "Unresolved ticket closed by owner without a fill",
              price: null,
              fee: null,
              quoteAt: null,
            },
          }
        : evaluatePaperOrder(state, input, quoteFor, now, randomUUID());
    const e = result.event;
    if (mode === "simulate")
      await tx
        .update(paperAccounts)
        .set({ state: result.state })
        .where(eq(paperAccounts.userId, userId));
    await tx.insert(paperEvents).values({
      ...e,
      userId,
      pricePaise: e.price === null ? null : Math.round(e.price * 100),
      feePaise: e.fee === null ? null : Math.round(e.fee * 100),
    });
    return e;
  });
}
export async function getPaperOverview(
  userId: number,
  quoteFor: QuoteFor,
  fixedNow?: number
): Promise<PaperOverview> {
  owner(userId);
  const db = await database();
  return db.transaction(async tx => {
    const state = await lockedAccount(tx, userId, fixedNow ?? Date.now());
    const events = await tx
      .select()
      .from(paperEvents)
      .where(eq(paperEvents.userId, userId))
      .orderBy(desc(paperEvents.at), desc(paperEvents.id))
      .limit(100);
    const result = evaluatePaperOverview(
      state,
      quoteFor,
      fixedNow ?? Date.now(),
      events.map(publicEvent)
    );
    await tx
      .update(paperAccounts)
      .set({ state: result.state })
      .where(eq(paperAccounts.userId, userId));
    return result.overview;
  });
}
export async function setPaperPaused(
  userId: number,
  paused: boolean
): Promise<{ paused: boolean }> {
  owner(userId);
  if (typeof paused !== "boolean") throw new Error("Paused must be boolean");
  const db = await database();
  return db.transaction(async tx => {
    const state = await lockedAccount(tx, userId, Date.now());
    state.paused = paused;
    await tx
      .update(paperAccounts)
      .set({ state })
      .where(eq(paperAccounts.userId, userId));
    return { paused };
  });
}
