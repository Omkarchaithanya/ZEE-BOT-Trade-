import type {
  LiveOrderRequest,
  LiveOrderStatus,
} from "../../shared/liveExecution";

export type BrokerOrder = {
  orderId: string;
  exchangeOrderId: string | null;
  tag: string | null;
  instrumentToken: string;
  status: LiveOrderStatus;
  quantity: number;
  filledQuantity: number;
  pendingQuantity: number;
  averagePrice: number;
  transactionType: "BUY" | "SELL";
  orderType: string;
  product: string;
  statusMessage: string | null;
  orderTimestamp: string | null;
  exchangeTimestamp: string | null;
};

export type BrokerPosition = {
  instrumentToken: string;
  quantity: number;
  averagePrice: number | null;
  lastPrice: number | null;
  unrealised: number;
  realised: number;
};

export type BrokerFunds = { availableMargin: number };

type AdapterConfig = {
  apiBaseUrl: string;
  orderBaseUrl: string;
  accessToken: string;
};

function configured(): AdapterConfig | null {
  const accessToken = process.env.BROKER_ACCESS_TOKEN?.trim();
  if (!accessToken) return null;
  return {
    apiBaseUrl: (
      process.env.BROKER_API_BASE_URL?.trim() || "https://api.upstox.com/v2"
    ).replace(/\/$/, ""),
    orderBaseUrl: (
      process.env.BROKER_ORDER_BASE_URL?.trim() ||
      "https://api-hft.upstox.com/v2"
    ).replace(/\/$/, ""),
    accessToken,
  };
}

async function parse<T>(response: Response): Promise<T> {
  const body = await response.text();
  let value: unknown;
  try {
    value = body ? JSON.parse(body) : null;
  } catch {
    throw new Error(`Broker returned non-JSON HTTP ${response.status}`);
  }
  if (!response.ok) {
    const message =
      typeof value === "object" && value !== null && "errors" in value
        ? JSON.stringify((value as { errors?: unknown }).errors)
        : `HTTP ${response.status}`;
    throw new Error(`Broker request failed: ${message}`);
  }
  return value as T;
}

export class UpstoxBrokerAdapter {
  private readonly config: AdapterConfig;

  constructor(config = configured()) {
    if (!config) throw new Error("Broker trading token is not configured.");
    this.config = config;
  }

  private async request<T>(
    base: string,
    path: string,
    init?: RequestInit
  ): Promise<T> {
    const response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.accessToken}`,
        ...(init?.headers ?? {}),
      },
    });
    return parse<T>(response);
  }

  async place(order: LiveOrderRequest): Promise<{ orderId: string }> {
    const result = await this.request<{
      status: string;
      data?: { order_id?: string };
    }>(this.config.orderBaseUrl, "/order/place", {
      method: "POST",
      body: JSON.stringify({
        quantity: order.quantity,
        product: order.product,
        validity: order.validity,
        price:
          order.orderType === "MARKET" || order.orderType === "SL-M"
            ? 0
            : order.price,
        tag: order.clientOrderId,
        instrument_token: order.instrumentToken,
        order_type: order.orderType,
        transaction_type: order.side === "buy" ? "BUY" : "SELL",
        disclosed_quantity: order.disclosedQuantity,
        trigger_price: order.triggerPrice,
        is_amo: false,
        market_protection: order.marketProtection,
      }),
    });
    const orderId = result.data?.order_id;
    if (result.status !== "success" || !orderId)
      throw new Error("Broker did not return an order ID.");
    return { orderId };
  }

  async modify(orderId: string, patch: Record<string, unknown>): Promise<void> {
    await this.request(this.config.orderBaseUrl, "/order/modify", {
      method: "PUT",
      body: JSON.stringify({ ...patch, order_id: orderId }),
    });
  }

  async cancel(orderId: string): Promise<void> {
    await this.request(this.config.orderBaseUrl, "/order/cancel", {
      method: "DELETE",
      body: JSON.stringify({ order_id: orderId }),
    });
  }

  async orderBook(): Promise<BrokerOrder[]> {
    const result = await this.request<{ data?: BrokerOrder[] }>(
      this.config.apiBaseUrl,
      "/order/retrieve-all"
    );
    return result.data ?? [];
  }

  async positions(): Promise<BrokerPosition[]> {
    const result = await this.request<{
      data?: Array<Record<string, unknown>>;
    }>(this.config.apiBaseUrl, "/portfolio/short-term-positions");
    return (result.data ?? []).map(row => ({
      instrumentToken: String(row.instrument_token ?? ""),
      quantity: Number(row.quantity ?? 0),
      averagePrice:
        row.average_price == null ? null : Number(row.average_price),
      lastPrice: row.last_price == null ? null : Number(row.last_price),
      unrealised: Number(row.unrealised ?? 0),
      realised: Number(row.realised ?? 0),
    }));
  }

  async funds(): Promise<BrokerFunds> {
    const result = await this.request<{
      data?: { equity?: { available_margin?: number } };
    }>(this.config.apiBaseUrl, "/user/get-funds-and-margin?segment=SEC");
    return {
      availableMargin: Number(result.data?.equity?.available_margin ?? 0),
    };
  }
}

export function liveBrokerConfigured() {
  return Boolean(process.env.BROKER_ACCESS_TOKEN?.trim());
}
