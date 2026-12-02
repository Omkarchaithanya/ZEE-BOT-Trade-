import { afterEach, describe, expect, it, vi } from "vitest";
import { UpstoxBrokerAdapter, type BrokerConfig } from "./liveBroker";

const config: BrokerConfig = {
  accessToken: "fixture-token-only",
  accountId: "fixture-account",
  registeredIp: null,
  algoName: null,
};
const instrumentToken = "NSE_EQ|INE002A01018";
const order = {
  order_id: "order-1",
  tag: "bot-1",
  instrument_token: instrumentToken,
  transaction_type: "BUY",
  product: "D",
  order_type: "LIMIT",
  validity: "DAY",
  price: 12.35,
  quantity: 5,
  filled_quantity: 1,
  pending_quantity: 4,
  average_price: 12.345,
  status: "open",
  is_amo: false,
};
const trade = {
  trade_id: "trade-1",
  order_id: "order-1",
  instrument_token: "151064324",
  product: "D",
  transaction_type: "BUY",
  quantity: 1,
  average_price: 12.345,
};
const position = {
  instrument_token: instrumentToken,
  product: "D",
  quantity: -1,
  day_buy_quantity: 1,
  day_sell_quantity: 2,
  realised: -1.005,
  unrealised: 0.015,
};
const holding = {
  isin: "INE002A01018",
  quantity: 10,
  t1_quantity: 2,
  collateral_quantity: 1,
};
const profile = {
  broker: "UPSTOX",
  user_type: "individual",
  user_id: config.accountId,
  is_active: true,
  exchanges: ["NSE", "BSE"],
  products: ["D", "I"],
  order_types: ["LIMIT", "MARKET"],
  poa: false,
  ddpi: true,
};
const kill = {
  segment: "NSE_EQ",
  segment_status: "ACTIVE",
  kill_switch_enabled: false,
};
const success = (data: unknown) => ({ status: "success", data });
const response = (value: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
function fixtures(): Record<string, unknown> {
  return {
    "/v2/user/profile": success({ ...profile }),
    "/v2/user/ip": success({
      primary_ip: "192.0.2.1",
      secondary_ip: "192.0.2.2",
    }),
    "/v2/user/kill-switch": success([{ ...kill }]),
    "/v3/user/get-funds-and-margin": success({
      available_to_trade: {
        total: 999999,
        cash_available_to_trade: { total: 5117.349 },
        pledge_available_to_trade: { total: 999999 },
      },
    }),
    "/v2/order/retrieve-all": success([{ ...order }]),
    "/v2/order/trades/get-trades-for-day": success([{ ...trade }]),
    "/v2/portfolio/short-term-positions": success([{ ...position }]),
    "/v2/portfolio/long-term-holdings": success([{ ...holding }]),
    "/v2/instruments/search": {
      ...success([
        {
          instrument_key: instrumentToken,
          isin: "INE002A01018",
          exchange: "NSE",
          segment: "NSE_EQ",
          instrument_type: "EQ",
          security_type: "NORMAL",
          lot_size: 1,
          tick_size: 5,
          freeze_quantity: 100000,
        },
      ]),
      meta_data: {
        page: { page_number: 1, total_pages: 1, records: 30, total_records: 1 },
      },
    },
    "/v3/order/place": {
      ...success({ order_ids: ["placed-1"] }),
      metadata: { latency: 30 },
    },
    "/v3/order/cancel": {
      ...success({ order_id: "order-1" }),
      metadata: { latency: 20 },
    },
    "/v3/order/modify": {
      ...success({ order_id: "order-1" }),
      metadata: { latency: 10 },
    },
  };
}
function setup(
  overrides: Record<string, unknown> = {},
  cfg: BrokerConfig = config
) {
  const values = { ...fixtures(), ...overrides };
  const fetcher = vi.fn<typeof fetch>(async url => {
    const path = new URL(String(url)).pathname;
    if (!(path in values)) throw new Error("Fixture endpoint not defined");
    return response(values[path]);
  });
  let time = 1000;
  return {
    broker: new UpstoxBrokerAdapter(cfg, fetcher, () => time++),
    fetcher,
    values,
  };
}
const placeInput = {
  instrumentToken,
  side: "buy" as const,
  quantity: 5,
  pricePaise: 1235,
  tag: "bot-1",
};
const reduced = { orderId: "order-1", quantity: 3, pricePaise: 1235 };
afterEach(() => vi.useRealTimers());

describe("strict Upstox read adapter", () => {
  it("normalizes a complete cash-only snapshot and retains literal legacy tokens", async () => {
    const { broker, fetcher } = setup();
    const s = await broker.snapshot();
    expect(s).toEqual({
      startedAt: 1000,
      observedAt: 1001,
      availableCashPaise: 511734,
      sellAuthorized: true,
      brokerKillSwitch: false,
      orders: [
        {
          orderId: "order-1",
          tag: "bot-1",
          instrumentToken,
          side: "buy",
          product: "D",
          orderType: "LIMIT",
          validity: "DAY",
          pricePaise: 1235,
          quantity: 5,
          filledQuantity: 1,
          pendingQuantity: 4,
          averagePricePaise: 1235,
          status: "open",
          isAmo: false,
        },
      ],
      trades: [
        {
          tradeId: "trade-1",
          orderId: "order-1",
          instrumentToken: "151064324",
          product: "D",
          side: "buy",
          quantity: 1,
          pricePaise: 1235,
        },
      ],
      positions: [
        {
          instrumentToken,
          product: "D",
          quantity: -1,
          dayBuyQuantity: 1,
          daySellQuantity: 2,
          realisedPaise: -101,
          unrealisedPaise: 2,
        },
      ],
      holdings: [
        {
          isin: "INE002A01018",
          quantity: 10,
          t1Quantity: 2,
          collateralQuantity: 1,
        },
      ],
    });
    expect(fetcher).toHaveBeenCalledTimes(7);
    for (const [url, init] of fetcher.mock.calls) {
      expect(new URL(String(url)).origin).toBe("https://api.upstox.com");
      expect(init?.method).toBe("GET");
      expect(init?.redirect).toBe("error");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        "Bearer fixture-token-only"
      );
    }
    const fundsCall = fetcher.mock.calls.find(([url]) =>
      String(url).includes("/v3/user/get-funds")
    );
    expect(
      (fundsCall?.[1]?.headers as Record<string, string>)["Api-Version"]
    ).toBe("3.0");
  });
  it("accepts the documented bare order array, empty books, and null averages", async () => {
    const { broker } = setup({
      "/v2/order/retrieve-all": [
        {
          ...order,
          filled_quantity: 0,
          pending_quantity: 5,
          average_price: null,
          tag: null,
        },
      ],
      "/v2/order/trades/get-trades-for-day": success([]),
      "/v2/portfolio/short-term-positions": success([]),
      "/v2/portfolio/long-term-holdings": success([]),
    });
    const s = await broker.snapshot();
    expect(s.orders[0].averagePricePaise).toBeNull();
    expect(s.orders[0].tag).toBeNull();
    expect(s.trades).toEqual([]);
  });
  it("maps unfamiliar order statuses to unknown, never complete", async () => {
    const { broker } = setup({
      "/v2/order/retrieve-all": success([
        { ...order, status: "broker-new-state" },
      ]),
    });
    expect((await broker.snapshot()).orders[0].status).toBe("unknown");
  });
  it.each(["INACTIVE", "ACTIVE"])(
    "treats inactive NSE or enabled switch as blocked (%s)",
    async state => {
      const { broker } = setup({
        "/v2/user/kill-switch": success([
          {
            ...kill,
            segment_status: state,
            kill_switch_enabled: state === "ACTIVE",
          },
        ]),
      });
      expect((await broker.snapshot()).brokerKillSwitch).toBe(true);
    }
  );
  it.each(
    [
      [],
      [kill, kill],
      [{ ...kill, kill_switch_enabled: "false" }],
      [{ ...kill, segment_status: "UNKNOWN" }],
    ].map(entries => ({ entries }))
  )("rejects ambiguous or malformed kill switch %#", async ({ entries }) => {
    await expect(
      setup({ "/v2/user/kill-switch": success(entries) }).broker.snapshot()
    ).rejects.toThrow(/malformed/);
  });
  it.each([
    { broker: "OTHER" },
    { user_type: "business" },
    { user_id: "another-account" },
    { is_active: false },
    { is_active: "true" },
    { exchanges: ["BSE"] },
    { products: ["I"] },
    { order_types: ["MARKET"] },
    { poa: undefined },
    { poa: true, ddpi: undefined },
  ])(
    "fails closed on profile mismatch or incomplete authority %#",
    async patch => {
      const { broker, fetcher } = setup({
        "/v2/user/profile": success({ ...profile, ...patch }),
      });
      await expect(broker.snapshot()).rejects.toThrow(/malformed/);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  );
  it.each(["192.0.2.1", "192.0.2.2"])(
    "checks optional primary/secondary address match (%s)",
    async registeredIp => {
      const { broker, fetcher } = setup({}, { ...config, registeredIp });
      await expect(broker.snapshot()).resolves.toMatchObject({
        sellAuthorized: true,
      });
      expect(
        fetcher.mock.calls.some(
          ([url]) => new URL(String(url)).pathname === "/v2/user/ip"
        )
      ).toBe(true);
    }
  );
  it("fails IP mismatches and malformed address data", async () => {
    const cfg = { ...config, registeredIp: "192.0.2.9" };
    await expect(setup({}, cfg).broker.snapshot()).rejects.toThrow(/malformed/);
    await expect(
      setup(
        { "/v2/user/ip": success({ primary_ip: "host.example" }) },
        cfg
      ).broker.snapshot()
    ).rejects.toThrow(/malformed/);
  });
  it("allows read-only without POA/DDPI but blocks unattended sells before fetch", async () => {
    const { broker, fetcher } = setup({
      "/v2/user/profile": success({ ...profile, ddpi: false }),
    });
    expect((await broker.snapshot()).sellAuthorized).toBe(false);
    fetcher.mockClear();
    await expect(broker.place({ ...placeInput, side: "sell" })).rejects.toThrow(
      /POA or DDPI/
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("accepts POA alone and forgets authority after any failed snapshot", async () => {
    const { broker, values, fetcher } = setup({
      "/v2/user/profile": success({ ...profile, poa: true, ddpi: false }),
    });
    expect((await broker.snapshot()).sellAuthorized).toBe(true);
    await expect(
      broker.place({ ...placeInput, side: "sell" })
    ).resolves.toMatchObject({ orderId: "placed-1" });
    values["/v2/portfolio/long-term-holdings"] = success(null);
    await expect(broker.snapshot()).rejects.toThrow();
    fetcher.mockClear();
    await expect(broker.place({ ...placeInput, side: "sell" })).rejects.toThrow(
      /POA or DDPI/
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    "/v2/order/retrieve-all",
    "/v2/order/trades/get-trades-for-day",
    "/v2/portfolio/short-term-positions",
    "/v2/portfolio/long-term-holdings",
  ])("never silently replaces malformed %s with an empty book", async path => {
    for (const bad of [
      {},
      success(null),
      success({}),
      { status: "error", data: [] },
    ])
      await expect(setup({ [path]: bad }).broker.snapshot()).rejects.toThrow();
  });
  it("rejects duplicate orders and order-scoped duplicate trades", async () => {
    await expect(
      setup({
        "/v2/order/retrieve-all": success([order, order]),
      }).broker.snapshot()
    ).rejects.toThrow();
    await expect(
      setup({
        "/v2/order/trades/get-trades-for-day": success([trade, trade]),
      }).broker.snapshot()
    ).rejects.toThrow();
    const s = await setup({
      "/v2/order/trades/get-trades-for-day": success([
        trade,
        { ...trade, order_id: "order-2" },
      ]),
    }).broker.snapshot();
    expect(s.trades).toHaveLength(2);
  });
  it.each([
    { quantity: -1 },
    { quantity: 1.5 },
    { quantity: "5" },
    { quantity: Number.MAX_SAFE_INTEGER },
    { filled_quantity: 6 },
    { pending_quantity: 5 },
    { filled_quantity: -1 },
    { price: -1 },
    { price: "12.35" },
    { average_price: undefined },
    { average_price: 0 },
    { transaction_type: "SHORT" },
    { product: "LEVERAGED" },
    { order_type: "UNKNOWN" },
    { is_amo: "false" },
    { tag: undefined },
  ])("rejects malformed order fields %#", async patch => {
    await expect(
      setup({
        "/v2/order/retrieve-all": success([{ ...order, ...patch }]),
      }).broker.snapshot()
    ).rejects.toThrow();
  });
  it("rejects negative non-net quantities and unsafe P&L", async () => {
    await expect(
      setup({
        "/v2/order/trades/get-trades-for-day": success([
          { ...trade, quantity: -1 },
        ]),
      }).broker.snapshot()
    ).rejects.toThrow();
    await expect(
      setup({
        "/v2/portfolio/short-term-positions": success([
          { ...position, day_buy_quantity: -1 },
        ]),
      }).broker.snapshot()
    ).rejects.toThrow();
    await expect(
      setup({
        "/v2/portfolio/short-term-positions": success([
          { ...position, realised: 1e20 },
        ]),
      }).broker.snapshot()
    ).rejects.toThrow();
    await expect(
      setup({
        "/v2/portfolio/long-term-holdings": success([
          { ...holding, t1_quantity: -1 },
        ]),
      }).broker.snapshot()
    ).rejects.toThrow();
  });
  it.each([0, 0.29, 1.005, 1e-7, 5117.34])(
    "safely floors documented decimal cash %s",
    async amount => {
      const { broker } = setup({
        "/v3/user/get-funds-and-margin": success({
          available_to_trade: { cash_available_to_trade: { total: amount } },
        }),
      });
      const expected = new Map([
        [0, 0],
        [0.29, 29],
        [1.005, 100],
        [1e-7, 0],
        [5117.34, 511734],
      ]);
      expect((await broker.snapshot()).availableCashPaise).toBe(
        expected.get(amount)
      );
    }
  );
  it.each([
    {},
    { available_to_trade: { total: 900 } },
    { available_to_trade: { cash_available_to_trade: { total: "100" } } },
    { available_to_trade: { cash_available_to_trade: { total: -1 } } },
    { available_to_trade: { cash_available_to_trade: { total: 1e20 } } },
  ])("never substitutes aggregate or pledged funds %#", async funds => {
    await expect(
      setup({
        "/v3/user/get-funds-and-margin": success(funds),
      }).broker.snapshot()
    ).rejects.toThrow();
  });
});

describe("exact instrument lookup", () => {
  it("searches the ISIN with fixed NSE EQ filters and returns tick size already in paise", async () => {
    const { broker, fetcher } = setup();
    expect(await broker.instrument(instrumentToken)).toEqual({
      tickPaise: 5,
      freezeQuantity: 100000,
    });
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.origin + url.pathname).toBe(
      "https://api.upstox.com/v2/instruments/search"
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      query: "INE002A01018",
      exchanges: "NSE",
      segments: "EQ",
      records: "30",
      page_number: "1",
    });
  });
  it.each([
    { isin: "INE002A01019" },
    { instrument_key: "NSE_EQ|OTHER" },
    { exchange: "BSE" },
    { segment: "NSE_FO" },
    { instrument_type: "BE" },
    { security_type: "SME" },
    { security_type: undefined },
    { lot_size: 2 },
    { tick_size: 0.5 },
    { tick_size: 0 },
    { tick_size: "5" },
    { freeze_quantity: -1 },
    { freeze_quantity: 1.5 },
  ])("rejects wrong identity, type, units or freeze size %#", async patch => {
    const { broker, values } = setup();
    const r = values["/v2/instruments/search"] as any;
    Object.assign(r.data[0], patch);
    await expect(broker.instrument(instrumentToken)).rejects.toThrow();
  });
  it("rejects multiple matches and incomplete search pagination", async () => {
    const { broker, values } = setup();
    const r = values["/v2/instruments/search"] as any;
    r.data.push({ ...r.data[0] });
    r.meta_data.page.total_records = 2;
    await expect(broker.instrument(instrumentToken)).rejects.toThrow();
    r.data.pop();
    r.meta_data.page.total_records = 1;
    r.meta_data.page.total_pages = 2;
    await expect(broker.instrument(instrumentToken)).rejects.toThrow();
  });
  it.each([
    "https://evil.example",
    "NSE_EQ|INE002A01018?host=evil",
    "NSE_FO|123",
    "151064324",
  ])(
    "rejects mutation/search keys without performing a fetch (%s)",
    async bad => {
      const { broker, fetcher } = setup();
      await expect(broker.instrument(bad)).rejects.toThrow();
      expect(fetcher).not.toHaveBeenCalled();
    }
  );
});

describe("single-shot V3 mutations", () => {
  it("sends only delivery LIMIT DAY non-AMO non-sliced placement", async () => {
    const { broker, fetcher } = setup(
      {},
      { ...config, algoName: "Approved Algo" }
    );
    expect(await broker.place(placeInput)).toEqual({
      orderId: "placed-1",
      latencyMs: 30,
    });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://api-hft.upstox.com/v3/order/place");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect((init?.headers as Record<string, string>)["X-Algo-Name"]).toBe(
      "Approved Algo"
    );
    expect(JSON.parse(init?.body as string)).toEqual({
      quantity: 5,
      price: 12.35,
      tag: "bot-1",
      instrument_token: instrumentToken,
      transaction_type: "BUY",
      product: "D",
      order_type: "LIMIT",
      validity: "DAY",
      disclosed_quantity: 0,
      trigger_price: 0,
      is_amo: false,
      slice: false,
    });
  });
  it("omits X-Algo-Name unless explicitly configured", async () => {
    const { broker, fetcher } = setup();
    await broker.place(placeInput);
    expect(fetcher.mock.calls[0][1]?.headers).not.toHaveProperty("X-Algo-Name");
  });
  it("ignores extra runtime fields rather than forwarding leverage/stops/hosts", async () => {
    const { broker, fetcher } = setup();
    await broker.place({
      ...placeInput,
      product: "MTF",
      orderType: "SL",
      trigger_price: 10,
      apiBaseUrl: "https://evil.example",
    } as any);
    const body = JSON.parse(fetcher.mock.calls[0][1]?.body as string);
    expect(body.product).toBe("D");
    expect(body.order_type).toBe("LIMIT");
    expect(body.trigger_price).toBe(0);
  });
  it.each([
    { quantity: 6 },
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 1.5 },
    { pricePaise: 0 },
    { pricePaise: -1 },
    { pricePaise: 12.5 },
    { pricePaise: Infinity },
    { tag: "x".repeat(41) },
    { tag: "bad\r\nheader" },
    { tag: "" },
    { side: "short" },
    { instrumentToken: "NSE_FO|123" },
  ])("rejects unsafe placement %# before dispatch", async patch => {
    const { broker, fetcher } = setup();
    await expect(
      broker.place({ ...placeInput, ...patch } as any)
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { order_ids: [] },
    { order_ids: ["a", "b"] },
    { order_id: "a" },
    { order_ids: [123] },
    { order_ids: ["unsafe?id"] },
  ])("rejects non-exact placement acknowledgement %#", async ack => {
    const { broker, fetcher } = setup({ "/v3/order/place": success(ack) });
    await expect(broker.place(placeInput)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("uses DELETE query cancellation with no body and exact ID acknowledgement", async () => {
    const { broker, fetcher } = setup();
    expect(await broker.cancel("order-1")).toEqual({
      orderId: "order-1",
      latencyMs: 20,
    });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(
      "https://api-hft.upstox.com/v3/order/cancel?order_id=order-1"
    );
    expect(init?.method).toBe("DELETE");
    expect(init?.body).toBeUndefined();
    const bad = setup({
      "/v3/order/cancel": success({ order_id: "another-order" }),
    });
    await expect(bad.broker.cancel("order-1")).rejects.toThrow();
    expect(bad.fetcher).toHaveBeenCalledTimes(1);
  });
  it("reduces desired total quantity at unchanged price against observed baseline", async () => {
    const { broker, fetcher } = setup();
    await broker.snapshot();
    fetcher.mockClear();
    expect(await broker.reduce(reduced)).toEqual({
      orderId: "order-1",
      latencyMs: 10,
    });
    expect(fetcher.mock.calls[0][0]).toBe(
      "https://api-hft.upstox.com/v3/order/modify"
    );
    expect(fetcher.mock.calls[0][1]?.method).toBe("PUT");
    expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string)).toEqual({
      order_id: "order-1",
      quantity: 3,
      price: 12.35,
      order_type: "LIMIT",
      validity: "DAY",
      trigger_price: 0,
    });
    await expect(broker.reduce({ ...reduced, quantity: 2 })).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    { quantity: 5 },
    { quantity: 6 },
    { quantity: 0 },
    { quantity: 0.5 },
    { pricePaise: 1236 },
    { orderId: "not-observed" },
  ])("rejects non-reducing changes %#", async patch => {
    const { broker, fetcher } = setup();
    await broker.snapshot();
    fetcher.mockClear();
    await expect(broker.reduce({ ...reduced, ...patch })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { status: "complete" },
    { status: "unknown-state" },
    { product: "I" },
    { is_amo: true },
    { order_type: "MARKET" },
    { validity: "IOC" },
    { filled_quantity: 4, pending_quantity: 1 },
  ])("rejects unsupported reduction baseline %#", async patch => {
    const { broker, fetcher } = setup({
      "/v2/order/retrieve-all": success([{ ...order, ...patch }]),
    });
    await broker.snapshot();
    fetcher.mockClear();
    await expect(broker.reduce(reduced)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not permit callers to mutate the observed reduction baseline", async () => {
    const { broker, fetcher } = setup();
    const s = await broker.snapshot();
    s.orders[0].pricePaise = 1;
    s.orders[0].quantity = 100;
    fetcher.mockClear();
    await expect(
      broker.reduce({ ...reduced, pricePaise: 1 })
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("consumes reduction baseline on mismatched acknowledgement and never retries", async () => {
    const { broker, fetcher } = setup({
      "/v3/order/modify": success({ order_id: "other" }),
    });
    await broker.snapshot();
    fetcher.mockClear();
    await expect(broker.reduce(reduced)).rejects.toThrow();
    await expect(broker.reduce(reduced)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("allows absent metadata, rejects malformed latency", async () => {
    expect(
      await setup({
        "/v3/order/place": success({ order_ids: ["a"] }),
      }).broker.place(placeInput)
    ).toEqual({ orderId: "a", latencyMs: null });
    await expect(
      setup({
        "/v3/order/place": {
          ...success({ order_ids: ["a"] }),
          metadata: { latency: -1 },
        },
      }).broker.place(placeInput)
    ).rejects.toThrow();
  });
});

describe("transport bounds and safe public errors", () => {
  it.each([301, 302, 400, 401, 429, 500, 503])(
    "never exposes HTTP %s broker errors or retries",
    async status => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        response(
          { errors: [{ message: "fixture-token-only secret account data" }] },
          { status }
        )
      );
      const broker = new UpstoxBrokerAdapter(config, fetcher);
      await expect(broker.place(placeInput)).rejects.toThrow(
        "Broker mutation outcome is uncertain; reconcile before any further mutation."
      );
      expect(fetcher).toHaveBeenCalledTimes(1);
      await expect(broker.snapshot()).rejects.toThrow(
        "Broker read failed safely."
      );
    }
  );
  it("redacts injected transport exceptions", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => {
      throw new Error("fixture-token-only https://secret account details");
    });
    const broker = new UpstoxBrokerAdapter(config, fetcher);
    await expect(broker.cancel("order-1")).rejects.toThrow(
      "Broker mutation outcome is uncertain; reconcile before any further mutation."
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    () =>
      new Response("secret non-JSON", {
        headers: { "Content-Type": "application/json" },
      }),
    () => new Response("{}", { headers: { "Content-Type": "text/html" } }),
    () =>
      response(
        {},
        {
          headers: {
            "Content-Type": "application/json",
            "Content-Length": "1048577",
          },
        }
      ),
    () =>
      new Response("x".repeat(1048577), {
        headers: { "Content-Type": "application/json" },
      }),
    () =>
      new Response(new Uint8Array([0xff]), {
        headers: { "Content-Type": "application/json" },
      }),
  ])(
    "rejects malformed, wrong-type, oversized or invalid UTF-8 responses %#",
    async factory => {
      const fetcher = vi.fn<typeof fetch>(async () => factory());
      await expect(
        new UpstoxBrokerAdapter(config, fetcher).snapshot()
      ).rejects.toThrow("Broker read failed safely.");
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  );
  it("rejects followed redirects even if a fetch implementation ignores redirect:error", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => {
      const r = response(success(profile));
      Object.defineProperty(r, "redirected", { value: true });
      return r;
    });
    await expect(
      new UpstoxBrokerAdapter(config, fetcher).snapshot()
    ).rejects.toThrow("Broker read failed safely.");
  });
  it("hard-times out an injected fetch that ignores abort and never retries mutation", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>(
      () => new Promise<Response>(() => undefined)
    );
    const promise = new UpstoxBrokerAdapter(config, fetcher).place(placeInput);
    const assertion = expect(promise).rejects.toThrow(
      "Broker mutation outcome is uncertain; reconcile before any further mutation."
    );
    await vi.advanceTimersByTimeAsync(4000);
    await assertion;
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
  it("times out a stalled response body too", async () => {
    vi.useFakeTimers();
    let cancelled = false;
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"status":'));
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { "Content-Type": "application/json" } }
        )
    );
    const promise = new UpstoxBrokerAdapter(config, fetcher).snapshot();
    const assertion = expect(promise).rejects.toThrow(
      "Broker read failed safely."
    );
    await vi.advanceTimersByTimeAsync(4000);
    await assertion;
    expect(cancelled).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    { accessToken: "" },
    { accessToken: "unsafe\r\nheader" },
    { accountId: "" },
    { registeredIp: "https://evil.example" },
    { algoName: "bad\r\nheader" },
  ])("validates configuration without leaking its fields %#", patch => {
    const fetcher = vi.fn<typeof fetch>();
    expect(
      () => new UpstoxBrokerAdapter({ ...config, ...patch }, fetcher)
    ).toThrow(/unsupported or malformed/);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
