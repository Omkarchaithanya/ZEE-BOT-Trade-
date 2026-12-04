import { PAPER_MAX_SHARES } from "../../shared/lensLimits";
import type { TraderEntrySizing } from "../../shared/traderPlaybook";

/** Sizing is a server-only, hypothetical upper bound, not a stop order. Existing
 * ledger approval is still required after this ceiling. */
export function sizeTraderEntry(input: {
  capPaise: number;
  dailyRoomPaise: number;
  close: number;
  invalidation: number;
  costPerShare: number;
  depthShares: number;
  notionalShares: number;
}): TraderEntrySizing | null {
  const {
    capPaise,
    dailyRoomPaise,
    close,
    invalidation,
    costPerShare,
    depthShares,
    notionalShares,
  } = input;
  if (
    ![capPaise, dailyRoomPaise, depthShares, notionalShares].every(
      value => Number.isSafeInteger(value) && value >= 0
    ) ||
    ![close, invalidation, costPerShare].every(
      value => Number.isFinite(value) && value > 0
    ) ||
    invalidation >= close
  )
    return null;
  const budgetPaise = Math.min(capPaise, dailyRoomPaise);
  // Round the distance up; the cost was already constructed as integer paise
  // by the dated-fee/slippage calculator, then serialized in rupees for the UI.
  const distancePaise = Math.ceil((close - invalidation) * 100);
  const costPerSharePaise = Math.round(costPerShare * 100);
  const perShare = distancePaise + costPerSharePaise;
  if (
    distancePaise < 1 ||
    costPerSharePaise < 1 ||
    !Number.isSafeInteger(perShare)
  )
    return null;
  const affordable = Number(BigInt(budgetPaise) / BigInt(perShare));
  return {
    budgetPaise,
    distancePaise,
    costPerSharePaise,
    shares: Math.min(affordable, depthShares, notionalShares, PAPER_MAX_SHARES),
  };
}
