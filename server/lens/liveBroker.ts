import { isIP } from "node:net";
import {
  LIVE_AGENT_CAPS,
  LIVE_ORDER_STATUSES,
  type LiveOrderStatus,
} from "../../shared/liveExecution.ts";

export type BrokerOrder = {
  orderId: string;
  tag: string | null;
  instrumentToken: string;
  side: "buy" | "sell";
  product: string;
  orderType: string;
  validity: string;
  pricePaise: number;
  quantity: number;
  filledQuantity: number;
  pendingQuantity: number;
  averagePricePaise: number | null;
  status: LiveOrderStatus;
  isAmo: boolean;
};
export type BrokerTrade = {
  tradeId: string;
  orderId: string;
  instrumentToken: string;
  product: string;
  side: "buy" | "sell";
  quantity: number;
  pricePaise: number;
};
export type BrokerPosition = {
  instrumentToken: string;
  product: string;
  quantity: number;
  dayBuyQuantity: number;
  daySellQuantity: number;
  realisedPaise: number;
  unrealisedPaise: number;
};
export type BrokerHolding = {
  isin: string;
  quantity: number;
  t1Quantity: number;
  collateralQuantity: number;
};
export type BrokerSnapshot = {
  startedAt: number;
  observedAt: number;
  availableCashPaise: number;
  orders: BrokerOrder[];
  trades: BrokerTrade[];
  positions: BrokerPosition[];
  holdings: BrokerHolding[];
  brokerKillSwitch: boolean;
  sellAuthorized: boolean;
};
export type BrokerInstrument = { tickPaise: number; freezeQuantity: number };
export type BrokerConfig = {
  accessToken: string;
  accountId: string;
  registeredIp: string | null;
  algoName: string | null;
};
export interface BrokerClient {
  snapshot(): Promise<BrokerSnapshot>;
  instrument(key: string): Promise<BrokerInstrument>;
  place(input: {
    instrumentToken: string;
    side: "buy" | "sell";
    quantity: number;
    pricePaise: number;
    tag: string;
  }): Promise<{ orderId: string; latencyMs: number | null }>;
  cancel(
    orderId: string
  ): Promise<{ orderId: string; latencyMs: number | null }>;
  reduce(input: {
    orderId: string;
    pricePaise: number;
    quantity: number;
  }): Promise<{ orderId: string; latencyMs: number | null }>;
}

// Public docs: get-profile, get-app-static-ips, get-kill-switch,
// get-funds-and-margin-v3, get-order-book, get-trade-history, get-positions,
// get-holdings, instrument-search, and v3/{place,modify,cancel}-order at
// https://upstox.com/developer/api-documentation/ . No configurable hosts.
const READ_PATHS = new Set([
  "/v2/user/profile",
  "/v2/user/ip",
  "/v2/user/kill-switch",
  "/v3/user/get-funds-and-margin",
  "/v2/order/retrieve-all",
  "/v2/order/trades/get-trades-for-day",
  "/v2/portfolio/short-term-positions",
  "/v2/portfolio/long-term-holdings",
  "/v2/instruments/search",
]);
const WRITE_METHODS: Readonly<Record<string, string>> = Object.freeze({
  "/v3/order/place": "POST",
  "/v3/order/cancel": "DELETE",
  "/v3/order/modify": "PUT",
});
const TIMEOUT_MS = 4_000;
const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_ROWS = 10_000;
const MAX_SHARES = Math.min(5, LIVE_AGENT_CAPS.maxQuantity);
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const ORDER_ID = /^[A-Za-z0-9_-]{1,100}$/;
const TAG = /^[A-Za-z0-9_-]{1,40}$/;
const STATUSES: ReadonlySet<string> = new Set(LIVE_ORDER_STATUSES);
const MODIFIABLE = new Set(["open", "modified"]);
type Row = Record<string, unknown>;
function invalid(): never {
  throw new Error("Broker data or request is unsupported or malformed.");
}
function row(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Row;
}
function text(value: unknown, max = 200): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > max ||
    value.trim() !== value ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    invalid();
  return value;
}
function bool(value: unknown): boolean {
  if (typeof value !== "boolean") invalid();
  return value;
}
function integer(value: unknown, min = 0, max = 2_147_483_647): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    invalid();
  return value;
}
function choice(value: unknown, allowed: readonly string[]): string {
  const s = text(value);
  if (!allowed.includes(s)) invalid();
  return s;
}
function side(value: unknown): "buy" | "sell" {
  return choice(value, ["BUY", "SELL"]) === "BUY" ? "buy" : "sell";
}
function product(value: unknown): string {
  return choice(value, ["D", "I", "CO", "MTF"]);
}
function id(value: unknown): string {
  const s = text(value, 100);
  if (!ORDER_ID.test(s)) invalid();
  return s;
}
function key(value: unknown): string {
  const s = text(value, 30);
  if (!s.startsWith("NSE_EQ|") || !ISIN.test(s.slice(7))) invalid();
  return s;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > MAX_ROWS) invalid();
  return value;
}
function data(value: unknown): unknown {
  const r = row(value);
  if (r.status !== "success" || !("data" in r)) invalid();
  return r.data;
}
function rows(value: unknown, bare = false): Row[] {
  return list(bare && Array.isArray(value) ? value : data(value)).map(row);
}
function unique<T>(values: T[], identity: (item: T) => string): T[] {
  const seen = new Set<string>();
  for (const value of values) {
    const s = identity(value);
    if (seen.has(s)) invalid();
    seen.add(s);
  }
  return values;
}
// Decimal arithmetic on the JSON number's shortest exact decimal representation.
// Cash is floored, never rounded up; averages/P&L round half away from zero.
function paise(value: unknown, signed = false, floor = false): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    (!signed && value < 0)
  )
    invalid();
  const negative = value < 0;
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(
    Math.abs(value).toString()
  );
  if (!match) invalid();
  const digits = BigInt(match[1] + (match[2] ?? ""));
  const exponent = Number(match[3] ?? 0) - (match[2]?.length ?? 0) + 2;
  let result: bigint;
  if (exponent >= 0) {
    if (exponent > 16) invalid();
    result = digits * 10n ** BigInt(exponent);
  } else {
    const divisor = 10n ** BigInt(-exponent);
    result = digits / divisor;
    if (!floor && (digits % divisor) * 2n >= divisor) result += 1n;
  }
  if (negative) result = -result;
  if (
    result > BigInt(Number.MAX_SAFE_INTEGER) ||
    result < BigInt(Number.MIN_SAFE_INTEGER)
  )
    invalid();
  return Number(result);
}
function rupees(pricePaise: number): number {
  integer(pricePaise, 1, Number.MAX_SAFE_INTEGER);
  const price = pricePaise / 100;
  if (paise(price) !== pricePaise) invalid();
  return price;
}
function parseOrder(r: Row): BrokerOrder {
  const quantity = integer(r.quantity);
  const filledQuantity = integer(r.filled_quantity);
  const pendingQuantity = integer(r.pending_quantity);
  if (filledQuantity > quantity || pendingQuantity > quantity - filledQuantity)
    invalid();
  const status = text(r.status, 100).toLowerCase();
  const averagePricePaise =
    r.average_price === null ? null : paise(r.average_price);
  if (
    filledQuantity > 0 &&
    (averagePricePaise === null || averagePricePaise <= 0)
  )
    invalid();
  if (r.tag !== null && typeof r.tag !== "string") invalid();
  if (
    typeof r.tag === "string" &&
    (r.tag.length > 200 || /[\x00-\x1f\x7f]/.test(r.tag))
  )
    invalid();
  return {
    orderId: id(r.order_id),
    tag: r.tag as string | null,
    // Literal tokens from non-bot account activity, including legacy numeric-looking strings.
    instrumentToken: text(r.instrument_token),
    side: side(r.transaction_type),
    product: product(r.product),
    orderType: choice(r.order_type, ["MARKET", "LIMIT", "SL", "SL-M"]),
    validity: choice(r.validity, ["DAY", "IOC"]),
    pricePaise: paise(r.price),
    quantity,
    filledQuantity,
    pendingQuantity,
    averagePricePaise,
    status: STATUSES.has(status) ? (status as LiveOrderStatus) : "unknown",
    isAmo: bool(r.is_amo),
  };
}
function parseTrade(r: Row): BrokerTrade {
  const pricePaise = paise(r.average_price);
  if (pricePaise <= 0) invalid();
  return {
    tradeId: id(r.trade_id),
    orderId: id(r.order_id),
    instrumentToken: text(r.instrument_token),
    product: product(r.product),
    side: side(r.transaction_type),
    quantity: integer(r.quantity, 1),
    pricePaise,
  };
}
function parsePosition(r: Row): BrokerPosition {
  return {
    instrumentToken: text(r.instrument_token),
    product: product(r.product),
    quantity: integer(r.quantity, -2_147_483_648),
    dayBuyQuantity: integer(r.day_buy_quantity),
    daySellQuantity: integer(r.day_sell_quantity),
    realisedPaise: paise(r.realised, true),
    unrealisedPaise: paise(r.unrealised, true),
  };
}
function parseHolding(r: Row): BrokerHolding {
  const isin = text(r.isin, 12);
  if (!ISIN.test(isin)) invalid();
  return {
    isin,
    quantity: integer(r.quantity),
    t1Quantity: integer(r.t1_quantity),
    collateralQuantity: integer(r.collateral_quantity),
  };
}
function latency(value: unknown): number | null {
  const r = row(value);
  if (r.metadata === undefined) return null;
  const metadata = row(r.metadata);
  return metadata.latency === undefined
    ? null
    : integer(metadata.latency, 0, Number.MAX_SAFE_INTEGER);
}

export class UpstoxBrokerAdapter implements BrokerClient {
  private readonly config: BrokerConfig;
  private sellAuthorized = false;
  private observedOrders = new Map<string, BrokerOrder>();
  constructor(
    config: BrokerConfig,
    private readonly fetcher: typeof fetch = fetch,
    private readonly now: () => number = Date.now
  ) {
    const c = row(config);
    const accessToken = text(c.accessToken, 8192);
    if (/\s/.test(accessToken)) invalid();
    const accountId = text(c.accountId, 100);
    if (
      c.registeredIp !== null &&
      (typeof c.registeredIp !== "string" || !isIP(c.registeredIp))
    )
      invalid();
    if (
      c.algoName !== null &&
      !/^[A-Za-z0-9 _-]{1,100}$/.test(text(c.algoName, 100))
    )
      invalid();
    this.config = Object.freeze({
      accessToken,
      accountId,
      registeredIp: c.registeredIp as string | null,
      algoName: c.algoName as string | null,
    });
  }
  private async request(
    path: string,
    method = "GET",
    query?: URLSearchParams,
    body?: Row
  ): Promise<unknown> {
    const read = method === "GET" && READ_PATHS.has(path);
    if (!read && WRITE_METHODS[path] !== method) invalid();
    const url = new URL(
      path,
      read ? "https://api.upstox.com" : "https://api-hft.upstox.com"
    );
    if (query) url.search = query.toString();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("timeout"));
        }, TIMEOUT_MS);
      });
      const operation = async () => {
        const headers: Record<string, string> = {
          Accept: "application/json",
          Authorization: `Bearer ${this.config.accessToken}`,
        };
        if (body) headers["Content-Type"] = "application/json";
        if (path === "/v3/user/get-funds-and-margin")
          headers["Api-Version"] = "3.0";
        if (!read && this.config.algoName !== null)
          headers["X-Algo-Name"] = this.config.algoName;
        const response = await this.fetcher(url.toString(), {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
          redirect: "error",
          signal: controller.signal,
        });
        if (
          !response.ok ||
          response.redirected ||
          (response.url && response.url !== url.toString())
        )
          invalid();
        if (
          !/^application\/(?:json|[a-z0-9.+-]+\+json)(?:\s*;|$)/i.test(
            response.headers.get("content-type") ?? ""
          )
        )
          invalid();
        const length = response.headers.get("content-length");
        if (
          length !== null &&
          (!/^\d+$/.test(length) || Number(length) > MAX_RESPONSE_BYTES)
        )
          invalid();
        if (!response.body) invalid();
        reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          size += next.value.byteLength;
          if (size > MAX_RESPONSE_BYTES) invalid();
          chunks.push(next.value);
        }
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        return JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes)
        ) as unknown;
      };
      return await Promise.race([operation(), deadline]);
    } catch {
      // Never expose credentials, transport exceptions, URLs, or broker error bodies.
      throw new Error(
        method === "GET"
          ? "Broker read failed safely."
          : "Broker mutation outcome is uncertain; reconcile before any further mutation."
      );
    } finally {
      if (timer) clearTimeout(timer);
      controller.abort();
      if (reader) void reader.cancel().catch(() => undefined);
    }
  }
  async snapshot(): Promise<BrokerSnapshot> {
    this.sellAuthorized = false;
    this.observedOrders.clear();
    const startedAt = integer(this.now(), 0, Number.MAX_SAFE_INTEGER);
    const profile = row(data(await this.request("/v2/user/profile")));
    if (
      profile.broker !== "UPSTOX" ||
      profile.user_type !== "individual" ||
      bool(profile.is_active) !== true ||
      text(profile.user_id) !== this.config.accountId
    )
      invalid();
    for (const [field, expected] of [
      ["exchanges", "NSE"],
      ["products", "D"],
      ["order_types", "LIMIT"],
    ]) {
      const values = list(profile[field]).map(value => text(value));
      if (!values.includes(expected)) invalid();
    }
    const poa = bool(profile.poa);
    const ddpi = bool(profile.ddpi);
    const sellAuthorized = poa || ddpi;
    const [
      ipResult,
      switchResult,
      fundsResult,
      bookResult,
      tradeResult,
      positionResult,
      holdingResult,
    ] = await Promise.all([
      this.config.registeredIp === null
        ? Promise.resolve(null)
        : this.request("/v2/user/ip"),
      this.request("/v2/user/kill-switch"),
      this.request("/v3/user/get-funds-and-margin"),
      this.request("/v2/order/retrieve-all"),
      this.request("/v2/order/trades/get-trades-for-day"),
      this.request("/v2/portfolio/short-term-positions"),
      this.request("/v2/portfolio/long-term-holdings"),
    ]);
    if (this.config.registeredIp !== null) {
      const ip = row(data(ipResult));
      const primary = text(ip.primary_ip, 45);
      if (!isIP(primary)) invalid();
      const secondary = ip.secondary_ip;
      if (
        secondary !== undefined &&
        secondary !== null &&
        (typeof secondary !== "string" || !isIP(secondary))
      )
        invalid();
      // An address match only: this is NOT proof of our actual outbound egress IP.
      if (
        this.config.registeredIp !== primary &&
        this.config.registeredIp !== secondary
      )
        invalid();
    }
    const switches = rows(switchResult);
    for (const s of switches) {
      text(s.segment);
      choice(s.segment_status, ["ACTIVE", "INACTIVE"]);
      bool(s.kill_switch_enabled);
    }
    const nse = switches.filter(s => s.segment === "NSE_EQ");
    if (nse.length !== 1) invalid();
    const brokerKillSwitch =
      nse[0].segment_status !== "ACTIVE" || bool(nse[0].kill_switch_enabled);
    const funds = row(data(fundsResult));
    const cash = row(row(funds.available_to_trade).cash_available_to_trade);
    const availableCashPaise = paise(cash.total, false, true);
    const orders = unique(
      rows(bookResult, true).map(parseOrder),
      o => o.orderId
    );
    const trades = unique(rows(tradeResult).map(parseTrade), t =>
      JSON.stringify([t.orderId, t.tradeId])
    );
    const positions = unique(rows(positionResult).map(parsePosition), p =>
      JSON.stringify([p.instrumentToken, p.product])
    );
    const holdings = unique(rows(holdingResult).map(parseHolding), h => h.isin);
    const observedAt = integer(this.now(), startedAt, Number.MAX_SAFE_INTEGER);
    this.sellAuthorized = sellAuthorized;
    // Copy rows so a caller cannot mutate the reduction baseline.
    this.observedOrders = new Map(orders.map(o => [o.orderId, { ...o }]));
    return {
      startedAt,
      observedAt,
      availableCashPaise,
      orders,
      trades,
      positions,
      holdings,
      brokerKillSwitch,
      sellAuthorized,
    };
  }
  async instrument(instrumentKey: string): Promise<BrokerInstrument> {
    const exact = key(instrumentKey);
    const isin = exact.slice(7);
    const result = await this.request(
      "/v2/instruments/search",
      "GET",
      new URLSearchParams({
        query: isin,
        exchanges: "NSE",
        segments: "EQ",
        records: "30",
        page_number: "1",
      })
    );
    const instruments = rows(result);
    const page = row(row(row(result).meta_data).page);
    if (
      integer(page.page_number, 1) !== 1 ||
      integer(page.total_pages, 1) !== 1 ||
      integer(page.total_records) !== instruments.length ||
      integer(page.records, 1, 30) !== 30
    )
      invalid();
    const matches = instruments.filter(
      r => r.instrument_key === exact && r.isin === isin
    );
    if (matches.length !== 1) invalid();
    const r = matches[0];
    if (
      r.exchange !== "NSE" ||
      r.segment !== "NSE_EQ" ||
      r.instrument_type !== "EQ" ||
      r.security_type !== "NORMAL" ||
      integer(r.lot_size, 1) !== 1
    )
      invalid();
    return {
      tickPaise: integer(r.tick_size, 1),
      freezeQuantity: integer(r.freeze_quantity, 1),
    };
  }
  async place(input: Parameters<BrokerClient["place"]>[0]) {
    const instrumentToken = key(input.instrumentToken);
    if (input.side !== "buy" && input.side !== "sell") invalid();
    const quantity = integer(input.quantity, 1, MAX_SHARES);
    const pricePaise = integer(input.pricePaise, 1, Number.MAX_SAFE_INTEGER);
    if (!TAG.test(text(input.tag, 40))) invalid();
    if (input.side === "sell" && !this.sellAuthorized)
      throw new Error(
        "Unattended delivery sells require verified POA or DDPI authority."
      );
    const result = await this.request("/v3/order/place", "POST", undefined, {
      instrument_token: instrumentToken,
      transaction_type: input.side === "buy" ? "BUY" : "SELL",
      quantity,
      price: rupees(pricePaise),
      tag: input.tag,
      product: "D",
      order_type: "LIMIT",
      validity: "DAY",
      disclosed_quantity: 0,
      trigger_price: 0,
      is_amo: false,
      slice: false,
    });
    const ids = list(row(data(result)).order_ids);
    if (ids.length !== 1) invalid();
    return { orderId: id(ids[0]), latencyMs: latency(result) };
  }
  async cancel(orderId: string) {
    const exact = id(orderId);
    const result = await this.request(
      "/v3/order/cancel",
      "DELETE",
      new URLSearchParams({ order_id: exact })
    );
    if (id(row(data(result)).order_id) !== exact) invalid();
    this.observedOrders.delete(exact);
    return { orderId: exact, latencyMs: latency(result) };
  }
  async reduce(input: Parameters<BrokerClient["reduce"]>[0]) {
    const exact = id(input.orderId);
    const quantity = integer(input.quantity, 1, MAX_SHARES);
    const pricePaise = integer(input.pricePaise, 1, Number.MAX_SAFE_INTEGER);
    const baseline = this.observedOrders.get(exact);
    if (
      !baseline ||
      baseline.product !== "D" ||
      baseline.orderType !== "LIMIT" ||
      baseline.validity !== "DAY" ||
      baseline.isAmo ||
      !MODIFIABLE.has(baseline.status) ||
      baseline.pricePaise !== pricePaise ||
      quantity >= baseline.quantity ||
      quantity < baseline.filledQuantity
    )
      invalid();
    // Consume the baseline before dispatch: even uncertain acknowledgements must not be retried.
    this.observedOrders.delete(exact);
    const result = await this.request("/v3/order/modify", "PUT", undefined, {
      order_id: exact,
      quantity,
      price: rupees(pricePaise),
      order_type: "LIMIT",
      validity: "DAY",
      trigger_price: 0,
    });
    if (id(row(data(result)).order_id) !== exact) invalid();
    return { orderId: exact, latencyMs: latency(result) };
  }
}
