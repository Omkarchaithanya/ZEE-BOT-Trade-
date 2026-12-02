export const LIVE_EXECUTION_VERSION = "nse-live-execution/1";

export const LIVE_ORDER_STATUSES = [
  "validation pending",
  "modify pending",
  "trigger pending",
  "put order req received",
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

export type LiveOrderStatus = (typeof LIVE_ORDER_STATUSES)[number] | "unknown";
export type LiveSide = "buy" | "sell";
export type LiveProduct = "D" | "I";
export type LiveOrderType = "MARKET" | "LIMIT" | "SL" | "SL-M";

export type LiveOrderRequest = {
  symbol: string;
  instrumentToken: string;
  side: LiveSide;
  quantity: number;
  product: LiveProduct;
  orderType: LiveOrderType;
  price: number;
  triggerPrice: number;
  validity: "DAY" | "IOC";
  disclosedQuantity: number;
  marketProtection: number;
  clientOrderId: string;
  strategyVersion: string;
  decisionDigest: string;
  submittedAt: number;
};

export type LiveOrderModifyRequest = {
  orderId: string;
  quantity: number;
  orderType: LiveOrderType;
  price: number;
  triggerPrice: number;
  validity: "DAY" | "IOC";
  disclosedQuantity: number;
};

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

export type LiveExecutionStatus = {
  enabled: boolean;
  configured: boolean;
  armed: boolean;
  killSwitch: boolean;
  reconciledAt: number | null;
  lastError: string | null;
  limits: LiveRiskLimits;
  version: string;
};
