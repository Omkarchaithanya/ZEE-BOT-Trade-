export const LIVE_QUOTE_MAX_AGE_MS = 15_000;
export const PAPER_MAX_SHARES = 100_000;

export const HISTORY_LIMITS = Object.freeze({
  csvBytes: 2_000_000,
  minRows: 60,
  maxRows: 20_000,
  maxCostBps: 500,
  minHoldoutPct: 10,
  maxHoldoutPct: 50,
  defaultHoldoutPct: 30,
});
