/**
 * Shared TypeScript contracts for Institutional Order Block & Order-Flow Intelligence
 * Adapted from rohitprasad-code/tredye-noti (MIT License) for ZEE-BOT Trade Pro.
 */

export type OrderBlockSortMode = "MAX_GAINS" | "SETUP_SCORE" | "FLOW_SCORE";
export type FlowSide = "BULL" | "BEAR" | "FLAT";
export type OrderBlockStatus =
  | "IN_ZONE"
  | "UNTESTED"
  | "RETESTED_HELD"
  | "MITIGATED";
export type BuildupQuadrant =
  | "LONG BUILD-UP"
  | "SHORT BUILD-UP"
  | "SHORT COVERING"
  | "LONG UNWINDING";

export interface FnoDirectoryEntry {
  symbol: string;
  yahooSymbol: string;
  name: string;
  sector: string;
}

export interface NseMarketStatus {
  phase:
    | "LIVE"
    | "PRE_OPEN"
    | "BEFORE_OPEN"
    | "AFTER_CLOSE"
    | "WEEKEND"
    | "HOLIDAY";
  open: boolean;
  dateStr: string;
  timeStr: string;
  shortTimeStr: string;
  targetTimeText: string;
  countdown: string;
}

export interface ConfluenceCheck {
  key: "vwap" | "poc" | "buy_pct" | "cvd" | "imb" | "flow";
  label: string;
  state: "BULL" | "BEAR" | "NEUTRAL";
  dir: -1 | 0 | 1;
  bull: boolean;
  bear: boolean;
}

export interface FlowEvaluation {
  symbol: string;
  side: FlowSide;
  bull: number;
  bear: number;
  neutral: number;
  n: number;
  agree: number;
  score: number;
  strengthScore: number;
  rupeeFlowCr: number;
  imb: number | null;
  checks: ConfluenceCheck[];
  rank: number | null;
  chgRank: number;
  tag: string;
}

export interface OrderBlockZone {
  bull: boolean;
  side: "BULL" | "BEAR";
  action: "BUY" | "SELL";
  i: number;
  t: number;
  timeIST: string;
  top: number;
  bot: number;
  mid: number;
  vol: number;
  str: number;
  mit: boolean;
  invalidated: boolean;
  breakIdx: number;
}

export interface EnrichedOrderBlock extends OrderBlockZone {
  distPct: number | null;
  inZone: boolean;
  onValidSide: boolean;
  status: OrderBlockStatus;
  ageBars: number;
  zoneAtr: number | null;
  quality: number;
  qualityNotes: string[];
}

export interface ReferencePlan {
  action: string;
  shortAction: string;
  zoneText: string;
  bot: number | null;
  top: number | null;
  mid: number | null;
  invalidation: number | null;
  target1: number | null;
  target2: number | null;
  vwap: number | null;
  poc: number | null;
}

export interface VolumeProfileBin {
  low: number;
  high: number;
  mid: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
  buyPct: number;
  delta: number;
  ratioToAvg: number;
  widthPct: number;
  isPoc: boolean;
  inValueArea: boolean;
  inBullOB: boolean;
  inBearOB: boolean;
}

export interface TapeFlowProfile {
  poc: number;
  vah: number;
  val: number;
  vwap: number | null;
  cvd: number;
  rupeeFlowCr: number;
  buyPct: number | null;
  volume: number;
  bars: number;
  bins: VolumeProfileBin[];
}

export interface OrderBlockCandidate {
  symbol: string;
  yahooSymbol: string;
  name: string;
  sector: string;
  currency: string;
  ltp: number;
  previousClose: number;
  chgPct: number;
  vwap: number | null;
  poc: number | null;
  vah: number | null;
  val: number | null;
  cvd: number;
  buyPct: number | null;
  volume: number;
  rupeeFlowCr: number;
  atr: number;
  buildup: BuildupQuadrant | null;
  buildupSource: "FUTURES_OI" | "PRICE_CVD_INFERRED";
  flow: FlowEvaluation;
  setupScore: number;
  primaryOB: EnrichedOrderBlock | null;
  bestBullOB: EnrichedOrderBlock | null;
  bestBearOB: EnrichedOrderBlock | null;
  allOBs: EnrichedOrderBlock[];
  referencePlan: ReferencePlan | null;
  profileBins: VolumeProfileBin[];
  eventRisk: boolean;
  surge10Pct: boolean;
  sessionDate: string;
  barCount: number;
}

export interface SectorFlowSummary {
  sector: string;
  flowCr: number;
  avgChgPct: number;
  count: number;
  bullCount: number;
  bearCount: number;
}

export interface OrderFlowAlert {
  id: string;
  symbol: string;
  yahooSymbol: string;
  type: "IN_ZONE" | "APPROACHING_OB" | "NEW_STRONG_FLOW" | "FLOW_FLIP";
  priority: "HIGH" | "MEDIUM" | "NORMAL";
  side: FlowSide;
  action: string;
  title: string;
  message: string;
  ltp: number;
  chgPct: number;
  agree: number;
  totalChecks: number;
  strengthScore: number;
  obBot: number | null;
  obTop: number | null;
  obDistPct: number | null;
  obStr: number | null;
  obStatus: string | null;
  invalidation: number | null;
  target1: number | null;
  target2: number | null;
  cautionNotes: string[];
  createdAt: number;
}

export interface OrderBlockFunnelResponse {
  marketStatus: NseMarketStatus;
  sort: OrderBlockSortMode;
  source: string;
  fetchedAt: number;
  universeTotal: number;
  scannedCount: number;
  breadth: {
    advancers: number;
    decliners: number;
    unchanged: number;
    ratioPct: number;
  };
  buildupMix: {
    longBuildup: number;
    shortCovering: number;
    shortBuildup: number;
    longUnwinding: number;
  };
  bulls: OrderBlockCandidate[];
  bears: OrderBlockCandidate[];
  eventRisks: OrderBlockCandidate[];
  sectors: SectorFlowSummary[];
  alerts: OrderFlowAlert[];
  availableSectors: string[];
}

export interface OrderBlockInspectResponse {
  candidate: OrderBlockCandidate;
  bars: Array<{
    t: number;
    timeIST: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    vwap: number;
  }>;
  marketStatus: NseMarketStatus;
  source: string;
  fetchedAt: number;
}

export interface OrderBlockBacktestTrade {
  date: string;
  side: "BULL" | "BEAR";
  touch: number;
  barsSinceBirth: number;
  zoneAtr: number;
  str: number;
  withVwap: boolean | null;
  entry: number;
  stop: number;
  riskPct: number;
  firstHit1R: "T" | "S" | "N";
  firstHit15R: "T" | "S" | "N";
  firstHit2R: "T" | "S" | "N";
  exp15R: number;
  netExp15R: number;
  controlExp15R: number;
  mfeR: number;
  maeR: number;
}

export interface OrderBlockBacktestResponse {
  symbol: string;
  yahooSymbol: string;
  zoneKind: "wick" | "body";
  stopKind: "atr50" | "zone25";
  costPct: number;
  sessionsAnalyzed: number;
  totalTrades: number;
  summary: {
    winRate1R: number | null;
    winRate15R: number | null;
    winRate2R: number | null;
    grossR15: number | null;
    netR15: number | null;
    controlR15: number | null;
    edgeVsControlR: number | null;
    grossPct15: number | null;
    netPct15: number | null;
    medianRiskPct: number | null;
    avgMfeR: number | null;
    avgMaeR: number | null;
  };
  trades: OrderBlockBacktestTrade[];
  source: string;
  fetchedAt: number;
}
