import { INSTRUMENTS } from "@shared/lensMarket";
import {
  evaluateSignal,
  STRATEGIES,
  type Signal,
  type StrategyId,
} from "@shared/lensStrategy";
import type { AuthenticatedUser } from "../_core/sdk";
import { buildEvidence, currentCandleTail, freshTrade } from "./evidence";
import { deskSnapshot } from "./feed";

export const DEFAULT_SYMBOL = "RELIANCE";
export const symbolExists = (symbol: string) =>
  INSTRUMENTS.some(item => item.symbol === symbol);

export function hasPrivateFeedAccess(
  user: AuthenticatedUser | null | undefined
): boolean {
  const owner = process.env.LENS_OWNER_EMAIL?.trim().toLowerCase();
  return Boolean(
    user && !user.isCron && owner && user.email?.trim().toLowerCase() === owner
  );
}

export function buildDesk(
  symbol: string,
  privateAccess: boolean,
  now = Date.now()
) {
  const snapshot = deskSnapshot(symbol, privateAccess, now);
  const instrument = INSTRUMENTS.find(item => item.symbol === snapshot.symbol);
  const quote = snapshot.quotes.find(item => item.symbol === snapshot.symbol);
  const { eligibleBars, ...clientSnapshot } = snapshot;
  const feedIsUsable =
    snapshot.state === "live" && freshTrade(symbol, quote, now) !== null;
  const { completed, current, validUntil } = currentCandleTail(
    feedIsUsable && instrument?.kind === "equity" ? eligibleBars : [],
    now
  );
  const signals = STRATEGIES.reduce(
    (all, strategy) => {
      if (instrument?.kind !== "equity") {
        all[strategy.id] = {
          strategy: strategy.id,
          status: "unavailable",
          rule: "Cash equities only",
          reason:
            "Indices are reference context; stock signals and order routing are not available for them.",
          asOf: null,
        };
      } else if (!feedIsUsable) {
        all[strategy.id] = {
          strategy: strategy.id,
          status: "unavailable",
          rule: "Fresh feed required",
          reason:
            "The live NSE quote could not be verified. No current signal is published.",
          asOf: null,
        };
      } else if (!current.length) {
        all[strategy.id] = {
          strategy: strategy.id,
          status: "warming",
          rule: "Completed candles required",
          reason:
            "Waiting for current completed one-minute candles verified on the active stream. Retained chart data cannot replace them.",
          asOf: null,
        };
      } else {
        const evaluated = evaluateSignal(current, strategy.id);
        all[strategy.id] = {
          ...evaluated,
          asOf: evaluated.asOf === null ? null : evaluated.asOf + 60_000,
        };
      }
      return all;
    },
    {} as Record<StrategyId, Signal>
  );
  return {
    ...clientSnapshot,
    signals,
    evidence: buildEvidence(snapshot, instrument, signals, current),
    eligibility: {
      contiguousCandles: current.length,
      completedCandles: completed.length,
      signalValidUntil: validUntil,
    },
  };
}
