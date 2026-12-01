import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import type { Quote } from "../../shared/lensMarket";
import type { StrategyId } from "../../shared/lensStrategy";
import { buildDesk, hasPrivateFeedAccess } from "./desk";
import { disclosureSource } from "./disclosures";
import { observeFeedProvenance } from "./feed";
import type { ShadowInput } from "./shadowEngine";
import { createShadowRuntime } from "./shadowRuntime";
import { shadowStore } from "./shadowStore";

function recordQuote(q: Quote | undefined): Quote | null {
  if (!q) return null;
  const {
    symbol,
    state,
    price,
    previousClose,
    exchangeAt,
    providerAt,
    receivedAt,
    volume,
    spreadBps,
  } = q;
  return {
    symbol,
    state,
    price,
    previousClose,
    exchangeAt,
    providerAt,
    receivedAt,
    volume,
    spreadBps,
    depth: q.depth.map(({ bid, bidQty, ask, askQty }) => ({
      bid,
      bidQty,
      ask,
      askQty,
    })),
  };
}
function observe(strategy: StrategyId, at: number): ShadowInput {
  const observations = AGENT_UNIVERSE.map(({ symbol, key: instrumentKey }) => {
    const desk = buildDesk(symbol, true, at);
    const signal = desk.signals[strategy];
    const features = desk.evidence.features;
    const provenance = observeFeedProvenance(
      symbol,
      signal.asOf === null ? null : signal.asOf - 60_000,
      at
    );
    return {
      symbol,
      instrumentKey,
      marketState: desk.state,
      quote: recordQuote(desk.quotes.find(q => q.symbol === symbol)),
      signal,
      meanRangeBps: features?.meanRangeBps10 ?? null,
      confirmedAt: features?.confirmedAt ?? null,
      indicators:
        features && provenance.completedBar
          ? {
              ema9: features.ema9,
              ema21: features.ema21,
              rsi14: features.rsi14,
              atrBps: features.atrBps,
              relativeVolume20: features.relativeVolume20,
            }
          : null,
      contiguousBars: desk.eligibility.contiguousCandles,
      ...provenance,
    };
  });
  const { status, attemptedAt, fetchedAt, validUntil, items } =
    disclosureSource.snapshot(at);
  return {
    at,
    observations,
    disclosures: {
      status,
      attemptedAt,
      fetchedAt,
      validUntil,
      items: items.map(
        ({
          id,
          revisionId,
          symbol,
          publishedAt,
          firstSeenAt,
          revisionFirstSeenAt,
        }) => ({
          id,
          revisionId,
          symbol,
          publishedAt,
          firstSeenAt,
          revisionFirstSeenAt,
        })
      ),
    },
  };
}

// Permission has two gates: an explicit server-side approval for retention and an attested start.
export const shadowDesk = createShadowRuntime({
  store: shadowStore,
  ownerAllowed: hasPrivateFeedAccess,
  feedConfigured: () => Boolean(process.env.UPSTOX_ANALYTICS_TOKEN?.trim()),
  capturePermitted: () =>
    process.env.LENS_SHADOW_CAPTURE_ALLOWED?.trim() === "true",
  observe,
  checkFilingSource: disclosureSource.refresh,
  onError: () =>
    console.warn(
      "[NSE Lens] Shadow capture stopped after an uncertain frame. No automatic retry."
    ),
});
