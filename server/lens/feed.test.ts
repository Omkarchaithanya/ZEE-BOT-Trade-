import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UpstoxFeed, validatedSocketUrl, STALE_MS } from "./feed";
import { decodeFeed, feedResponseType } from "./upstoxProto";
import {
  INSTRUMENTS,
  completedCandles,
  istDate,
} from "../../shared/lensMarket";
import { validatePaperQuote } from "./paper";

const START = Date.parse("2026-12-01T04:30:00.000Z"); // Tuesday, 10:00 IST
const KEY = "NSE_EQ|INE002A01018";
const INDEX = "NSE_INDEX|Nifty 50";
const URL =
  "wss://feed.upstox.com/market-data-feeder/v3/upstox-developer-api/feeds?requestId=fixture&code=single-use";
class FakeSocket extends EventEmitter {
  readyState = 1;
  send = vi.fn();
  terminate = vi.fn(() => {
    this.readyState = 3;
    this.emit("close");
  });
}
function wire(object: any) {
  return Buffer.from(
    feedResponseType.encode(feedResponseType.fromObject(object)).finish()
  );
}
function update(
  at: number,
  opts: {
    key?: string;
    tradeAt?: number;
    type?: string;
    body?: any;
    bars?: any[];
  } = {}
) {
  const index = opts.key === INDEX;
  const body = opts.body ?? {
    ltpc: { ltp: 1500, ltt: opts.tradeAt ?? at, cp: 1480 },
    ...(index
      ? {}
      : {
          vtt: 1000,
          marketLevel: {
            bidAskQuote: [
              { bidP: 1499, bidQ: 100, askP: 1501, askQ: 110 },
              { bidP: 1498, bidQ: 150, askP: 1502, askQ: 120 },
            ],
          },
        }),
    marketOHLC: { ohlc: opts.bars ?? [] },
  };
  return {
    type: opts.type ?? "live_feed",
    currentTs: at,
    feeds: {
      [opts.key ?? KEY]: {
        requestMode: "full_d5",
        fullFeed: { [index ? "indexFF" : "marketFF"]: body },
      },
    },
  };
}
function info(
  at: number,
  segmentStatus: any = { NSE_EQ: "NORMAL_OPEN", NSE_INDEX: "NORMAL_OPEN" },
  extra: any = {}
) {
  return {
    type: "market_info",
    currentTs: at,
    marketInfo: { segmentStatus, ...extra },
  };
}
function candle(ts: number, interval = "I1") {
  return {
    interval,
    ts,
    open: 1500,
    high: 1510,
    low: 1490,
    close: 1501,
    vol: 100,
  };
}
const engines: UpstoxFeed[] = [];
async function fixture(configured = true) {
  let token: string | undefined = configured ? "server-secret" : undefined;
  const sockets: FakeSocket[] = [];
  const fetcher = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      status: "success",
      data: { authorized_redirect_uri: URL },
    }),
  })) as any;
  const factory = vi.fn(() => {
    const s = new FakeSocket();
    sockets.push(s);
    return s as any;
  });
  const engine = new UpstoxFeed({
    fetch: fetcher,
    socket: factory,
    token: () => token,
  });
  engines.push(engine);
  const snapshot = (symbol = "RELIANCE", allowed = true, now = Date.now()) =>
    engine.snapshot(symbol, allowed, now);
  const emit = (packet: any) =>
    sockets.at(-1)!.emit("message", wire(packet), true);
  const open = async () => {
    snapshot();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    sockets.at(-1)!.emit("open");
  };
  const live = async () => {
    await open();
    emit(info(Date.now()));
    emit(update(Date.now()));
    vi.advanceTimersByTime(1);
    emit(update(Date.now()));
  };
  return {
    engine,
    sockets,
    fetcher,
    factory,
    snapshot,
    emit,
    open,
    live,
    setToken: (value?: string) => {
      token = value;
    },
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => {
  engines.splice(0).forEach(e => e.stop());
  vi.useRealTimers();
});

describe("official portable protobuf schema", () => {
  it("decodes official V3 nested full feed, I1, wrappers and market status", () => {
    const body = update(START, { bars: [candle(START - 60_000)] });
    body.feeds[KEY].fullFeed.marketFF.ltpc.iep = { value: 1501 };
    const decoded = decodeFeed(wire(body));
    expect(decoded.type).toBe("live_feed");
    expect(decoded.feeds[KEY].fullFeed.marketFF.ltpc.ltt).toBe(START);
    expect(decoded.feeds[KEY].fullFeed.marketFF.ltpc.iep.value).toBe(1501);
    expect(
      decoded.feeds[KEY].fullFeed.marketFF.marketOHLC.ohlc[0].interval
    ).toBe("I1");
    expect(decodeFeed(wire(info(START))).marketInfo.segmentStatus.NSE_EQ).toBe(
      "NORMAL_OPEN"
    );
  });
  it("preserves exact watchlist ordering and IST date boundaries", () => {
    expect(INSTRUMENTS.map(i => i.symbol)).toEqual([
      "NIFTY",
      "BANKNIFTY",
      "INDIA VIX",
      "RELIANCE",
      "TCS",
      "INFY",
      "HDFCBANK",
      "ICICIBANK",
      "SBIN",
      "BHARTIARTL",
      "LT",
    ]);
    expect(
      INSTRUMENTS.filter(i => i.kind === "equity").every(i => i.casEligible)
    ).toBe(true);
    expect(istDate(Date.parse("2026-11-30T19:00:00Z"))).toBe("2026-12-01");
  });
});

describe("fail-closed private feed lifecycle", () => {
  it("does not authorize unconfigured or disallowed reads", async () => {
    const f = await fixture(false);
    expect(f.snapshot().state).toBe("unconfigured");
    f.setToken("secret");
    expect(f.snapshot("RELIANCE", false).state).toBe("restricted");
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.snapshot("UNKNOWN").state).toBe("restricted");
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("uses one server-side authorization and a binary full subscription for repeated reads", async () => {
    const f = await fixture();
    await f.open();
    f.snapshot();
    f.snapshot("NIFTY");
    f.snapshot();
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    expect(f.fetcher.mock.calls[0][0]).toBe(
      "https://api.upstox.com/v3/feed/market-data-feed/authorize"
    );
    expect(f.fetcher.mock.calls[0][1].headers.Authorization).toBe(
      "Bearer server-secret"
    );
    expect(f.fetcher.mock.calls[0][1].redirect).toBe("error");
    expect(f.factory).toHaveBeenCalledWith(URL);
    const [payload, options] = f.sockets[0].send.mock.calls[0];
    expect(Buffer.isBuffer(payload)).toBe(true);
    expect(options).toEqual({ binary: true });
    expect(JSON.parse(payload.toString()).data).toEqual({
      mode: "full",
      instrumentKeys: INSTRUMENTS.map(i => i.key),
    });
  });
  it("quarantines the first per-key frame even when marked live_feed", async () => {
    const f = await fixture();
    await f.open();
    f.emit(info(START));
    f.emit(update(START));
    expect(f.snapshot().state).toBe("connecting");
    expect(
      f.snapshot().quotes.find(q => q.symbol === "RELIANCE")
    ).toMatchObject({
      price: null,
      depth: [],
      previousClose: null,
      volume: null,
      spreadBps: null,
    });
    f.emit(update(START));
    expect(f.snapshot().state).toBe("connecting");
    vi.advanceTimersByTime(1);
    f.emit(update(Date.now()));
    expect(f.snapshot().state).toBe("live");
    f.emit(update(Date.now(), { key: INDEX }));
    expect(f.snapshot("NIFTY").state).toBe("connecting");
    vi.advanceTimersByTime(1);
    f.emit(update(Date.now(), { key: INDEX }));
    expect(f.snapshot("NIFTY").state).toBe("live");
  });
  it("never leaks cached private quotes or bars to denied callers", async () => {
    const f = await fixture();
    await f.live();
    f.emit(update(Date.now(), { bars: [candle(START - 60_000)] }));
    const denied = f.snapshot("RELIANCE", false);
    expect(denied.bars).toEqual([]);
    expect(
      denied.quotes.every(
        q => q.price === null && q.depth.length === 0 && q.providerAt === null
      )
    ).toBe(true);
    expect(f.snapshot().state).toBe("live");
  });
  it("requires market segment status and refuses exchange-closed and CAS phases", async () => {
    const f = await fixture();
    await f.open();
    f.emit(update(START));
    vi.advanceTimersByTime(1);
    f.emit(update(Date.now()));
    expect(f.snapshot().state).toBe("connecting");
    f.emit(info(Date.now(), { NSE_EQ: "NORMAL_CLOSE" }));
    expect(f.snapshot().state).toBe("closed");
    expect(
      f.snapshot().quotes.find(q => q.symbol === "RELIANCE")
    ).toMatchObject({ price: null, depth: [] });
    f.emit(
      info(
        Date.now(),
        { NSE_EQ: "NORMAL_OPEN" },
        {
          casMarketStatus: {
            NSE_EQ: { status: "CTS_CLOSE", updatedTime: Date.now() },
          },
        }
      )
    );
    expect(f.snapshot().state).toBe("closed");
    f.emit(info(Date.now()));
    expect(f.snapshot().state).toBe("connecting");
    vi.advanceTimersByTime(1);
    f.emit(update(Date.now()));
    expect(f.snapshot().state).toBe("live");
  });
  it("refuses CAS equities at 15:15 and indices at 15:30, weekends, and pre-open", async () => {
    const f = await fixture();
    await f.live();
    for (const time of [
      "2026-12-01T03:44:59Z",
      "2026-12-05T04:30:00Z",
      "2026-12-01T09:45:00Z",
    ]) {
      expect(f.snapshot("RELIANCE", true, Date.parse(time)).state).toBe(
        "closed"
      );
    }
    expect(
      f.snapshot("NIFTY", true, Date.parse("2026-12-01T10:00:00Z")).state
    ).toBe("closed");
  });
  it("does not treat heartbeat, status, or provider time as a fresh trade", async () => {
    const f = await fixture();
    await f.live();
    vi.advanceTimersByTime(STALE_MS);
    f.sockets[0].emit("ping");
    f.sockets[0].emit("pong");
    f.emit(info(Date.now()));
    expect(f.snapshot().state).toBe("stale");
    f.emit(update(Date.now(), { tradeAt: START }));
    expect(f.snapshot().state).toBe("stale");
    expect(
      f.snapshot().quotes.find(q => q.symbol === "RELIANCE")
    ).toMatchObject({ price: null, depth: [], spreadBps: null, volume: null });
    expect(
      f.snapshot().quotes.find(q => q.symbol === "RELIANCE")!.exchangeAt
    ).toBe(START + 1); // older trade rejected
  });
  it("rejects future, malformed, and out-of-order timestamps without refreshing freshness", async () => {
    const f = await fixture();
    await f.live();
    const before = f.snapshot().quotes.find(q => q.symbol === "RELIANCE")!;
    f.emit(update(Date.now() + 1000));
    f.emit(update(START));
    expect(
      f.snapshot().quotes.find(q => q.symbol === "RELIANCE")!.providerAt
    ).toBe(before.providerAt);
    f.engine.ingest(update(Date.now(), { tradeAt: Date.now() + 1 }));
    expect(f.snapshot().state).toBe("restricted");
    f.engine.ingest(
      update(Date.now(), { body: { ltpc: { ltp: 1500, ltt: "nonsense" } } })
    );
    expect(f.snapshot().state).not.toBe("live");
  });
  it("retains fresh trade and volume but blocks fills on crossed, missing, negative, or unordered depth", async () => {
    const f = await fixture();
    await f.live();
    for (const rows of [
      [],
      [{ bidP: 1502, askP: 1501, bidQ: 1, askQ: 2 }],
      [{ bidP: 1499, askP: 1501, bidQ: -1, askQ: 2 }],
      [{ bidP: 1499, askP: 1501, bidQ: 1 }],
      [
        { bidP: 1499, askP: 1501, bidQ: 1, askQ: 2 },
        { bidP: 1500, askP: 1502, bidQ: 1, askQ: 2 },
      ],
    ]) {
      vi.advanceTimersByTime(1);
      f.emit(
        update(Date.now(), {
          body: {
            ltpc: { ltp: 1500, ltt: Date.now(), cp: 1480 },
            vtt: 1234,
            marketLevel: { bidAskQuote: rows },
          },
        })
      );
      const snap = f.snapshot();
      const quote = snap.quotes.find(q => q.symbol === "RELIANCE");
      expect(snap.state).toBe("live");
      expect(quote).toMatchObject({
        price: 1500,
        volume: 1234,
        depth: [],
        spreadBps: null,
      });
      expect(validatePaperQuote("RELIANCE", quote, Date.now())).toBe(
        "Two-sided positive book required"
      );
    }
  });
  it("copies returned data to protect the internal cache", async () => {
    const f = await fixture();
    await f.live();
    const q = f.snapshot().quotes.find(q => q.symbol === "RELIANCE")!;
    q.price = 1;
    q.depth[0].bid = 1;
    const next = f.snapshot().quotes.find(q => q.symbol === "RELIANCE")!;
    expect(next.price).toBe(1500);
    expect(next.depth[0].bid).toBe(1499);
  });
  it("clears quotes on reconnect, obtains a new one-use URL, and quarantines its snapshot", async () => {
    const f = await fixture();
    await f.live();
    f.emit(update(Date.now(), { bars: [candle(START - 60_000)] }));
    f.sockets[0].emit("close");
    expect(f.snapshot().state).toBe("disconnected");
    expect(
      f.snapshot().quotes.find(q => q.symbol === "RELIANCE")!.price
    ).toBeNull();
    expect(f.snapshot().bars).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    f.sockets[1].emit("open");
    f.emit(info(Date.now()));
    f.emit(update(Date.now()));
    expect(f.snapshot().state).toBe("connecting");
    vi.advanceTimersByTime(1);
    f.emit(update(Date.now()));
    expect(f.snapshot().state).toBe("live");
  });
  it("disconnects a silent data stream after 60 seconds despite ping frames", async () => {
    const f = await fixture();
    await f.live();
    f.sockets[0].emit("ping");
    await vi.advanceTimersByTimeAsync(65_001); // 60 second timeout, polled every 5 seconds
    expect(f.sockets[0].terminate).toHaveBeenCalled();
    expect(f.snapshot().state).not.toBe("live");
  });
  it("clears quotes if the server token is removed", async () => {
    const f = await fixture();
    await f.live();
    f.setToken(undefined);
    const s = f.snapshot();
    expect(s.state).toBe("unconfigured");
    expect(s.quotes.every(q => q.price === null)).toBe(true);
    expect(f.sockets[0].terminate).toHaveBeenCalled();
  });
  it("sanitizes authorization errors and uses capped exponential retries", async () => {
    const f = await fixture();
    f.fetcher.mockImplementation(async () => ({ ok: false, status: 403 }));
    f.snapshot();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.snapshot().state).toBe("restricted");
    expect(f.snapshot().detail).not.toContain("server-secret");
    for (const delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
      const count = f.fetcher.mock.calls.length;
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(f.fetcher).toHaveBeenCalledTimes(count);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.fetcher).toHaveBeenCalledTimes(count + 1);
    }
  });
});

describe("broker-only I1 candles", () => {
  it("accepts only validated current IST session minute buckets without filling gaps", async () => {
    const f = await fixture();
    await f.live();
    const valid = [candle(START - 120_000), candle(START)];
    const invalid = [
      candle(START - 60_000, "1d"),
      candle(START + 60_000),
      candle(START - 86_400_000),
      candle(START - 1),
      { ...candle(START - 60_000), high: 1400 },
      candle(Date.parse("2026-12-01T03:00:00Z")),
    ];
    f.emit(update(Date.now(), { bars: [...valid, ...invalid] }));
    expect(f.snapshot().bars.map(b => b.ts)).toEqual([START - 120_000, START]);
    expect(
      completedCandles(f.snapshot().bars, Date.now()).map(b => b.ts)
    ).toEqual([START - 120_000]);
    vi.advanceTimersByTime(STALE_MS + 1);
    expect(f.snapshot().state).toBe("stale");
    expect(f.snapshot().bars).toHaveLength(2);
    expect(
      f.snapshot("RELIANCE", true, Date.parse("2026-12-01T10:00:00Z")).bars
    ).toHaveLength(2);
    expect(f.snapshot("RELIANCE", true, START + 86_400_000).bars).toEqual([]);
  });
  it("retains validated OHLC and distinguishes missing/invalid provider volume from explicit zero", async () => {
    const f = await fixture();
    await f.live();
    vi.advanceTimersByTime(1);
    const message = update(Date.now(), {
      bars: [
        { ...candle(START - 120_000), vol: undefined },
        { ...candle(START - 60_000), vol: -1 },
        { ...candle(START), vol: 0 },
      ],
    });
    message.feeds[KEY].fullFeed.marketFF.vtt = -1;
    f.emit(message);
    expect(f.snapshot().state).toBe("live");
    expect(
      f.snapshot().quotes.find(q => q.symbol === "RELIANCE")?.volume
    ).toBeNull();
    // A proto3 sender can omit the default zero on the wire. Do not infer it.
    expect(f.snapshot().bars.map(bar => bar.volume)).toEqual([
      null,
      null,
      null,
    ]);
    vi.advanceTimersByTime(1);
    f.engine.ingest(
      update(Date.now(), { bars: [{ ...candle(START), vol: 0 }] })
    );
    expect(f.snapshot().bars.map(bar => bar.volume)).toEqual([null, null, 0]);
  });
  it("does not assume tradable volume for an index", async () => {
    const f = await fixture();
    await f.open();
    f.emit(info(START));
    f.emit(update(START, { key: INDEX, bars: [candle(START - 60_000)] }));
    expect(f.snapshot("NIFTY").bars[0].volume).toBeNull();
  });
  it("does not use a provisional candle until that bucket is received after its close", async () => {
    const f = await fixture();
    await f.live();
    f.emit(update(Date.now(), { bars: [candle(START)] }));
    vi.advanceTimersByTime(60_001);
    expect(completedCandles(f.snapshot().bars, Date.now())).toEqual([]);
    f.emit(update(Date.now(), { bars: [candle(START)] }));
    expect(completedCandles(f.snapshot().bars, Date.now())).toEqual([
      expect.objectContaining({ ts: START, confirmedAt: Date.now() }),
    ]);
  });

  it("freezes the first qualifying candle and never warms inference from retained or reconnect buckets", async () => {
    const f = await fixture();
    await f.open();
    f.emit(info(START));
    f.emit(update(START, { bars: [candle(START - 60_000)] }));
    vi.advanceTimersByTime(1);
    f.emit(update(Date.now(), { bars: [candle(START - 60_000)] }));
    expect(f.snapshot().bars).toHaveLength(1);
    expect(f.snapshot().eligibleBars).toEqual([]);
    await vi.advanceTimersByTimeAsync(59_999);
    vi.advanceTimersByTime(15);
    const firstReceipt = Date.now();
    f.emit(update(firstReceipt - 10, { bars: [candle(START)] }));
    expect(f.snapshot().eligibleBars[0]).toMatchObject({
      close: 1501,
      confirmedAt: firstReceipt - 10,
    });
    const recorded = f.engine.observed("RELIANCE", START, firstReceipt);
    expect(recorded).toMatchObject({
      streamEpoch: expect.any(String),
      completedBar: { startAt: START, availableAt: firstReceipt, close: 1501 },
    });
    vi.advanceTimersByTime(1);
    f.emit(update(Date.now(), { bars: [{ ...candle(START), close: 1505 }] }));
    expect(f.snapshot().bars.at(-1)?.close).toBe(1505);
    expect(f.snapshot().eligibleBars[0].close).toBe(1501);
    expect(f.engine.observed("RELIANCE", START, Date.now())).toEqual(recorded);
    f.sockets[0].emit("close");
    expect(f.snapshot().eligibleBars).toEqual([]);
    expect(
      f.engine.observed("RELIANCE", START, Date.now()).completedBar
    ).toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    f.sockets[1].emit("open");
    f.emit(info(Date.now()));
    f.emit(update(Date.now(), { bars: [candle(START)] }));
    vi.advanceTimersByTime(1);
    f.emit(update(Date.now(), { bars: [candle(START)] }));
    expect(f.snapshot().state).toBe("live");
    expect(f.snapshot().eligibleBars).toEqual([]);
    expect(f.snapshot().bars).toHaveLength(2);
    expect(f.engine.observed("RELIANCE", START, Date.now())).toMatchObject({
      streamEpoch: expect.not.stringMatching(recorded.streamEpoch!),
      completedBar: null,
    });
  });

  it("does not seed a reopened era from a snapshot captured while the segment was closed", async () => {
    const f = await fixture();
    await f.open();
    f.emit(info(START, { NSE_EQ: "NORMAL_CLOSE" }));
    f.emit(update(START));
    await vi.advanceTimersByTimeAsync(59_000);
    f.emit(info(Date.now(), { NSE_EQ: "NORMAL_CLOSE" }));
    vi.advanceTimersByTime(1_000);
    f.emit(info(Date.now()));
    f.emit(update(Date.now(), { bars: [candle(START)] }));
    expect(f.snapshot().state).toBe("live");
    expect(f.snapshot().bars).toHaveLength(1);
    expect(f.snapshot().eligibleBars).toEqual([]);
  });

  it.each(["reconnect", "reopen"] as const)(
    "keeps the bucket spanning a mid-minute %s chart-only",
    async mode => {
      const f = await fixture();
      await f.live();
      vi.advanceTimersByTime(29_999);
      if (mode === "reconnect") {
        f.sockets[0].emit("close");
        await vi.advanceTimersByTimeAsync(1000);
        f.sockets[1].emit("open");
        f.emit(info(Date.now()));
        f.emit(update(Date.now()));
      } else {
        f.emit(info(Date.now(), { NSE_EQ: "NORMAL_CLOSE" }));
        vi.advanceTimersByTime(1000);
        f.emit(info(Date.now()));
      }
      vi.advanceTimersByTime(1);
      f.emit(update(Date.now()));
      vi.advanceTimersByTime(28_999);
      f.emit(update(Date.now(), { bars: [candle(START)] }));
      expect(f.snapshot().bars.map(bar => bar.ts)).toEqual([START]);
      expect(f.snapshot().eligibleBars).toEqual([]);
      vi.advanceTimersByTime(30_000);
      f.emit(update(Date.now()));
      vi.advanceTimersByTime(30_000);
      f.emit(update(Date.now(), { bars: [candle(START + 60_000)] }));
      expect(f.snapshot().eligibleBars.map(bar => bar.ts)).toEqual([
        START + 60_000,
      ]);
    }
  );
});

describe("authorized socket URL boundary", () => {
  it("accepts only the expected secure Upstox host/path with single-use authorization", () => {
    expect(validatedSocketUrl(URL)).toBe(URL);
    for (const bad of [
      URL.replace("wss:", "ws:"),
      URL.replace("feed.upstox.com", "feed.upstox.com.evil.test"),
      URL.replace("feed.upstox.com", "upstox.com"),
      URL.replace("/v3/", "/v2/"),
      URL.replace("feed.upstox.com", "secret@feed.upstox.com"),
      URL.replace("feed.upstox.com", "feed.upstox.com:8443"),
      URL.split("?")[0],
    ]) {
      expect(() => validatedSocketUrl(bad)).toThrow();
    }
  });
});
