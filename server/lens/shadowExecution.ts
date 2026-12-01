import type { AgentLedgerState } from "../../drizzle/schema";
import type { AgentInputMode } from "../../shared/lensDisclosures";
import { type Quote } from "../../shared/lensMarket";
import {
  SHADOW_COST_PRODUCT,
  SHADOW_INTENT_TIMEOUT_MS,
  SHADOW_PRICE_BOUND_BPS,
  SHADOW_WIND_DOWN_MS,
  type ShadowFillReceipt,
  type ShadowIntentReceipt,
  type ShadowObservation,
} from "../../shared/lensShadow";
import { createAgentState, scanAgent } from "./agentEngine";
import { cashChargeEstimate } from "./cashCosts";
import {
  reviewEntryContext,
  type DisclosurePolicyInput,
} from "./disclosureGate";
import { observedExitTrigger } from "./executionAudit";
import {
  evaluatePaperOrder,
  evaluatePaperOverview,
  modelUnitPricePaise,
  PAPER_LIMITS,
  validatePaperQuote,
} from "./paper";

export type ResearchIntent = {
  symbol: string;
  side: "buy" | "sell";
  shares: number;
  at: number;
  deadline: number;
  providerAt: number;
  streamEpoch: string;
  boundPaise: number;
  pairedFiling: boolean;
};
export type ResearchPath = {
  agent: AgentLedgerState;
  working: ResearchIntent | null;
  turnoverPaise: number;
  dpCharged: string[];
  feesPaise: number;
  plannedEntries: number;
  buys: number;
  sells: number;
  partials: number;
  missed: number;
  blocked: number;
  peakEquity: number | null;
  maxDrawdownPct: number | null;
  unpricedScans: number;
};

export function createResearchPath(
  run: {
    id: string;
    startedAt: number;
    expiresAt: number;
    strategy: NonNullable<AgentLedgerState["run"]>["strategy"];
  },
  mode: AgentInputMode
): ResearchPath {
  return {
    agent: {
      ...createAgentState(run.startedAt),
      run: {
        id: run.id,
        strategy: run.strategy,
        inputMode: mode,
        startedAt: run.startedAt,
        expiresAt: run.expiresAt,
        heartbeatAt: run.startedAt,
        runtimeId: "recorded-shadow",
      },
    },
    working: null,
    turnoverPaise: 0,
    dpCharged: [],
    feesPaise: 0,
    plannedEntries: 0,
    buys: 0,
    sells: 0,
    partials: 0,
    missed: 0,
    blocked: 0,
    peakEquity: null,
    maxDrawdownPct: null,
    unpricedScans: 0,
  };
}

function unsettledRisk(
  path: ResearchPath,
  quoteFor: (symbol: string) => Quote | undefined,
  now: number
) {
  return Object.entries(path.agent.book.positions).some(
    ([symbol, position]) => {
      if (path.agent.pendingExits[symbol] !== undefined) return true;
      const quote = quoteFor(symbol);
      if (validatePaperQuote(symbol, quote, now) !== null) return true;
      return observedExitTrigger(position, quote!.depth[0].bid!) !== null;
    }
  );
}

export function hasRecordedCandle(view: ShadowObservation, at: number) {
  const { completedBar: bar, signal, confirmedAt, quote, streamEpoch } = view;
  return Boolean(
    bar &&
      streamEpoch &&
      signal.asOf !== null &&
      signal.asOf === bar.startAt + 60_000 &&
      confirmedAt !== null &&
      confirmedAt >= signal.asOf &&
      confirmedAt <= bar.availableAt &&
      quote?.receivedAt != null &&
      bar.availableAt <= quote.receivedAt &&
      quote.receivedAt <= at
  );
}

/** No accounts or order endpoints. Exposure in each simulation is serialized by one virtual intent. */
export function advanceResearchPath(
  previous: ResearchPath,
  observed: ReadonlyMap<string, ShadowObservation>,
  at: number,
  disclosures: DisclosurePolicyInput,
  mode: AgentInputMode
) {
  const path = structuredClone(previous);
  const quoteFor = (symbol: string) => {
    const view = observed.get(symbol);
    return view?.streamEpoch ? (view.quote ?? undefined) : undefined;
  };
  const current = path.working;
  let fill: ShadowFillReceipt | null = null;
  let realizedChange: number | null = null;
  let pairedBuy = false;
  function miss(intent: ResearchIntent, reason: string) {
    fill = {
      mode,
      symbol: intent.symbol,
      side: intent.side,
      requested: intent.shares,
      shares: 0,
      at,
      intentAt: intent.at,
      outcome: "missed",
      price: null,
      fee: null,
      charges: null,
      spreadCost: null,
      slippageCost: null,
      reason,
    };
    path.missed++;
    path.working = null;
  }
  if (current) {
    const observation = observed.get(current.symbol);
    const quote = quoteFor(current.symbol);
    const top = quote?.depth[0];
    const initialDue = path.agent.run!.expiresAt - SHADOW_WIND_DOWN_MS;
    if (at >= current.deadline)
      miss(
        current,
        "No qualifying later book arrived before the virtual intent expired."
      );
    else if (observation?.streamEpoch !== current.streamEpoch)
      miss(
        current,
        "The sampled stream or market phase changed. This intent was not carried across the gap."
      );
    else if (
      current.side === "buy" &&
      (at >= initialDue || unsettledRisk(path, quoteFor, at))
    )
      miss(current, "New-risk permission changed before the modeled fill.");
    else if (
      current.side === "buy" &&
      reviewEntryContext(mode, current.symbol, at, disclosures).block
    )
      miss(current, "The filing policy was not clear at the later sample.");
    else if (
      top &&
      quote?.providerAt != null &&
      quote.providerAt > Math.max(current.providerAt, current.at) &&
      quote.receivedAt != null &&
      quote.receivedAt > current.at &&
      validatePaperQuote(current.symbol, quote, at) === null
    ) {
      const sidePrice = current.side === "buy" ? top.ask! : top.bid!;
      const estimate = modelUnitPricePaise(current.side, sidePrice);
      const inside =
        current.side === "buy"
          ? estimate <= current.boundPaise
          : estimate >= current.boundPaise;
      if (inside) {
        const visible = current.side === "buy" ? top.askQty! : top.bidQty!;
        const participation = Number(
          (BigInt(visible) *
            BigInt(PAPER_LIMITS.maxDisplayedParticipationBps)) /
            10_000n
        );
        const shares = Math.min(current.shares, participation);
        if (shares > 0) {
          const chargeDp = !path.dpCharged.includes(current.symbol);
          const result = evaluatePaperOrder(
            path.agent.book,
            {
              symbol: current.symbol,
              side: current.side,
              quantity: shares,
              requestId: "isolated-shadow-model",
            },
            quoteFor,
            at,
            undefined,
            {
              turnoverPaise: path.turnoverPaise,
              chargeDp,
              dpCharged: path.dpCharged,
            }
          );
          if (result.event.outcome === "blocked")
            miss(current, result.event.reason);
          else {
            const fee = result.event.fee!;
            const price = result.event.price!;
            const charges = cashChargeEstimate(
              estimate * shares,
              current.side,
              SHADOW_COST_PRODUCT,
              at,
              chargeDp
            );
            if (!charges || charges.totalPaise !== Math.round(fee * 100))
              throw new Error("Inconsistent shadow cost totals");
            const midpoint = top.bid! + (top.ask! - top.bid!) / 2;
            realizedChange =
              result.state.realizedPaise - path.agent.book.realizedPaise;
            path.agent.book = result.state;
            path.turnoverPaise += Math.round(price * 100) * shares;
            path.feesPaise += Math.round(fee * 100);
            path.working = null; // A displayed slice does not guarantee the remainder.
            if (current.side === "buy") {
              path.buys++;
              pairedBuy = current.pairedFiling;
              path.agent.portfolioStrategy = path.agent.run!.strategy;
            } else {
              path.sells++;
              if (!path.dpCharged.includes(current.symbol))
                path.dpCharged.push(current.symbol);
              if (!path.agent.book.positions[current.symbol])
                delete path.agent.pendingExits[current.symbol];
            }
            if (shares < current.shares) path.partials++;
            fill = {
              mode,
              symbol: current.symbol,
              side: current.side,
              requested: current.shares,
              shares,
              at,
              intentAt: current.at,
              outcome: shares < current.shares ? "partial" : "modeled",
              price,
              fee,
              charges,
              spreadCost: Math.abs(sidePrice - midpoint) * shares,
              slippageCost: Math.abs(price - sidePrice) * shares,
              reason:
                shares < current.shares
                  ? "Modeled against the later displayed side; unfilled remainder was not assumed."
                  : "Modeled against a later qualified displayed book. An actual execution was not observed.",
            };
          }
        }
      }
    }
  }

  path.agent.journal = [];
  path.agent = scanAgent(
    path.agent,
    new Map(
      [...observed].map(([symbol, view]) => [
        symbol,
        {
          quote:
            view.streamEpoch || view.quote?.state !== "live"
              ? (view.quote ?? undefined)
              : undefined,
          signal: hasRecordedCandle(view, at)
            ? view.signal
            : { ...view.signal, asOf: null },
          meanRangeBps: view.meanRangeBps,
          confirmedAt: view.confirmedAt,
        },
      ])
    ),
    at,
    disclosures,
    {
      turnoverPaise: path.turnoverPaise,
      dpCharged: path.dpCharged,
      working: path.working !== null,
      reducingRisk: unsettledRisk(path, quoteFor, at),
    }
  );
  const decisions = path.agent.decisions;
  const newlyReviewed = decisions.filter(row => row.at === at);
  path.blocked += newlyReviewed.filter(row => row.action === "blocked").length;
  let intent: ShadowIntentReceipt | null = null;
  const candidate = newlyReviewed.find(
    row => row.action === "intent" && row.side !== null && row.quantity !== null
  );
  if (candidate) {
    const observation = observed.get(candidate.symbol)!;
    const side = candidate.side!;
    const quote = observation.quote!;
    const top = quote.depth[0];
    if (observation.streamEpoch && quote.providerAt !== null) {
      const modeledPrice = modelUnitPricePaise(
        side,
        side === "buy" ? top.ask! : top.bid!
      );
      const pad = Number(
        (BigInt(modeledPrice) * BigInt(SHADOW_PRICE_BOUND_BPS)) / 10_000n
      );
      const until = Math.min(
        at + SHADOW_INTENT_TIMEOUT_MS,
        path.agent.run!.expiresAt
      );
      path.working = {
        symbol: candidate.symbol,
        side,
        shares: candidate.quantity!,
        at,
        deadline: until,
        providerAt: quote.providerAt,
        streamEpoch: observation.streamEpoch,
        boundPaise: side === "buy" ? modeledPrice + pad : modeledPrice - pad,
        pairedFiling: false,
      };
      if (side === "buy") path.plannedEntries++;
      intent = {
        mode,
        symbol: candidate.symbol,
        side,
        shares: candidate.quantity!,
        at,
        deadline: until,
        priceBound: path.working.boundPaise / 100,
        disposition: "queued",
      };
    }
  }
  path.agent.journal = [];
  const { overview } = evaluatePaperOverview(path.agent.book, quoteFor, at);
  if (overview.equity === null) path.unpricedScans++;
  else {
    path.peakEquity = Math.max(
      path.peakEquity ?? overview.initialCapital,
      overview.equity
    );
    path.maxDrawdownPct = Math.max(
      path.maxDrawdownPct ?? 0,
      ((path.peakEquity - overview.equity) / path.peakEquity) * 100
    );
  }
  return {
    path,
    decisions,
    intent,
    fill: fill as ShadowFillReceipt | null,
    overview,
    realizedChange,
    pairedBuy,
  };
}
