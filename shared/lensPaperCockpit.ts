import type { BrokerCandle, MarketState } from "./lensMarket";
import type { StrategyId } from "./lensStrategy";

export type PaperRuleState = "enter" | "wait" | "warming" | "blocked";
export type PaperRuleStates = Record<StrategyId, PaperRuleState>;
export type PaperOverlayPoint = {
  ts: number;
  ema9: number | null;
  ema21: number | null;
  priorHigh20: number | null;
  priorLow10: number | null;
};
export type PaperChartEvidence = {
  symbol: string;
  state: MarketState;
  detail: string;
  evidenceAt: number | null;
  validUntil: number | null;
  bars: BrokerCandle[];
  overlays: PaperOverlayPoint[];
};
export type PaperEquitySample = { sequence: number; equity: number };
