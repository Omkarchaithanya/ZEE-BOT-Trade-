import WebSocket from "ws";
import { randomUUID } from "node:crypto";
import { LIVE_QUOTE_MAX_AGE_MS } from "../../shared/lensLimits";
import {
  INSTRUMENTS,
  isRegularMarketWindow,
  istDate,
  type BrokerCandle,
  type DepthLevel,
  type Instrument,
  type MarketSnapshot,
  type MarketState,
  type Quote,
} from "../../shared/lensMarket";
import { decodeFeed } from "./upstoxProto";

export { completedCandles } from "../../shared/lensMarket";
export const STALE_MS = LIVE_QUOTE_MAX_AGE_MS;
const WATCHDOG_MS = 60_000;
const AUTHORIZE = "https://api.upstox.com/v3/feed/market-data-feed/authorize";
const SOURCE = "Upstox V3 · private read-only NSE";
const byKey = new Map(INSTRUMENTS.map(i => [i.key, i]));
const bySymbol = new Map(INSTRUMENTS.map(i => [i.symbol, i]));
type Wire = Record<string, any>;
type Stored = { quote: Quote; liveUpdate: boolean; invalid: boolean };
type ObservedBar = { bar: BrokerCandle; firstReceivedAt: number };
type Socket = Pick<WebSocket, "on" | "send" | "terminate" | "readyState">;
type Dependencies = {
  now: () => number;
  token: () => string | undefined;
  fetch: typeof fetch;
  socket: (url: string) => Socket;
};

function finite(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function positive(value: unknown): number | null {
  const n = finite(value);
  return n !== null && n > 0 && n <= Number.MAX_SAFE_INTEGER / 100 ? n : null;
}
function quantity(value: unknown): number | null {
  const n = finite(value);
  return n !== null && Number.isSafeInteger(n) && n >= 0 ? n : null;
}
function timestamp(value: unknown, now: number): number | null {
  const n = quantity(value);
  return n !== null && n > 0 && n <= now ? n : null;
}
function blank(symbol: string, state: MarketState): Quote {
  return {
    symbol,
    state,
    price: null,
    previousClose: null,
    exchangeAt: null,
    providerAt: null,
    receivedAt: null,
    volume: null,
    depth: [],
    spreadBps: null,
  };
}

/** Never forward bearer headers to a socket or follow a socket redirect. */
export function validatedSocketUrl(value: unknown): string {
  if (typeof value !== "string")
    throw new Error("Feed authorization unavailable");
  const u = new URL(value);
  if (
    u.protocol !== "wss:" ||
    !u.hostname.endsWith(".upstox.com") ||
    u.username ||
    u.password ||
    (u.port && u.port !== "443") ||
    u.hash ||
    u.pathname !== "/market-data-feeder/v3/upstox-developer-api/feeds" ||
    !u.searchParams.get("code") ||
    !u.searchParams.get("requestId")
  ) {
    throw new Error("Feed authorization unavailable");
  }
  return u.toString();
}

function parseDepth(raw: unknown): DepthLevel[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 5) return [];
  const depth: DepthLevel[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") return [];
    const bid = positive(row.bidP),
      ask = positive(row.askP);
    const bidQty = quantity(row.bidQ),
      askQty = quantity(row.askQ);
    // Missing/zero-price levels are not executable. Do not silently coerce them.
    if (
      bid === null ||
      ask === null ||
      bidQty === null ||
      askQty === null ||
      bidQty === 0 ||
      askQty === 0 ||
      bid > ask
    )
      return [];
    const prev = depth.at(-1);
    if (prev && (bid > prev.bid! || ask < prev.ask!)) return [];
    depth.push({ bid, ask, bidQty, askQty });
  }
  return depth;
}

/** Injectable transport supports deterministic fixtures; production uses one module singleton. */
export class UpstoxFeed {
  private readonly deps: Dependencies;
  private socket?: Socket;
  private retry?: ReturnType<typeof setTimeout>;
  private watchdog?: ReturnType<typeof setInterval>;
  private abort?: AbortController;
  private attempt = 0;
  private generation = 0;
  private connecting = false;
  private stopped = true;
  private connected = false;
  private activeToken?: string;
  private lastDataAt = 0;
  private lastPacketAt = 0;
  private segment: Record<string, string> = {};
  private cas: Record<string, string> = {};
  private preOpen: Record<string, string> = {};
  private statusDate = "";
  private seen = new Set<string>();
  private quotes = new Map<string, Stored>();
  private candles = new Map<string, BrokerCandle[]>();
  private analysisCandles = new Map<string, Map<number, ObservedBar>>();
  private analysisAfter = new Map<string, number>();
  private failure: "restricted" | "disconnected" = "disconnected";

  constructor(deps: Partial<Dependencies> = {}) {
    this.deps = {
      now: () => Date.now(),
      token: () => process.env.UPSTOX_ANALYTICS_TOKEN?.trim(),
      fetch: (...args) => fetch(...args),
      socket: url =>
        new WebSocket(url, {
          followRedirects: false,
          handshakeTimeout: 10_000,
          maxPayload: 2 * 1024 * 1024,
        }),
      ...deps,
    };
  }

  /** Revoking or rotating a credential clears all values; transport reconnect is handled separately. */
  stop(): void {
    this.stopped = true;
    this.generation++;
    this.connecting = false;
    this.connected = false;
    this.abort?.abort();
    this.abort = undefined;
    clearTimeout(this.retry);
    clearInterval(this.watchdog);
    this.retry = undefined;
    this.watchdog = undefined;
    const socket = this.socket;
    this.socket = undefined;
    socket?.terminate();
    this.resetQuotes();
    this.candles.clear();
  }

  private resetQuotes(): void {
    this.quotes.clear();
    this.analysisCandles.clear();
    this.analysisAfter.clear();
    this.seen.clear();
    this.segment = {};
    this.cas = {};
    this.preOpen = {};
    this.statusDate = "";
    this.lastPacketAt = 0;
  }

  private ensure(): void {
    const token = this.deps.token();
    if (!token) {
      if (!this.stopped) this.stop();
      return;
    }
    if (this.activeToken !== token) {
      this.stop();
      this.activeToken = token;
      this.attempt = 0;
    }
    this.stopped = false;
    if (!this.socket && !this.connecting && !this.retry) void this.connect();
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    const token = this.deps.token();
    if (!token || token !== this.activeToken) {
      this.stop();
      return;
    }
    const generation = ++this.generation;
    this.connecting = true;
    this.resetQuotes();
    const abort = new AbortController();
    this.abort = abort;
    const timeout = setTimeout(() => abort.abort(), 10_000);
    timeout.unref?.();
    try {
      const response = await this.deps.fetch(AUTHORIZE, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        redirect: "error",
        signal: abort.signal,
      });
      if (!response.ok) {
        this.failure =
          response.status === 401 || response.status === 403
            ? "restricted"
            : "disconnected";
        throw new Error("Feed unavailable");
      }
      const body = await response.json();
      if (body?.status !== "success") throw new Error("Feed unavailable");
      const url = validatedSocketUrl(body?.data?.authorized_redirect_uri);
      if (
        this.stopped ||
        generation !== this.generation ||
        token !== this.deps.token()
      )
        return;
      const socket = this.deps.socket(url);
      this.socket = socket;
      socket.on("open", () => {
        if (this.socket !== socket || generation !== this.generation) return;
        this.connecting = false;
        this.connected = true;
        this.lastDataAt = this.deps.now();
        socket.send(
          Buffer.from(
            JSON.stringify({
              guid: randomUUID(),
              method: "sub",
              data: {
                mode: "full",
                instrumentKeys: INSTRUMENTS.map(i => i.key),
              },
            })
          ),
          { binary: true }
        );
        this.watchdog = setInterval(() => {
          if (this.deps.now() - this.lastDataAt >= WATCHDOG_MS)
            this.disconnect(socket);
        }, 5_000);
        this.watchdog.unref?.();
      });
      socket.on("message", (data: WebSocket.RawData, isBinary: boolean) => {
        if (this.socket !== socket || generation !== this.generation) return;
        // Pings/pongs are transport liveness, never quote freshness.
        if (!isBinary) return;
        const receivedAt = this.deps.now();
        try {
          const bytes = Array.isArray(data)
            ? Buffer.concat(data)
            : data instanceof ArrayBuffer
              ? Buffer.from(data)
              : data;
          this.ingest(decodeFeed(bytes), receivedAt);
        } catch {
          this.disconnect(socket);
        }
      });
      socket.on("error", () => this.disconnect(socket));
      socket.on("close", () => this.disconnect(socket));
      socket.on("unexpected-response", () => this.disconnect(socket));
    } catch {
      if (generation === this.generation && !this.stopped) {
        this.connecting = false;
        this.scheduleRetry();
      }
    } finally {
      clearTimeout(timeout);
      if (this.abort === abort) this.abort = undefined;
    }
  }

  private disconnect(socket: Socket): void {
    if (this.socket !== socket) return;
    this.socket = undefined;
    this.connected = false;
    this.connecting = false;
    clearInterval(this.watchdog);
    this.watchdog = undefined;
    // Quarantine price/depth as well as first-frame classification on reconnect.
    this.resetQuotes();
    socket.terminate();
    if (!this.stopped) this.scheduleRetry();
  }

  private scheduleRetry(): void {
    if (this.retry || this.stopped) return;
    const delay = Math.min(30_000, 1_000 * 2 ** Math.min(this.attempt++, 5));
    this.retry = setTimeout(() => {
      this.retry = undefined;
      void this.connect();
    }, delay);
    this.retry.unref?.();
  }

  /** Pure wire-ingestion boundary. No REST quotes or synthesized bars are accepted. */
  ingest(packet: Wire, now = this.deps.now()): void {
    const providerAt = timestamp(packet.currentTs, now);
    if (
      providerAt === null ||
      providerAt < this.lastPacketAt ||
      now - providerAt > WATCHDOG_MS
    )
      return;
    this.lastPacketAt = providerAt;
    // Only valid protobuf feed payloads count for the data watchdog, not heartbeat frames.
    if (packet.marketInfo || packet.feeds) this.lastDataAt = now;
    if (packet.marketInfo && typeof packet.marketInfo === "object") {
      const info = packet.marketInfo;
      this.segment = Object.fromEntries(
        Object.entries(info.segmentStatus ?? {}).filter(
          ([, v]) => typeof v === "string"
        )
      ) as Record<string, string>;
      this.cas = {};
      this.preOpen = {};
      for (const [key, value] of Object.entries(info.casMarketStatus ?? {})) {
        const entry = value as Wire;
        if (
          entry &&
          typeof entry.status === "string" &&
          timestamp(entry.updatedTime, now) !== null
        )
          this.cas[key] = entry.status;
        else this.cas[key] = "UNKNOWN"; // Malformed auction information must not enable execution.
      }
      for (const [key, value] of Object.entries(
        info.preOpenSessionStatus ?? {}
      )) {
        const entry = value as Wire;
        this.preOpen[key] =
          entry?.status === "PRE_OPEN_END" &&
          timestamp(entry.updatedTime, now) !== null
            ? "PRE_OPEN_END"
            : "UNKNOWN_OR_ACTIVE";
      }
      this.statusDate = istDate(providerAt);
      for (const instrument of INSTRUMENTS) {
        if (!this.normalPhase(instrument, now)) {
          this.analysisCandles.delete(instrument.key);
          this.analysisAfter.delete(instrument.key);
          const stored = this.quotes.get(instrument.key);
          if (stored) stored.liveUpdate = false;
        }
      }
    }
    if (
      packet.type === "market_info" ||
      !packet.feeds ||
      typeof packet.feeds !== "object"
    )
      return;
    if (
      packet.type !== "live_feed" &&
      packet.type !== "initial_feed" &&
      packet.type !== undefined
    )
      return;
    for (const [key, raw] of Object.entries(packet.feeds)) {
      const instrument = byKey.get(key);
      if (!instrument || !raw || typeof raw !== "object") continue;
      const feed = raw as Wire;
      const first =
        !this.seen.has(key) ||
        packet.type === "initial_feed" ||
        packet.type === undefined;
      this.seen.add(key);
      if (first) {
        this.analysisCandles.delete(key);
        this.analysisAfter.delete(key);
        if (
          this.normalPhase(instrument, now) &&
          isRegularMarketWindow(instrument, now)
        )
          this.analysisAfter.set(key, now);
      }
      const full =
        instrument.kind === "equity"
          ? feed.fullFeed?.marketFF
          : feed.fullFeed?.indexFF;
      const old = this.quotes.get(key);
      if (
        !full ||
        (feed.requestMode !== undefined && feed.requestMode !== "full_d5")
      ) {
        if (old) old.invalid = true;
        continue;
      }
      const parsedBars = this.ingestBars(
        instrument,
        full.marketOHLC?.ohlc,
        now,
        providerAt
      );
      const ltpc = full.ltpc;
      const exchangeAt = timestamp(ltpc?.ltt, now);
      const price = positive(ltpc?.ltp);
      if (
        exchangeAt === null ||
        price === null ||
        exchangeAt > providerAt ||
        istDate(exchangeAt) !== istDate(now) ||
        !isRegularMarketWindow(instrument, exchangeAt) ||
        positive(ltpc.iep?.value ?? ltpc.iep) !== null ||
        positive(full.iep) !== null
      ) {
        if (old) old.invalid = true;
        continue;
      }
      if (first && old) old.liveUpdate = false;
      if (
        old &&
        (providerAt <= old.quote.providerAt! ||
          exchangeAt < old.quote.exchangeAt!)
      )
        continue;
      const depth =
        instrument.kind === "equity"
          ? parseDepth(full.marketLevel?.bidAskQuote)
          : [];
      const top = depth[0];
      const quote: Quote = {
        symbol: instrument.symbol,
        state: "connecting",
        price,
        previousClose: positive(ltpc.cp),
        exchangeAt,
        providerAt,
        receivedAt: now,
        volume: instrument.kind === "equity" ? quantity(full.vtt) : null,
        depth,
        spreadBps: top
          ? ((top.ask! - top.bid!) / ((top.ask! + top.bid!) / 2)) * 10_000
          : null,
      };
      this.quotes.set(key, {
        quote,
        liveUpdate:
          !first &&
          this.normalPhase(instrument, now) &&
          isRegularMarketWindow(instrument, now),
        // Depth is validated separately. A missing book cannot supply a paper
        // mark or fill, but it does not erase an independently qualified trade.
        invalid: false,
      });
      if (this.state(instrument, now) === "live") {
        this.attempt = 0;
        this.failure = "disconnected";
        // Chart observations can be amended and retained across reconnects. Inference
        // freezes the first accepted completed bucket in the current live epoch only.
        const after = this.analysisAfter.get(key) ?? now;
        this.analysisAfter.set(key, after);
        const analysis =
          this.analysisCandles.get(key) ?? new Map<number, ObservedBar>();
        for (const bar of parsedBars) {
          // A candle crossing a reconnect or phase boundary is chart-only.
          if (
            bar.confirmedAt !== null &&
            bar.ts >= after &&
            !analysis.has(bar.ts)
          )
            analysis.set(bar.ts, { bar, firstReceivedAt: now });
        }
        if (analysis.size) this.analysisCandles.set(key, analysis);
      }
    }
  }

  private ingestBars(
    instrument: Instrument,
    rows: unknown,
    now: number,
    providerAt: number
  ): BrokerCandle[] {
    if (!Array.isArray(rows)) return [];
    const accepted = new Map<number, BrokerCandle>();
    const bars = new Map(
      (this.candles.get(instrument.key) ?? [])
        .filter(b => istDate(b.ts) === istDate(now))
        .map(b => [b.ts, b])
    );
    for (const row of rows) {
      if (!row || row.interval !== "I1") continue;
      const ts = timestamp(row.ts, Math.min(now, providerAt));
      const open = positive(row.open),
        high = positive(row.high),
        low = positive(row.low),
        close = positive(row.close);
      const volume = quantity(row.vol);
      if (
        ts === null ||
        ts % 60_000 !== 0 ||
        istDate(ts) !== istDate(now) ||
        !isRegularMarketWindow(instrument, ts) ||
        open === null ||
        high === null ||
        low === null ||
        close === null ||
        low > Math.min(open, close) ||
        high < Math.max(open, close) ||
        low > high
      )
        continue;
      // A missing/invalid volume does not turn into zero or change valid OHLC prices.
      // Index prices are reference values, not trading volume.
      const confirmedAt = providerAt >= ts + 60_000 ? providerAt : null;
      const previous = bars.get(ts);
      if (
        previous?.confirmedAt != null &&
        (confirmedAt === null || confirmedAt < previous.confirmedAt)
      )
        continue;
      const bar = {
        ts,
        open,
        high,
        low,
        close,
        volume: instrument.kind === "equity" ? volume : null,
        confirmedAt,
      };
      accepted.set(ts, bar);
      bars.set(ts, bar);
    }
    this.candles.set(
      instrument.key,
      [...bars.values()].sort((a, b) => a.ts - b.ts).slice(-375)
    );
    return [...accepted.values()];
  }

  private normalPhase(instrument: Instrument, now: number): boolean {
    const segmentKey = instrument.kind === "equity" ? "NSE_EQ" : "NSE_INDEX";
    return (
      this.statusDate === istDate(now) &&
      this.segment[segmentKey] === "NORMAL_OPEN" &&
      !(instrument.casEligible && this.cas.NSE_EQ) &&
      (!this.preOpen[segmentKey] || this.preOpen[segmentKey] === "PRE_OPEN_END")
    );
  }

  private state(instrument: Instrument, now: number): MarketState {
    if (!isRegularMarketWindow(instrument, now)) return "closed";
    if (!this.connected) return this.connecting ? "connecting" : this.failure;
    const segmentKey = instrument.kind === "equity" ? "NSE_EQ" : "NSE_INDEX";
    if (this.statusDate !== istDate(now) || !this.segment[segmentKey])
      return "connecting";
    if (!this.normalPhase(instrument, now)) return "closed";
    const stored = this.quotes.get(instrument.key);
    if (!stored) return "connecting";
    if (stored.invalid) return "restricted";
    const q = stored.quote;
    if (
      [q.providerAt, q.exchangeAt, q.receivedAt].some(
        t => t === null || t > now || now - t >= STALE_MS
      )
    )
      return "stale";
    if (!stored.liveUpdate) return "connecting";
    return "live";
  }

  snapshot(
    symbol: string,
    allowPrivateFeed: boolean,
    now = this.deps.now()
  ): MarketSnapshot {
    const instrument = bySymbol.get(symbol);
    const token = this.deps.token();
    const base = (state: MarketState, detail: string): MarketSnapshot => ({
      serverAt: now,
      source: SOURCE,
      state,
      detail,
      session: `${istDate(now)} IST · regular weekdays only · cash 09:15–15:15 CAS / indices 09:15–15:30`,
      quotes: INSTRUMENTS.map(i => blank(i.symbol, state)),
      symbol,
      bars: [],
      eligibleBars: [],
    });
    // Access denial returns no cached values and cannot start or refresh a connection.
    if (!allowPrivateFeed)
      return base(
        token ? "restricted" : "unconfigured",
        "Private market-data access required."
      );
    if (!token) {
      if (!this.stopped) this.stop();
      return base("unconfigured", "Server-side market feed is not configured.");
    }
    if (!instrument)
      return base(
        "restricted",
        "Instrument is outside the private NSE watchlist."
      );
    this.ensure();
    const state = this.state(instrument, now);
    const result = base(state, this.detail(state));
    result.quotes = INSTRUMENTS.map(i => {
      const state = this.state(i, now),
        q = this.quotes.get(i.key)?.quote;
      if (!q) return blank(i.symbol, state);
      if (state === "live")
        return { ...q, state, depth: q.depth.map(level => ({ ...level })) };
      return {
        ...blank(i.symbol, state),
        exchangeAt: q.exchangeAt,
        providerAt: q.providerAt,
        receivedAt: q.receivedAt,
      };
    });
    result.bars = (this.candles.get(instrument.key) ?? [])
      .filter(b => istDate(b.ts) === istDate(now))
      .map(b => ({ ...b }));
    if (state === "live")
      result.eligibleBars = [
        ...(this.analysisCandles.get(instrument.key)?.values() ?? []),
      ]
        .map(row => row.bar)
        .filter(b => istDate(b.ts) === istDate(now))
        .sort((a, b) => a.ts - b.ts)
        .map(b => ({ ...b }));
    const selected = this.quotes.get(instrument.key)?.quote;
    if (
      state === "live" &&
      instrument.kind === "equity" &&
      !selected?.depth.length
    )
      result.detail +=
        " No valid displayed book; paper fills and marks are unavailable for this symbol.";
    if (selected?.providerAt != null && selected.exchangeAt != null) {
      result.detail += ` Provider age ${Math.max(0, Math.floor((now - selected.providerAt) / 1000))}s; last-trade age ${Math.max(0, Math.floor((now - selected.exchangeAt) / 1000))}s.`;
    }
    const lastBar = result.bars.at(-1);
    if (lastBar)
      result.detail += ` Latest broker I1 bucket age ${Math.max(0, Math.floor((now - lastBar.ts) / 1000))}s (bucket start, not quote freshness).`;
    return result;
  }

  /** Private internal scan provenance. No connection, credentials, or exchange sequence. */
  observed(symbol: string, barStartAt: number | null, now: number) {
    const instrument = bySymbol.get(symbol);
    if (!instrument || !this.deps.token())
      return { streamEpoch: null, completedBar: null };
    const epoch = this.analysisAfter.get(instrument.key);
    const streamEpoch =
      epoch === undefined ? null : `${this.generation}:${epoch}`;
    const row =
      barStartAt === null || this.state(instrument, now) !== "live"
        ? undefined
        : this.analysisCandles.get(instrument.key)?.get(barStartAt);
    return {
      streamEpoch,
      completedBar:
        row && row.firstReceivedAt <= now
          ? {
              startAt: row.bar.ts,
              availableAt: row.firstReceivedAt,
              open: row.bar.open,
              high: row.bar.high,
              low: row.bar.low,
              close: row.bar.close,
              volume: row.bar.volume,
            }
          : null,
    };
  }

  private detail(state: MarketState): string {
    switch (state) {
      case "live":
        return "Fresh post-snapshot broker feed; provider-reported trade, packet and server-receipt clocks passed checks. Chart bars are broker I1 buckets; the current minute is incomplete.";
      case "closed":
        return "Regular trading is closed or the exchange reports an auction/closed phase. Paper execution is disabled. Retained chart bars are historical; check quote timestamps.";
      case "stale":
        return "Quote, trade, or provider timestamp is at least 15 seconds old. Paper execution is disabled; retained chart bars are not a live quote.";
      case "restricted":
        return "Feed authorization or trade evidence validation unavailable. Paper execution is disabled.";
      case "connecting":
        return "Waiting for exchange status and a fresh per-symbol update after the connection snapshot. Paper execution is disabled.";
      default:
        return "Live feed disconnected. Reconnecting with capped backoff; paper execution is disabled.";
    }
  }
}

const privateFeed = new UpstoxFeed();
export const observeFeedProvenance = (
  symbol: string,
  barStartAt: number | null,
  now: number
) => privateFeed.observed(symbol, barStartAt, now);
export function deskSnapshot(
  symbol: string,
  allowPrivateFeed: boolean,
  now?: number
): MarketSnapshot {
  return privateFeed.snapshot(symbol, allowPrivateFeed, now);
}
export function getSimQuote(
  symbol: string,
  allowPrivateFeed: boolean,
  now?: number
): Quote | undefined {
  if (!allowPrivateFeed) return undefined;
  return deskSnapshot(symbol, allowPrivateFeed, now).quotes.find(
    q => q.symbol === symbol
  );
}
