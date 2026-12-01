import { istDate } from "../../shared/lensMarket";

export const CASH_COSTS_VERSION = "upstox-nse-cash/2026-12-01";
export const CASH_COSTS_REVIEWED_ON = "2026-12-01";
export const CASH_COSTS_EARLIEST = "2024-10-01";
export const CASH_COST_SOURCES = [
  "https://upstox.com/brokerage-charges/",
  "https://nsearchives.nseindia.com/content/circulars/FA73061.pdf",
  "https://www.nseindia.in/static/invest/first-time-investor-sebi-turnover-fees-stt-other-levies",
] as const;
export type CashProduct = "intraday" | "delivery";
export type CashCharge = {
  totalPaise: number;
  brokeragePaise: number;
  sttPaise: number;
  stampPaise: number;
  exchangePaise: number;
  ipftPaise: number;
  sebiPaise: number;
  dpPaise: number;
  gstPaise: number;
  effectiveFrom: string;
  reviewedOn: string;
  /** Dates after review use the frozen schedule as a research estimate, not a tariff assertion. */
  afterReview: boolean;
};

// All numerators are paise per crore INR turnover on the specified side. Round
// each modeled fill component upward to paise; actual contract-note aggregation
// and rounding (especially STT), GST base or retail plan may differ.
const RATE_DENOMINATOR = 1_000_000_000n;
const ceiling = (
  amount: bigint,
  rate: number,
  denominator = RATE_DENOMINATOR
) => Number((amount * BigInt(rate) + denominator - 1n) / denominator);

/** Regular-plan estimates. Caller owns delivery DP's once-per-scrip/day treatment. */
export function cashChargeEstimate(
  notionalPaise: number,
  side: "buy" | "sell",
  product: CashProduct,
  timestamp: number,
  chargeDp = true
): CashCharge | null {
  if (
    !Number.isSafeInteger(notionalPaise) ||
    notionalPaise <= 0 ||
    !Number.isSafeInteger(timestamp) ||
    timestamp < Date.UTC(1990, 0, 1) ||
    timestamp >= Date.UTC(2100, 0, 1) ||
    (side !== "buy" && side !== "sell") ||
    (product !== "intraday" && product !== "delivery")
  )
    return null;
  const date = istDate(timestamp);
  if (date < CASH_COSTS_EARLIEST) return null;
  const latest = date >= "2026-03-01";
  const n = BigInt(notionalPaise);
  const delivery = product === "delivery";
  const brokeragePaise = delivery
    ? 2_000
    : Math.min(2_000, ceiling(n, 1, 1000n));
  const sttPaise = delivery
    ? ceiling(n, 1_000_000)
    : side === "sell"
      ? ceiling(n, 250_000)
      : 0;
  const stampPaise =
    side === "buy" ? ceiling(n, delivery ? 150_000 : 30_000) : 0;
  const exchangePaise = ceiling(n, latest ? 30_699 : 29_700);
  const ipftPaise = ceiling(n, latest ? 1 : 1_000);
  const sebiPaise = ceiling(n, 1_000);
  const dpPaise = delivery && side === "sell" && chargeDp ? 2_000 : 0;
  const gstPaise = ceiling(
    BigInt(brokeragePaise + exchangePaise + ipftPaise + dpPaise),
    18,
    100n
  );
  const totalPaise =
    brokeragePaise +
    sttPaise +
    stampPaise +
    exchangePaise +
    ipftPaise +
    sebiPaise +
    dpPaise +
    gstPaise;
  return {
    totalPaise,
    brokeragePaise,
    sttPaise,
    stampPaise,
    exchangePaise,
    ipftPaise,
    sebiPaise,
    dpPaise,
    gstPaise,
    effectiveFrom: latest ? "2026-03-01" : CASH_COSTS_EARLIEST,
    reviewedOn: CASH_COSTS_REVIEWED_ON,
    afterReview: date > CASH_COSTS_REVIEWED_ON,
  };
}
