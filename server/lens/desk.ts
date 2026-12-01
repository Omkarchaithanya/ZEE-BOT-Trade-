import { completedCandles, INSTRUMENTS } from "@shared/lensMarket";
import {
  evaluateSignal,
  STRATEGIES,
  type Signal,
  type StrategyId,
} from "@shared/lensStrategy";
import type { AuthenticatedUser } from "../_core/sdk";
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
  now = Date.now(),
  observeContiguous?: (bars: ReturnType<typeof completedCandles>) => void
) {
  const snapshot = deskSnapshot(symbol, privateAccess, now);
  const quote = snapshot.quotes.find(item => item.symbol === snapshot.symbol);
  const completed = completedCandles(snapshot.bars, now);
  // Do not heal a gap in the feed by joining non-adjacent candles.
  let start = completed.length ? completed.length - 1 : 0;
  while (start > 0 && completed[start].ts - completed[start - 1].ts === 60_000)
    start--;
  const contiguous = completed.slice(start);
  const freshCandle = contiguous.at(-1);
  const feedIsUsable = snapshot.state === "live" && quote?.state === "live";
  const isEquity = INSTRUMENTS.some(
    x => x.symbol === symbol && x.kind === "equity"
  );
  if (
    feedIsUsable &&
    isEquity &&
    freshCandle &&
    now - (freshCandle.ts + 60_000) <= 120_000
  )
    observeContiguous?.(contiguous);
  const signals = STRATEGIES.reduce(
    (all, strategy) => {
      if (!isEquity) {
        all[strategy.id] = {
          strategy: strategy.id,
          status: "unavailable",
          rule: "Cash equities only",
          reason:
            "Indices are reference context; stock signals and paper fills are not available for them.",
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
      } else if (!freshCandle || now - (freshCandle.ts + 60_000) > 120_000) {
        all[strategy.id] = {
          strategy: strategy.id,
          status: "warming",
          rule: "Completed candles required",
          reason:
            "Waiting for an up-to-date set of completed one-minute candles from this session.",
          asOf: null,
        };
      } else {
        const evaluated = evaluateSignal(contiguous, strategy.id);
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
    ...snapshot,
    signals,
    eligibility: {
      contiguousCandles: contiguous.length,
      completedCandles: completed.length,
    },
  };
}
