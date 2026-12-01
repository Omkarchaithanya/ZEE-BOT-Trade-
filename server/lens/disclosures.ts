import { createHash } from "node:crypto";
import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import {
  DISCLOSURE_LIMITS as LIMITS,
  type DisclosureSnapshot,
  type IssuerDisclosure,
} from "../../shared/lensDisclosures";

// Contract: https://docs.stockinsights.ai/api-reference/india_endpoints/announcements-tagged-feed
// Deliberately no boot read, timer, persistence, fallback, full-text fetch or trading.
const ENDPOINT =
  "https://stockinsights-ai-main-95a26a0.zuplo.app/api/in/v0/documents/announcement";
const SYMBOLS = new Set(AGENT_UNIVERSE.map(row => row.symbol));
const MAX_MEMORY = 512;
const MAX_DATE_MS = 8_640_000_000_000_000;
const digest = (parts: string[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const invalid = (): never => {
  throw new Error("incomplete-response");
};

type Parsed = Omit<IssuerDisclosure, "firstSeenAt" | "revisionFirstSeenAt">;
type Seen = { item: IssuerDisclosure; observedAt: number };
type Options = {
  fetch?: typeof fetch;
  now?: () => number;
  /** Explicit test injection; the environment permission flag is still required. */
  credential?: () => string | undefined;
};

function publication(
  raw: unknown,
  now: number,
  start: number
): { raw: string; at: number } {
  if (typeof raw !== "string" || raw.length > 64) return invalid();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.exec(
      raw
    );
  if (!match) return invalid();
  const [, year, month, day, hour, minute, second, zone] = match;
  const y = Number(year),
    m = Number(month),
    d = Number(day);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > days[m - 1] ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  )
    return invalid();
  if (
    zone !== "Z" &&
    (Number(zone.slice(1, 3)) > 23 ||
      Number(zone.slice(4)) > 59 ||
      zone === "-00:00")
  )
    return invalid();
  const at = Date.parse(raw);
  if (!Number.isFinite(at) || at > now || at < start) return invalid();
  return { raw, at };
}

function attachment(raw: unknown): string {
  if (
    typeof raw !== "string" ||
    raw.length > 2048 ||
    !/^https:\/\/[A-Za-z0-9./_-]+$/.test(raw)
  )
    return invalid();
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    url.href !== raw
  )
    return invalid();
  const nse =
    ["nsearchives.nseindia.com", "archives.nseindia.com"].includes(
      url.hostname
    ) && url.pathname.startsWith("/corporate/");
  const bse =
    url.hostname === "www.bseindia.com" &&
    /^\/xml-data\/corpfiling\/(?:AttachLive|AttachHis)\//.test(url.pathname);
  if (
    (!nse && !bse) ||
    !/\.(?:pdf|docx?)$/i.test(url.pathname) ||
    url.pathname.includes("..") ||
    /\/\//.test(url.pathname) ||
    /\.(?:html?|js|svg|exe|php|aspx?)(?:\.|\/)/i.test(url.pathname)
  )
    return invalid();
  return raw;
}

function parse(value: unknown, at: number, start: number): Parsed[] {
  if (
    !record(value) ||
    value.status !== "success" ||
    !Array.isArray(value.data) ||
    !record(value.meta)
  )
    return invalid();
  const rows = value.data,
    meta = value.meta;
  // A page exactly at the request boundary is conservatively incomplete too.
  if (
    !Number.isSafeInteger(meta.total_count) ||
    !Number.isSafeInteger(meta.page) ||
    !Number.isSafeInteger(meta.limit) ||
    meta.page !== 1 ||
    meta.total_count !== rows.length ||
    (meta.limit !== rows.length && meta.limit !== LIMITS.pageSize) ||
    rows.length >= LIMITS.pageSize
  )
    return invalid();
  const unique = new Map<string, Parsed>();
  const identities = new Map<string, string>();
  for (const row of rows) {
    if (
      !record(row) ||
      typeof row.id !== "string" ||
      !row.id.trim() ||
      row.id.length > 256 ||
      /[\u0000-\u001f\u007f]/.test(row.id) ||
      row.type !== "announcement" ||
      !Array.isArray(row.exchange_tickers) ||
      row.exchange_tickers.length < 1 ||
      row.exchange_tickers.length > 16
    )
      return invalid();
    const nse: string[] = [];
    const exchangeIdentity: string[] = [];
    for (const ticker of row.exchange_tickers) {
      if (
        !record(ticker) ||
        (ticker.exchange !== "NSE" && ticker.exchange !== "BSE") ||
        typeof ticker.ticker !== "string" ||
        !/^[A-Z0-9&_-]{1,32}$/.test(ticker.ticker)
      )
        return invalid();
      if (ticker.exchange === "NSE") nse.push(ticker.ticker);
      exchangeIdentity.push(`${ticker.exchange}:${ticker.ticker}`);
    }
    if (nse.length !== 1 || !SYMBOLS.has(nse[0])) return invalid();
    const symbol = nse[0];
    const originalUrl = attachment(row.source_link);
    const published = publication(row.published_date, at, start);
    const id = digest(["stockinsights-announcement", row.id]);
    const revisionId = digest([id, symbol, originalUrl, published.raw]);
    const item: Parsed = {
      id,
      revisionId,
      symbol,
      originalUrl,
      publishedAt: published.at,
      publishedDateRaw: published.raw,
    };
    const duplicate = unique.get(id);
    const identity = digest(exchangeIdentity.sort());
    if (
      duplicate &&
      (duplicate.revisionId !== revisionId || identities.get(id) !== identity)
    )
      return invalid();
    unique.set(id, item);
    identities.set(id, identity);
  }
  return [...unique.values()];
}

async function readBounded(
  response: Response,
  signal: AbortSignal
): Promise<Uint8Array> {
  const size = response.headers.get("content-length");
  if (
    size !== null &&
    (!/^\d+$/.test(size) || Number(size) > LIMITS.maxBytes)
  ) {
    void response.body?.cancel().catch(() => undefined);
    return invalid();
  }
  if (!response.body) return invalid();
  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > LIMITS.maxBytes) return invalid();
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
  const buffer = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.length;
  }
  return buffer;
}

function retryAfter(raw: string | null, at: number): number {
  if (raw === null) return at;
  if (/^\d+$/.test(raw)) {
    const result = at + Number(raw) * 1000;
    return Math.min(result, MAX_DATE_MS);
  }
  const result = Date.parse(raw);
  return Number.isFinite(result) ? Math.max(at, result) : at;
}

export function createDisclosureSource(options: Options = {}) {
  const clock = options.now ?? Date.now;
  const fetcher =
    options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const credential =
    options.credential ?? (() => process.env.STOCKINSIGHTS_API_KEY);
  let identity: string | null = null;
  let generation = 0;
  let flight: Promise<void> | undefined;
  let controller: AbortController | undefined;
  let nextReadAt: number | null = null;
  let failures = 0;
  const seen = new Map<string, Seen>();
  const revisions = new Map<string, number>();
  function retainedRevisionAt(item: Parsed) {
    const parent = seen.get(item.id)?.item;
    if (!parent) return undefined;
    const at =
      parent.revisionId === item.revisionId
        ? parent.revisionFirstSeenAt
        : revisions.get(item.revisionId);
    // The parent and its revisions have independent capacity limits. An old
    // revision from an evicted parent lifetime cannot predate the new one.
    return at !== undefined && at >= parent.firstSeenAt ? at : undefined;
  }
  const blank = (): DisclosureSnapshot => ({
    status: "not-configured",
    detail: "Issuer disclosure source is not connected.",
    attemptedAt: null,
    fetchedAt: null,
    validUntil: null,
    nextReadAt,
    items: [],
  });
  let state = blank();
  function synchronize(): string | null {
    const raw = credential();
    // RFC6750 bearer token alphabet; no whitespace, header injection or placeholders.
    const token =
      process.env.LENS_DISCLOSURES_ALLOWED === "true" &&
      typeof raw === "string" &&
      raw.length >= 16 &&
      raw.length <= 4096 &&
      /^[A-Za-z0-9._~+/-]+=*$/.test(raw) &&
      !/^(?:your|replace|placeholder|example|test[-_]?key)/i.test(raw)
        ? raw
        : null;
    if (identity !== token) {
      identity = token;
      generation++;
      controller?.abort();
      controller = undefined;
      flight = undefined;
      seen.clear();
      revisions.clear();
      failures = 0;
      state = blank();
      if (token) {
        state.status = "awaiting-read";
        state.detail = "Awaiting an explicit issuer disclosure check.";
      }
    }
    return token;
  }
  function snapshot(now: number): DisclosureSnapshot {
    const enabled = synchronize();
    const result: DisclosureSnapshot = {
      ...state,
      nextReadAt: enabled ? nextReadAt : null,
      items: [],
    };
    if (enabled && state.status === "available") {
      if (
        state.fetchedAt === null ||
        now < state.fetchedAt ||
        state.validUntil === null ||
        now >= state.validUntil
      ) {
        result.status = "stale";
        result.detail = "Issuer disclosure response expired; items withheld.";
      } else result.items = state.items.map(item => ({ ...item }));
    }
    return result;
  }
  function refresh(): Promise<void> {
    const token = synchronize();
    if (!token) return Promise.resolve();
    if (flight) return flight;
    const attemptedAt = clock();
    if (nextReadAt !== null && attemptedAt < nextReadAt)
      return Promise.resolve();
    nextReadAt = attemptedAt + LIMITS.readMs;
    const epoch = generation;
    const abort = new AbortController();
    controller = abort;
    state = {
      status: "checking",
      detail: "Issuer disclosure check in progress; items withheld.",
      attemptedAt,
      fetchedAt: null,
      validUntil: null,
      nextReadAt,
      items: [],
    };
    const task = async () => {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const request = async () => {
          const url = new URL(ENDPOINT);
          url.searchParams.set(
            "ticker",
            AGENT_UNIVERSE.map(row => `NSE:${row.symbol}`).join(",")
          );
          const fromDate = new Date(attemptedAt - LIMITS.displayMs)
            .toISOString()
            .slice(0, 10);
          const start = Date.parse(`${fromDate}T00:00:00Z`);
          url.searchParams.set("from_date", fromDate);
          url.searchParams.set("page", "1");
          url.searchParams.set("limit", String(LIMITS.pageSize));
          const response = await fetcher(url.href, {
            method: "GET",
            redirect: "error",
            credentials: "omit",
            cache: "no-store",
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: "application/json",
              "Cache-Control": "no-cache",
            },
            signal: abort.signal,
          });
          if (
            epoch !== generation ||
            synchronize() !== token ||
            abort.signal.aborted
          ) {
            void response.body?.cancel().catch(() => undefined);
            return;
          }
          nextReadAt = Math.max(
            nextReadAt!,
            retryAfter(response.headers.get("retry-after"), clock())
          );
          if (response.status === 429) {
            failures++;
            nextReadAt = Math.max(
              nextReadAt,
              clock() +
                Math.min(
                  15 * 60_000,
                  LIMITS.readMs * 2 ** Math.min(failures - 1, 4)
                )
            );
          }
          if (
            !response.ok ||
            response.redirected ||
            (response.url && response.url !== url.href)
          ) {
            void response.body?.cancel().catch(() => undefined);
            throw new Error(
              response.status === 429
                ? "source-rate-limited"
                : response.status === 401 || response.status === 403
                  ? "source-denied"
                  : "source-unavailable"
            );
          }
          const age = response.headers.get("age");
          if (
            response.status !== 200 ||
            response.headers.has("content-range") ||
            (age !== null && (!/^\d+$/.test(age) || Number(age) !== 0))
          ) {
            void response.body?.cancel().catch(() => undefined);
            return invalid();
          }
          const bytes = await readBounded(response, abort.signal);
          const fetchedAt = clock();
          if (
            epoch !== generation ||
            synchronize() !== token ||
            abort.signal.aborted
          )
            return;
          state.fetchedAt = fetchedAt;
          if (fetchedAt < attemptedAt) return invalid();
          let value: unknown;
          try {
            value = JSON.parse(
              new TextDecoder("utf-8", { fatal: true }).decode(bytes)
            );
          } catch {
            return invalid();
          }
          const parsed = parse(value, fetchedAt, start);
          for (const [id, previous] of seen) {
            if (fetchedAt - previous.observedAt > LIMITS.displayMs)
              seen.delete(id);
          }
          const incoming = new Map(parsed.map(item => [item.id, item]));
          for (const previous of seen.values()) {
            if (
              !incoming.has(previous.item.id) &&
              Math.max(
                previous.item.publishedAt,
                previous.item.revisionFirstSeenAt
              ) +
                LIMITS.holdMs >
                fetchedAt
            )
              return invalid();
          }
          for (const item of parsed) {
            const previous = seen.get(item.id)?.item;
            if (
              previous &&
              (previous.symbol !== item.symbol ||
                previous.publishedAt > item.publishedAt ||
                previous.firstSeenAt > fetchedAt ||
                previous.revisionFirstSeenAt > fetchedAt)
            )
              return invalid();
            const knownRevisionAt = retainedRevisionAt(item);
            if (knownRevisionAt !== undefined && knownRevisionAt > fetchedAt)
              return invalid();
          }
          const items = parsed.map(item => {
            const firstSeenAt =
              seen.get(item.id)?.item.firstSeenAt ?? fetchedAt;
            const revisionFirstSeenAt = retainedRevisionAt(item) ?? fetchedAt;
            const observed = { ...item, firstSeenAt, revisionFirstSeenAt };
            seen.delete(item.id);
            seen.set(item.id, { item: observed, observedAt: fetchedAt });
            revisions.delete(item.revisionId);
            revisions.set(item.revisionId, revisionFirstSeenAt);
            return observed;
          });
          while (seen.size > MAX_MEMORY) seen.delete(seen.keys().next().value!);
          while (revisions.size > MAX_MEMORY)
            revisions.delete(revisions.keys().next().value!);
          failures = 0;
          state = {
            status: "available",
            detail:
              "Bounded issuer disclosure response only; upstream freshness and exchange-wide coverage are not established.",
            attemptedAt,
            fetchedAt,
            validUntil: fetchedAt + LIMITS.validMs,
            nextReadAt,
            items,
          };
        };
        await Promise.race([
          request(),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => {
              abort.abort();
              reject(new Error("source-unavailable"));
            }, LIMITS.timeoutMs);
          }),
        ]);
      } catch (error) {
        if (epoch === generation && synchronize() === token) {
          const reason = error instanceof Error ? error.message : null;
          state = {
            ...state,
            status:
              reason === "incomplete-response"
                ? "incomplete"
                : reason === "source-rate-limited"
                  ? "rate-limited"
                  : "unavailable",
            detail:
              reason === "incomplete-response"
                ? "Issuer disclosure response could not establish a complete valid page; items withheld."
                : reason === "source-rate-limited"
                  ? "The provider rate-limited this read. Items are withheld until a later permitted check."
                  : reason === "source-denied"
                    ? "The provider denied this read. Verify private India API permission and credential; items withheld."
                    : "Issuer disclosure source unavailable; items withheld.",
            validUntil: null,
            nextReadAt,
            items: [],
          };
        }
      } finally {
        if (timeout !== undefined) clearTimeout(timeout);
        if (epoch === generation) {
          flight = undefined;
          controller = undefined;
        }
      }
    };
    flight = task();
    return flight;
  }
  return { snapshot, refresh };
}

export const disclosureSource = createDisclosureSource();
