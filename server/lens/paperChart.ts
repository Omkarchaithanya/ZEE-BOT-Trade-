import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import { isRegularMarketWindow } from "../../shared/lensMarket";
import type { PaperChartEvidence } from "../../shared/lensPaperCockpit";
import { seededEmaV2 } from "../../shared/lensStrategy";
import { freshTrade } from "./evidence";
import { PAPER_LIMITS } from "./paper";
import { qualifiedPaperTail, type PaperScanInput } from "./paperScanner";

/** Only active-epoch analysis evidence is accepted, never retained chart/replay history.
 * No marks, portfolio writes, network or execution dependency belongs in this projection. */
export function projectPaperChart(
  symbol: string,
  input: PaperScanInput | undefined,
  now: number
): PaperChartEvidence {
  const instrument = AGENT_UNIVERSE.find(item => item.symbol === symbol);
  const qualified = qualifiedPaperTail(symbol, input, now);
  const blank = (
    state: PaperChartEvidence["state"],
    detail: string
  ): PaperChartEvidence => ({
    symbol,
    state,
    detail,
    evidenceAt: null,
    validUntil: null,
    bars: [],
    overlays: [],
  });
  if (!instrument)
    return blank("restricted", "Select a supported paper cash equity.");
  if (!isRegularMarketWindow(instrument, now))
    return blank("closed", "The regular NSE cash window is closed.");
  if (!qualified.current) {
    const state = input?.quote?.state;
    return blank(
      state && state !== "live" ? state : "connecting",
      qualified.reason
    );
  }
  const trade = freshTrade(symbol, input?.quote, now)!;
  const bars = qualified.bars.map(bar => ({ ...bar }));
  const closes = bars.map(bar => bar.close);
  return {
    symbol,
    state: "live",
    detail: qualified.reason,
    evidenceAt: Math.min(trade.lastTradeAt, trade.packetAt, trade.receiptAt),
    validUntil: Math.min(
      trade.lastTradeAt + PAPER_LIMITS.maxQuoteAgeMs,
      trade.packetAt + PAPER_LIMITS.maxQuoteAgeMs,
      trade.receiptAt + PAPER_LIMITS.maxQuoteAgeMs,
      (Math.floor(now / 60_000) + 1) * 60_000
    ),
    bars,
    overlays: bars.map((bar, i) => ({
      ts: bar.ts,
      ema9: seededEmaV2(closes.slice(0, i + 1), 9),
      ema21: seededEmaV2(closes.slice(0, i + 1), 21),
      priorHigh20:
        i >= 20 ? Math.max(...bars.slice(i - 20, i).map(b => b.high)) : null,
      priorLow10:
        i >= 10 ? Math.min(...bars.slice(i - 10, i).map(b => b.low)) : null,
    })),
  };
}
