export type MarketRegion =
  | "IN_NSE"
  | "IN_BSE"
  | "US"
  | "FX"
  | "CRYPTO"
  | "MACRO"
  | "INDEX"
  | "GLOBAL";

export type ChartRange =
  | "1d"
  | "5d"
  | "1mo"
  | "3mo"
  | "6mo"
  | "ytd"
  | "1y"
  | "2y"
  | "5y";

export type ChartInterval = "1m" | "5m" | "15m" | "1h" | "1d" | "1wk" | "1mo";

export type NormalizedTicker = {
  input: string;
  yahooSymbol: string;
  baseTicker: string;
  exchange: string;
  market: MarketRegion;
  currency: string;
  displayName: string;
  isEquity: boolean;
  sector?: string;
};

export type OhlcvBar = {
  at: number; // unix epoch ms
  date: string; // ISO date or datetime label
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adjClose?: number;
};

export type ChartOverlayPoint = OhlcvBar & {
  ema9: number | null;
  ema21: number | null;
  ema50: number | null;
  ema200: number | null;
  bbUpper: number | null;
  bbMid: number | null;
  bbLower: number | null;
  vwap: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
};

export type QuantTechnicals = {
  lastPrice: number;
  previousClose: number;
  change: number;
  changePct: number;
  ema9: number | null;
  ema21: number | null;
  ema50: number | null;
  ema200: number | null;
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  rsiZone: "oversold" | "neutral" | "overbought" | "insufficient";
  macd: {
    line: number | null;
    signal: number | null;
    histogram: number | null;
    crossover: "bullish" | "bearish" | "neutral";
  };
  bollinger: {
    upper: number | null;
    middle: number | null;
    lower: number | null;
    bandwidthPct: number | null;
    percentB: number | null;
  };
  atr14: number | null;
  atrPct: number | null;
  vwap: number | null;
  relativeVolume: number | null;
  high52w: number | null;
  low52w: number | null;
  range52wPositionPct: number | null;
  annualizedVolatilityPct: number | null;
  maxDrawdownPct: number | null;
  returns: {
    d1: number | null;
    w1: number | null;
    m1: number | null;
    m3: number | null;
    ytd: number | null;
    y1: number | null;
  };
  pivots: {
    pivot: number | null;
    support1: number | null;
    support2: number | null;
    resistance1: number | null;
    resistance2: number | null;
  };
  trendAlignment: "bullish" | "mixed" | "bearish";
  bias: "bullish" | "neutral" | "bearish";
  biasScore: number; // -100 to +100
  signals: string[];
  barCount: number;
};

export type QuoteSnapshot = {
  symbol: string;
  baseTicker: string;
  displayName: string;
  market: MarketRegion;
  exchange: string;
  currency: string;
  price: number;
  previousClose: number;
  change: number;
  changePct: number;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  marketTime: number | null;
  source: string;
  cached: boolean;
};

export type MarketOverviewPayload = {
  fetchedAt: number;
  benchmarks: QuoteSnapshot[];
  watchlist: QuoteSnapshot[];
  providerStatus: {
    yahooFinance: "live" | "degraded";
    massive: "live" | "fallback";
    quartr: "live" | "fallback";
    secEdgar: "live" | "standby";
  };
};

export type ChartPayload = {
  ticker: NormalizedTicker;
  range: ChartRange;
  interval: ChartInterval;
  quote: QuoteSnapshot;
  bars: ChartOverlayPoint[];
  technicals: QuantTechnicals;
  source: string;
  fetchedAt: number;
};

export type CompareSeries = {
  symbol: string;
  displayName: string;
  currency: string;
  lastPrice: number;
  totalReturnPct: number;
  points: Array<{ date: string; at: number; close: number; indexedPct: number }>;
};

export type ComparePayload = {
  range: ChartRange;
  interval: ChartInterval;
  fetchedAt: number;
  source: string;
  series: CompareSeries[];
};

export type ExecutiveOfficer = {
  name: string;
  title: string;
  age: number | null;
  totalPay: number | null;
};

export type CompanyProfileData = {
  longBusinessSummary: string | null;
  sector: string | null;
  industry: string | null;
  website: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  fullTimeEmployees: number | null;
  officers: ExecutiveOfficer[];
  source: string;
};

export type InsightsData = {
  technicalEvents: {
    shortTerm: string | null;
    shortTermScore: number | null;
    shortTermDescription: string | null;
    intermediateTerm: string | null;
    intermediateTermScore: number | null;
    longTerm: string | null;
    longTermScore: number | null;
  };
  keyTechnicals: {
    support: number | null;
    resistance: number | null;
    stopLoss: number | null;
  };
  valuation: {
    description: string | null;
    discount: string | null;
    relativeValue: string | null;
  };
  recommendation: {
    targetPrice: number | null;
    rating: string | null;
    provider: string | null;
  };
  companySnapshot: {
    sectorInfo: string | null;
    innovativeness: number | null;
    hiring: number | null;
    sustainability: number | null;
    insiderSentiments: number | null;
    earningsReports: number | null;
    dividends: number | null;
  };
  sigDevs: Array<{ headline: string; date: string }>;
  reports: Array<{
    title: string;
    provider: string;
    reportDate: string;
    investmentRating: string | null;
    targetPrice: number | null;
    summary: string | null;
  }>;
  source: string;
};

export type HoldersData = {
  insiderPercentHeld: number | null;
  institutionsPercentHeld: number | null;
  institutionsFloatPercentHeld: number | null;
  institutionsCount: number | null;
  insiderHolders: Array<{
    name: string;
    relation: string;
    positionDirect: number | null;
    latestTransDate: string | null;
    transactionDescription: string | null;
  }>;
  insiderTransactions: Array<{
    filerName: string;
    filerRelation: string;
    transactionText: string;
    shares: number | null;
    value: number | null;
    startDate: string | null;
  }>;
  source: string;
};

export type FinancialStatementRow = {
  fiscalPeriod: string;
  endDate: string;
  currency: string;
  revenue: number | null;
  costOfRevenue: number | null;
  grossProfit: number | null;
  operatingIncome: number | null;
  netIncome: number | null;
  epsDiluted: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  stockholdersEquity: number | null;
  cashAndEquivalents: number | null;
  longTermDebt: number | null;
  operatingCashFlow: number | null;
  capitalExpenditure: number | null;
  freeCashFlow: number | null;
};

export type FinancialRatiosSummary = {
  priceToEarnings: number | null;
  priceToBook: number | null;
  priceToSales: number | null;
  grossMarginPct: number | null;
  operatingMarginPct: number | null;
  netMarginPct: number | null;
  roePct: number | null;
  roaPct: number | null;
  debtToEquity: number | null;
  freeCashFlowMarginPct: number | null;
  dividendYieldPct: number | null;
  marketCapEstimate: number | null;
  sharesOutstanding: number | null;
};

export type FinancialStatementsPayload = {
  symbol: string;
  periodType: "annual" | "quarterly";
  source: string;
  fallbackNotice: string | null;
  fetchedAt: number;
  statements: FinancialStatementRow[];
  ratios: FinancialRatiosSummary;
  corporateActions: {
    dividends: Array<{ exDate: string; amount: number; currency: string }>;
    splits: Array<{ executionDate: string; splitFrom: number; splitTo: number }>;
  };
};

export type FilingRecord = {
  type: string;
  title: string;
  date: string;
  edgarUrl: string | null;
  source: string;
};

export type EarningsEventRecord = {
  eventId: string;
  title: string;
  date: string;
  fiscalPeriod: string | null;
  fiscalYear: number | null;
  hasTranscript: boolean;
  hasSlides: boolean;
  hasReport: boolean;
  transcriptExcerpt: string | null;
  chapters: Array<{ title: string; summary: string | null }>;
  slidesUrl: string | null;
  reportUrl: string | null;
  source: string;
};

export type EarningsAndFilingsPayload = {
  symbol: string;
  companyName: string;
  quartrCompanyId: number | null;
  source: string;
  fallbackNotice: string | null;
  fetchedAt: number;
  events: EarningsEventRecord[];
  filings: FilingRecord[];
  developments: Array<{ headline: string; date: string; source: string }>;
};

export type DeepDivePayload = {
  ticker: NormalizedTicker;
  quote: QuoteSnapshot;
  technicals: QuantTechnicals;
  bars: ChartOverlayPoint[];
  profile: CompanyProfileData | null;
  insights: InsightsData | null;
  holders: HoldersData | null;
  fetchedAt: number;
  sources: string[];
};

export type ScreenerRow = {
  symbol: string;
  baseTicker: string;
  displayName: string;
  market: MarketRegion;
  sector: string;
  currency: string;
  price: number;
  changePct: number;
  return1mPct: number | null;
  return3mPct: number | null;
  rsi14: number | null;
  rsiZone: QuantTechnicals["rsiZone"];
  aboveEma50: boolean | null;
  aboveEma200: boolean | null;
  annualizedVolatilityPct: number | null;
  range52wPositionPct: number | null;
  relativeVolume: number | null;
  bias: QuantTechnicals["bias"];
  biasScore: number;
  analystRating: string | null;
  targetPrice: number | null;
  valuationNote: string | null;
  source: string;
};

export type ScreenerPayload = {
  fetchedAt: number;
  universe: "all" | "IN_NSE" | "US";
  source: string;
  rows: ScreenerRow[];
};

export type MacroPayload = {
  fetchedAt: number;
  source: string;
  fallbackNotice: string | null;
  treasuryYields: Array<{
    tenor: string;
    symbol: string;
    yieldPct: number | null;
    changeBps: number | null;
    asOf: string | null;
    source: string;
  }>;
  inflation: Array<{
    metric: string;
    value: number | null;
    unit: string;
    date: string | null;
    source: string;
  }>;
  laborMarket: Array<{
    metric: string;
    value: number | null;
    unit: string;
    date: string | null;
    source: string;
  }>;
  forexPairs: QuoteSnapshot[];
  cryptoSnapshots: QuoteSnapshot[];
  commodities: QuoteSnapshot[];
};

export type CurrencyConversionResult = {
  from: string;
  to: string;
  amount: number;
  rate: number;
  converted: number;
  asOf: number;
  source: string;
};

export type OptionContractRow = {
  ticker: string;
  contractType: "call" | "put";
  strikePrice: number;
  expirationDate: string;
  exerciseStyle: string | null;
  sharesPerContract: number;
};

export type OptionsChainPayload = {
  underlying: string;
  spotPrice: number | null;
  source: string;
  available: boolean;
  notice: string | null;
  fetchedAt: number;
  contracts: OptionContractRow[];
};

export type LiveSignalRow = {
  symbol: string;
  displayName: string;
  currency: string;
  price: number;
  changePct: number;
  rsi14: number | null;
  macdCrossover: "bullish" | "bearish" | "neutral";
  trendAlignment: "bullish" | "mixed" | "bearish";
  bias: "bullish" | "neutral" | "bearish";
  biasScore: number;
  support: number | null;
  resistance: number | null;
  suggestedRule: "trend" | "breakout" | "reversion" | "wait";
  rationale: string;
  source: string;
  asOf: number | null;
};

export type CopilotCitation = {
  label: string;
  source: string;
  asOf: string;
};

export type ResearchCopilotResult = {
  answer: string;
  blockedExecution: boolean;
  symbolsAnalyzed: string[];
  citations: CopilotCitation[];
  modelUsed: string;
  fetchedAt: number;
};
