import type { AgentInputMode } from "./lensDisclosures";
import type { StrategyId } from "./lensStrategy";

export const LIVE_EXECUTION_VERSION = "nse-live-agent/2";
export const LIVE_CONFIRMATION = "TRADE REAL MONEY";
export const LIVE_CANCEL_CONFIRMATION = "CANCEL BROKER ORDER";
export const LIVE_REDUCE_CONFIRMATION = "REDUCE BROKER ORDER";

export const LIVE_AGENT_CAPS = {
  maxOrderRupees: 10_000,
  dailyLossRupees: 500,
  maxQuantity: 5,
  durationMinutes: 60,
  minDurationMinutes: 10,
} as const;

export const LIVE_ORDER_STATUSES = [
  "validation pending",
  "modify pending",
  "trigger pending",
  "put order req received",
  "modify after market order req received",
  "cancelled after market order",
  "open",
  "complete",
  "modify validation pending",
  "after market order req received",
  "modified",
  "not cancelled",
  "cancel pending",
  "rejected",
  "cancelled",
  "open pending",
  "not modified",
] as const;

export type LiveOrderStatus =
  | (typeof LIVE_ORDER_STATUSES)[number]
  | "unknown"
  | "not sent";
export type LiveSide = "buy" | "sell";
export const TERMINAL_LIVE_STATUSES = [
  "complete",
  "rejected",
  "cancelled",
  "cancelled after market order",
  "not sent",
] as const;
export function isTerminalLiveOrder(status: LiveOrderStatus) {
  return TERMINAL_LIVE_STATUSES.some(value => value === status);
}

// This pilot never creates a stop or AMO. A partial fill is quantity, not a status.
export function isCancellableLiveOrder(status: LiveOrderStatus) {
  return status === "open" || status === "modified";
}

export type LiveFillReceipt = {
  tradeId: string;
  quantity: number;
  pricePaise: number;
};

export type LivePendingAction = {
  kind: "place" | "cancel" | "reduce";
  at: number;
  quantity?: number;
};

export type StartLiveAgent = {
  symbol: string;
  strategy: StrategyId;
  inputMode: AgentInputMode;
  maxOrderRupees: number;
  dailyLossRupees: number;
  durationMinutes: number;
  expectedRevision: number;
  confirmation: typeof LIVE_CONFIRMATION;
};

export type LiveAgentRun = Pick<
  StartLiveAgent,
  "symbol" | "strategy" | "inputMode" | "maxOrderRupees" | "dailyLossRupees"
> & {
  id: string;
  startedAt: number;
  until: number;
  instrumentToken: string;
  tickPaise: number;
  freezeQuantity: number;
};

export type LiveAgentDecision = {
  at: number;
  symbol: string;
  action: "wait" | "buy" | "sell" | "cancel";
  reason: string;
};

export type LiveAccountSummary = {
  availableCashPaise: number;
  orderCount: number;
  openOrders: number;
  tradeCount: number;
  positionCount: number;
  holdingsCount: number;
  brokerKillSwitch: boolean;
  dayPnlPaise: number;
  automationBlock: string | null;
};

export type LiveOrderView = {
  clientOrderId: string;
  brokerOrderId: string | null;
  symbol: string;
  side: LiveSide;
  quantity: number;
  price: string;
  status: LiveOrderStatus;
  filledQuantity: number;
  averagePrice: string | null;
  requestedAt: number;
  lastError: string | null;
  actionPending: boolean;
};

export type LiveExecutionStatus = {
  ownerId: number;
  serverAt: number;
  configured: boolean;
  enabled: boolean;
  analyticsConfigured: boolean;
  filingsEnabled: boolean;
  brokerAccepted: boolean;
  storageAvailable: boolean;
  killSwitch: boolean;
  revision: number;
  running: boolean;
  blocker: string | null;
  lastError: string | null;
  reconciledAt: number | null;
  account: LiveAccountSummary | null;
  run: LiveAgentRun | null;
  decision: LiveAgentDecision | null;
  orders: LiveOrderView[];
};

// Legacy boundary contract retained only for its isolated risk unit tests.
export type LiveRiskLimits = {
  maxOrderNotionalPaise: number;
  maxSymbolExposurePaise: number;
  maxGrossExposurePaise: number;
  dailyLossLimitPaise: number;
  maxOpenOrders: number;
  maxQuantity: number;
};
export const DEFAULT_LIVE_RISK_LIMITS: Readonly<LiveRiskLimits> = Object.freeze(
  {
    maxOrderNotionalPaise: 25_000_00,
    maxSymbolExposurePaise: 50_000_00,
    maxGrossExposurePaise: 100_000_00,
    dailyLossLimitPaise: 2_000_00,
    maxOpenOrders: 1,
    maxQuantity: 100,
  }
);
export type LiveRiskSnapshot = {
  availableMarginRupees: number | null;
  grossExposurePaise: number;
  symbolExposurePaise: number;
  dayRealizedPaise: number;
  openOrders: number;
  reconciledAt: number;
};
export type LiveRiskDecision =
  | { allowed: true; reason: "passed" }
  | { allowed: false; reason: string };
export type LiveOrderRequest = {
  quantity: number;
  side: LiveSide;
  price: number;
  symbol: string;
};
