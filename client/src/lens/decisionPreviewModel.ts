import type { EvidenceSummary, TradeEvidence } from "@shared/lensEvidence";
import {
  INSTRUMENTS,
  isRegularMarketWindow,
  type MarketState,
} from "@shared/lensMarket";
import type { Signal, StrategyId } from "@shared/lensStrategy";
import { LIVE_AGENT_CAPS } from "@shared/liveExecution";
import { stateName } from "./format";

export type PreviewAccess = "owner" | "signed-out" | "locked";
export type PreviewMarket = {
  symbol: string;
  state: MarketState;
  detail: string;
  evidence: EvidenceSummary | undefined;
  now: number;
  signalValidUntil: number | null;
};

type DisplayBook = { askPaise: number; bidPaise: number; spreadBps: number };
type RuleObservation = {
  status: Signal["status"];
  reason: string;
  close: number;
  closeAt: number;
  sampleBars: number;
};
type Withheld = { kind: "withheld"; label: string; reason: string };
type Observation =
  | Withheld
  | {
      kind: "observed";
      source: string;
      trade: TradeEvidence;
      price: number;
      book: DisplayBook | null;
      signal: RuleObservation | null;
    };

// Use a strict observation window in this panel. It is not the dispatch fence:
// there is no broker tick, snapshot, inventory, run or account input here.
const PREVIEW_TRADE_AGE_MS = 5_000;
const positiveWhole = (at: number | null | undefined): at is number =>
  typeof at === "number" && Number.isSafeInteger(at) && at > 0;
const toPaise = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  const paise = Math.round(value * 100);
  return positiveWhole(paise) && Math.abs(value * 100 - paise) < 1e-6
    ? paise
    : null;
};

export function readPreviewMarket(
  market: PreviewMarket,
  access: PreviewAccess,
  strategy: StrategyId
): Observation {
  const withheld = (label: string, reason: string): Withheld => ({
    kind: "withheld",
    label,
    reason,
  });
  if (access === "signed-out")
    return withheld(
      "Owner sign-in required",
      "Live prices and signals are private. You can still inspect any fixed rule below."
    );
  if (access !== "owner")
    return withheld(
      "Owner access not verified",
      "No current owner-matched market evidence is visible."
    );
  if (market.state !== "live")
    return withheld(stateName[market.state], market.detail);

  const { symbol, evidence: e, now, signalValidUntil } = market;
  const instrument = INSTRUMENTS.find(
    item => item.symbol === symbol && item.kind === "equity" && item.casEligible
  );
  const trade = e?.trade;
  if (
    !instrument ||
    !Number.isFinite(now) ||
    now <= 0 ||
    !isRegularMarketWindow(instrument, now)
  )
    return withheld(
      "Outside the cash session",
      "A current observation requires an allowlisted stock in the regular NSE cash session."
    );
  if (
    e?.symbol !== symbol ||
    e.venue !== "NSE" ||
    e.currency !== "INR" ||
    e.state !== "live" ||
    e.price === null ||
    !Number.isFinite(e.price) ||
    e.price <= 0 ||
    !positiveWhole(e.validUntil) ||
    now >= e.validUntil ||
    !trade ||
    ![trade.lastTradeAt, trade.packetAt, trade.receiptAt].every(
      at => positiveWhole(at) && at <= now && now - at < PREVIEW_TRADE_AGE_MS
    ) ||
    trade.lastTradeAt > trade.packetAt ||
    trade.packetAt > trade.receiptAt
  )
    return withheld(
      "Fresh trade required",
      "This preview withholds observations without current, verified provider trade and packet clocks. No retained data is substituted."
    );

  const top = e.book?.levels[0];
  const askPaise = toPaise(top?.ask);
  const bidPaise = toPaise(top?.bid);
  const spreadBps = e.book?.spreadBps;
  const book =
    askPaise !== null &&
    bidPaise !== null &&
    askPaise >= bidPaise &&
    positiveWhole(top?.askQty) &&
    positiveWhole(top?.bidQty) &&
    typeof spreadBps === "number" &&
    Number.isFinite(spreadBps) &&
    spreadBps >= 0
      ? { askPaise, bidPaise, spreadBps }
      : null;
  const signal = e.signals?.[strategy];
  const features = e.features;
  const currentSignal: RuleObservation | null =
    signal?.strategy === strategy &&
    features &&
    positiveWhole(features.closeAt) &&
    positiveWhole(features.confirmedAt) &&
    positiveWhole(features.sampleBars) &&
    Number.isFinite(features.close) &&
    features.close > 0 &&
    signal.asOf === features.closeAt &&
    features.closeAt <= features.confirmedAt &&
    features.closeAt <= trade.lastTradeAt &&
    features.confirmedAt <= trade.packetAt &&
    positiveWhole(signalValidUntil) &&
    now < signalValidUntil
      ? {
          status: signal.status,
          reason: signal.reason,
          close: features.close,
          closeAt: features.closeAt,
          sampleBars: features.sampleBars,
        }
      : null;
  return {
    kind: "observed",
    source: e.source,
    trade,
    price: e.price,
    book,
    signal: currentSignal,
  };
}

const validCap = (rupees: number | null): rupees is number =>
  positiveWhole(rupees) && rupees <= LIVE_AGENT_CAPS.maxOrderRupees;

export function readPreviewCap(cap: string): number | null {
  const rupees = Number(cap);
  return validCap(rupees) ? rupees : null;
}

/** Upper bound from notional and the pilot share cap only, never an order size. */
export function capOnlyQuantity(
  cap: number | null,
  askPaise: number | null
): number | null {
  if (!validCap(cap) || !positiveWhole(askPaise)) return null;
  return Math.min(
    LIVE_AGENT_CAPS.maxQuantity,
    Math.floor((cap * 100) / askPaise)
  );
}
