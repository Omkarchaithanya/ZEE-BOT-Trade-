import { z } from "zod";

export const ALGO_INDICATORS = [
  "CLOSE",
  "OPEN",
  "HIGH",
  "LOW",
  "VOLUME",
  "EMA",
  "SMA",
  "RSI",
  "MACD_LINE",
  "MACD_SIGNAL",
  "MACD_HIST",
  "BB_UPPER",
  "BB_MIDDLE",
  "BB_LOWER",
  "BB_WIDTH_PCT",
  "ATR",
  "ATR_PCT",
  "ADX",
  "VWAP",
  "SUPERTREND",
  "DONCHIAN_HIGH",
  "DONCHIAN_LOW",
  "RVOL",
  "OB_BULL_ZONE",
  "OB_BEAR_ZONE",
  "ORB_HIGH",
  "ORB_LOW",
  "CONST",
] as const;

export type AlgoIndicatorType = (typeof ALGO_INDICATORS)[number];

export const ALGO_OPERATORS = [
  "GT",
  "GTE",
  "LT",
  "LTE",
  "CROSSES_ABOVE",
  "CROSSES_BELOW",
] as const;

export type AlgoOperator = (typeof ALGO_OPERATORS)[number];

export const algoOperandSchema = z.object({
  indicator: z.enum(ALGO_INDICATORS),
  period: z.number().int().min(1).max(300).optional(),
  param2: z.number().min(0.1).max(20).optional(),
  value: z.number().finite().optional(),
});

export type AlgoOperand = z.infer<typeof algoOperandSchema>;

export const algoConditionSchema = z.object({
  left: algoOperandSchema,
  op: z.enum(ALGO_OPERATORS),
  right: algoOperandSchema,
});

export type AlgoCondition = z.infer<typeof algoConditionSchema>;

export const algoRuleGroupSchema = z.object({
  mode: z.enum(["ALL", "ANY"]).default("ALL"),
  conditions: z.array(algoConditionSchema).min(1).max(10),
});

export type AlgoRuleGroup = z.infer<typeof algoRuleGroupSchema>;

export const algoRiskConfigSchema = z.object({
  initialCapital: z.number().min(10000).max(1_000_000_000).default(1_000_000),
  positionSizePct: z.number().min(5).max(100).default(100),
  stopLossType: z.enum(["ATR", "PERCENT", "NONE"]).default("ATR"),
  stopLossValue: z.number().min(0.1).max(50).default(1.5),
  takeProfitType: z.enum(["RR", "PERCENT", "NONE"]).default("RR"),
  takeProfitValue: z.number().min(0.2).max(50).default(2.5),
  trailingStopAtr: z.number().min(0).max(20).default(0),
  maxHoldBars: z.number().int().min(0).max(500).default(0),
  costModel: z
    .enum([
      "INDIA_NSE_INTRADAY",
      "INDIA_NSE_DELIVERY",
      "ZERO_COST",
      "CUSTOM_BPS",
    ])
    .default("INDIA_NSE_INTRADAY"),
  customRoundTripBps: z.number().min(0).max(200).default(5),
  slippageBps: z.number().min(0).max(100).default(3),
});

export type AlgoRiskConfig = z.infer<typeof algoRiskConfigSchema>;

export const algoStrategySpecSchema = z.object({
  id: z.string().min(2).max(80),
  name: z.string().min(2).max(120),
  author: z.string().min(1).max(80).default("Custom Trader"),
  category: z
    .enum([
      "Trend",
      "Mean Reversion",
      "Breakout",
      "Order Block",
      "Momentum",
      "Custom",
    ])
    .default("Custom"),
  description: z.string().max(600).default(""),
  direction: z.enum(["LONG", "SHORT", "BOTH"]).default("LONG"),
  timeframeHint: z.string().max(40).default("1d / 15m"),
  longEntry: algoRuleGroupSchema.optional(),
  longExit: algoRuleGroupSchema.optional(),
  shortEntry: algoRuleGroupSchema.optional(),
  shortExit: algoRuleGroupSchema.optional(),
  defaultRisk: algoRiskConfigSchema.partial().optional(),
  isCustom: z.boolean().optional(),
  sourceSnippet: z.string().max(4000).optional(),
  createdAt: z.number().optional(),
});

export type AlgoStrategySpec = z.infer<typeof algoStrategySpecSchema>;

export interface AlgoTradeRecord {
  id: number;
  side: "LONG" | "SHORT";
  entryAt: number;
  exitAt: number;
  entryPrice: number;
  exitPrice: number;
  qty: number;
  holdBars: number;
  grossPnl: number;
  costs: number;
  netPnl: number;
  returnPct: number;
  rMultiple: number;
  exitReason: "TP" | "SL" | "TRAIL" | "SIGNAL" | "MAX_HOLD" | "EOD";
}

export interface AlgoEquityPoint {
  at: number;
  label: string;
  equity: number;
  buyHoldEquity: number;
  drawdownPct: number;
}

export interface AlgoMonthlyReturn {
  month: string;
  returnPct: number;
  trades: number;
}

export interface AlgoPerformanceMetrics {
  netReturnPct: number;
  buyHoldReturnPct: number;
  alphaPct: number;
  cagrPct: number;
  finalEquity: number;
  netProfit: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  avgWinPct: number;
  avgLossPct: number;
  payoffRatio: number;
  profitFactor: number;
  expectancyValue: number;
  expectancyR: number;
  maxDrawdownPct: number;
  maxDrawdownBars: number;
  recoveryFactor: number;
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  totalCostsPaid: number;
  costDragPct: number;
  avgHoldBars: number;
  longTrades: number;
  longWinRatePct: number;
  shortTrades: number;
  shortWinRatePct: number;
  exitBreakdown: Record<string, number>;
}

export interface WalkForwardSplit {
  splitPct: number;
  inSampleBars: number;
  outOfSampleBars: number;
  inSample: {
    trades: number;
    netReturnPct: number;
    winRatePct: number;
    profitFactor: number;
    sharpeRatio: number;
    maxDrawdownPct: number;
  };
  outOfSample: {
    trades: number;
    netReturnPct: number;
    winRatePct: number;
    profitFactor: number;
    sharpeRatio: number;
    maxDrawdownPct: number;
  };
  overfitRisk: "LOW" | "MODERATE" | "HIGH" | "INSUFFICIENT_TRADES";
  overfitScore: number;
  notes: string[];
}

export interface MonteCarloSummary {
  runs: number;
  p5FinalEquity: number;
  p25FinalEquity: number;
  p50FinalEquity: number;
  p75FinalEquity: number;
  p95FinalEquity: number;
  p5ReturnPct: number;
  p50ReturnPct: number;
  p95ReturnPct: number;
  probProfitPct: number;
  p95MaxDrawdownPct: number;
  medianMaxDrawdownPct: number;
}

export interface SensitivityCell {
  stopMult: number;
  targetMult: number;
  stopValue: number;
  targetValue: number;
  trades: number;
  netReturnPct: number;
  profitFactor: number;
  sharpeRatio: number;
  maxDrawdownPct: number;
}

export interface SensitivitySummary {
  baseStop: number;
  baseTarget: number;
  profitableCellsPct: number;
  stabilityScore: number;
  cells: SensitivityCell[];
}

export interface AlgoBacktestResult {
  symbol: string;
  displayName: string;
  currency: string;
  interval: string;
  range: string;
  barsCount: number;
  fromAt: number;
  toAt: number;
  strategy: AlgoStrategySpec;
  risk: AlgoRiskConfig;
  metrics: AlgoPerformanceMetrics;
  equityCurve: AlgoEquityPoint[];
  monthlyReturns: AlgoMonthlyReturn[];
  trades: AlgoTradeRecord[];
  walkForward: WalkForwardSplit;
  monteCarlo: MonteCarloSummary;
  sensitivity: SensitivitySummary;
  dataSource: string;
  asOf: number;
}

export interface AlgoArenaEntry {
  strategyId: string;
  name: string;
  author: string;
  category: string;
  rank: number;
  compositeScore: number;
  metrics: AlgoPerformanceMetrics;
  walkForwardRisk: WalkForwardSplit["overfitRisk"];
  oosReturnPct: number;
}

export interface AlgoArenaResult {
  symbol: string;
  displayName: string;
  currency: string;
  interval: string;
  range: string;
  barsCount: number;
  buyHoldReturnPct: number;
  entries: AlgoArenaEntry[];
  equityOverlay: Array<Record<string, number | string>>;
  winnerSummary: string;
  asOf: number;
}

export interface AlgoDiagnosisFinding {
  severity: "HIGH" | "MEDIUM" | "INFO";
  title: string;
  detail: string;
  recommendation: string;
}

export interface AlgoImprovedVariant {
  id: string;
  label: string;
  changeSummary: string;
  strategy: AlgoStrategySpec;
  risk: AlgoRiskConfig;
  metrics: AlgoPerformanceMetrics;
  deltaReturnPct: number;
  deltaSharpe: number;
  deltaMaxDrawdownPct: number;
  deltaProfitFactor: number;
  improved: boolean;
}

export interface AlgoDiagnosisReport {
  symbol: string;
  interval: string;
  range: string;
  baseMetrics: AlgoPerformanceMetrics;
  baseWalkForward: WalkForwardSplit;
  findings: AlgoDiagnosisFinding[];
  variants: AlgoImprovedVariant[];
  aiCommentary: string | null;
  asOf: number;
}

export interface ParsedTraderAlgoResult {
  strategy: AlgoStrategySpec;
  risk: AlgoRiskConfig;
  parseMode: "LLM" | "JSON" | "HEURISTIC";
  explanation: string;
  assumptions: string[];
}

export const ALGO_INDICATOR_META: Array<{
  id: AlgoIndicatorType;
  label: string;
  needsPeriod: boolean;
  defaultPeriod?: number;
  isConst?: boolean;
}> = [
  { id: "CLOSE", label: "Close Price", needsPeriod: false },
  { id: "OPEN", label: "Open Price", needsPeriod: false },
  { id: "HIGH", label: "High Price", needsPeriod: false },
  { id: "LOW", label: "Low Price", needsPeriod: false },
  { id: "EMA", label: "EMA", needsPeriod: true, defaultPeriod: 21 },
  { id: "SMA", label: "SMA", needsPeriod: true, defaultPeriod: 50 },
  { id: "RSI", label: "RSI", needsPeriod: true, defaultPeriod: 14 },
  { id: "MACD_LINE", label: "MACD Line (12,26)", needsPeriod: false },
  { id: "MACD_SIGNAL", label: "MACD Signal (9)", needsPeriod: false },
  { id: "MACD_HIST", label: "MACD Histogram", needsPeriod: false },
  { id: "VWAP", label: "VWAP", needsPeriod: false },
  { id: "SUPERTREND", label: "Supertrend", needsPeriod: true, defaultPeriod: 10 },
  { id: "ADX", label: "ADX", needsPeriod: true, defaultPeriod: 14 },
  { id: "BB_UPPER", label: "Bollinger Upper", needsPeriod: true, defaultPeriod: 20 },
  { id: "BB_MIDDLE", label: "Bollinger Mid", needsPeriod: true, defaultPeriod: 20 },
  { id: "BB_LOWER", label: "Bollinger Lower", needsPeriod: true, defaultPeriod: 20 },
  { id: "BB_WIDTH_PCT", label: "Bollinger Width %", needsPeriod: true, defaultPeriod: 20 },
  { id: "DONCHIAN_HIGH", label: "Donchian High", needsPeriod: true, defaultPeriod: 20 },
  { id: "DONCHIAN_LOW", label: "Donchian Low", needsPeriod: true, defaultPeriod: 20 },
  { id: "ATR", label: "ATR", needsPeriod: true, defaultPeriod: 14 },
  { id: "ATR_PCT", label: "ATR %", needsPeriod: true, defaultPeriod: 14 },
  { id: "RVOL", label: "Relative Volume (RVOL)", needsPeriod: true, defaultPeriod: 20 },
  { id: "OB_BULL_ZONE", label: "Causal Bullish Order Block (0/1)", needsPeriod: false },
  { id: "OB_BEAR_ZONE", label: "Causal Bearish Order Block (0/1)", needsPeriod: false },
  { id: "ORB_HIGH", label: "Opening Range High", needsPeriod: false },
  { id: "ORB_LOW", label: "Opening Range Low", needsPeriod: false },
  { id: "CONST", label: "Fixed Number", needsPeriod: false, isConst: true },
];
