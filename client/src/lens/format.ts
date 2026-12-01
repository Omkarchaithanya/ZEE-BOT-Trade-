import type { MarketState, Quote } from "@shared/lensMarket";

export const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const whole = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 0,
});
export const decimal = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const shortTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
  hour12: false,
});
export const clockTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "Asia/Kolkata",
  hour12: false,
});
export const dayTime = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "Asia/Kolkata",
  hour12: false,
});

export const stateName: Record<MarketState, string> = {
  unconfigured: "Not connected",
  connecting: "Awaiting feed",
  live: "Live feed",
  stale: "Stale data",
  closed: "Market closed",
  disconnected: "Feed disconnected",
  restricted: "Private feed",
};
export const percent = (n: number | null | undefined) =>
  n == null ? "—" : `${n > 0 ? "+" : ""}${decimal.format(n)}%`;
export const money = (n: number | null | undefined) =>
  n == null ? "—" : inr.format(n);
export const price = (n: number | null | undefined) =>
  n == null ? "—" : decimal.format(n);
export const shares = (n: number | null | undefined) =>
  n == null ? "—" : whole.format(n);
export const changeFor = (quote: Quote | undefined) =>
  quote?.state === "live" &&
  quote.price !== null &&
  quote.previousClose !== null &&
  quote.previousClose > 0
    ? (quote.price / quote.previousClose - 1) * 100
    : null;
