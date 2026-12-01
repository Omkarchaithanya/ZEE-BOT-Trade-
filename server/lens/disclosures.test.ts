import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import { DISCLOSURE_LIMITS as LIMITS } from "../../shared/lensDisclosures";
import { createDisclosureSource, disclosureSource } from "./disclosures";

const START = Date.parse("2026-12-01T10:00:00Z");
const KEY = "fixture-token-not-a-real-credential";
const LINK = "https://nsearchives.nseindia.com/corporate/TCS_01122026.pdf";
const row = (override: Record<string, unknown> = {}) => ({
  id: "vendor-one",
  type: "announcement",
  exchange_tickers: [
    { exchange: "NSE", ticker: "TCS" },
    { exchange: "BSE", ticker: "TCS", id: "532540" },
  ],
  source_link: LINK,
  published_date: "2026-12-01T09:50:00Z",
  ai_insights: {
    summary_text: "DO NOT EXPOSE PROVIDER TEXT",
    sentiment: "positive",
  },
  ...override,
});
const page = (
  data: unknown[] = [row()],
  meta: Record<string, unknown> = {}
) => ({
  status: "success",
  data,
  meta: { total_count: data.length, page: 1, limit: data.length, ...meta },
});
const response = (value: unknown = page(), headers: HeadersInit = {}) =>
  new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json", ...headers },
  });
function setup(initial: unknown = page()) {
  let now = START;
  let key: string | undefined = KEY;
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => response(initial));
  const source = createDisclosureSource({
    fetch: fetcher,
    now: () => now,
    credential: () => key,
  });
  return {
    source,
    fetcher,
    snapshot: () => source.snapshot(now),
    advance: (ms: number = LIMITS.readMs) => {
      now += ms;
    },
    remove: () => {
      key = undefined;
    },
    rotate: () => {
      key = `${KEY}-rotated`;
    },
  };
}

beforeEach(() => {
  vi.stubEnv("LENS_DISCLOSURES_ALLOWED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("issuer disclosure boundary", () => {
  it("does not request on construction or snapshot; distinguishes complete empty from malformed", async () => {
    const h = setup(page([]));
    expect(h.snapshot().status).toBe("awaiting-read");
    expect(h.fetcher).not.toHaveBeenCalled();
    await h.source.refresh();
    expect(h.snapshot()).toMatchObject({
      status: "available",
      items: [],
      attemptedAt: START,
      fetchedAt: START,
      validUntil: START + LIMITS.validMs,
    });
    expect(h.snapshot().detail).toContain("coverage are not established");
    h.advance();
    h.fetcher.mockResolvedValueOnce(response({ status: "success", data: [] }));
    await h.source.refresh();
    expect(h.snapshot()).toMatchObject({
      status: "incomplete",
      items: [],
      validUntil: null,
    });
  });

  it("accepts the alternate echoed page-size metadata for complete and empty pages", async () => {
    for (const data of [[], [row()]]) {
      const h = setup(page(data, { limit: 50 }));
      await h.source.refresh();
      expect(h.snapshot().status).toBe("available");
    }
  });

  it("uses only the fixed provider endpoint, exact universe, UTC date, bounded page and safe request options", async () => {
    const h = setup();
    await h.source.refresh();
    const [input, options] = h.fetcher.mock.calls[0];
    const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe(
      "https://stockinsights-ai-main-95a26a0.zuplo.app/api/in/v0/documents/announcement"
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      ticker: AGENT_UNIVERSE.map(i => `NSE:${i.symbol}`).join(","),
      from_date: "2026-11-30",
      page: "1",
      limit: "50",
    });
    expect(options).toMatchObject({
      method: "GET",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: expect.any(AbortSignal),
      headers: { Authorization: `Bearer ${KEY}` },
    });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(h.snapshot());
    for (const secret of [
      KEY,
      "vendor-one",
      "DO NOT EXPOSE",
      "ai_insights",
      "sentiment",
      "summary",
    ])
      expect(serialized).not.toContain(secret);
  });

  it.each([
    [{ exchange: "BSE", ticker: "TCS" }],
    [{ exchange: "NSE", ticker: "NOTINUNIVERSE" }],
    [{ exchange: "NSE", ticker: "tcs" }],
    [
      { exchange: "NSE", ticker: "TCS" },
      { exchange: "NSE", ticker: "INFY" },
    ],
    [
      { exchange: "NSE", ticker: "TCS" },
      { exchange: "NSE", ticker: "TCS" },
    ],
    [{ exchange: "OTHER", ticker: "TCS" }],
    ["NSE:TCS"],
  ])(
    "rejects mismatched, absent or ambiguous NSE identity %#",
    async (...tickers) => {
      const h = setup(page([row({ exchange_tickers: tickers })]));
      await h.source.refresh();
      expect(h.snapshot()).toMatchObject({ status: "incomplete", items: [] });
    }
  );

  it.each([
    undefined,
    null,
    "https://www.nseindia.com/companies-listing/corporate-filings-announcements",
    "http://nsearchives.nseindia.com/corporate/a.pdf",
    "https://nsearchives.nseindia.com.evil.test/corporate/a.pdf",
    "https://user@nsearchives.nseindia.com/corporate/a.pdf",
    "https://nsearchives.nseindia.com:443/corporate/a.pdf",
    `${LINK}?download=1`,
    `${LINK}#page=1`,
    "https://nsearchives.nseindia.com/corporate/a.html",
    "https://nsearchives.nseindia.com/corporate/a.js.pdf",
    "https://nsearchives.nseindia.com/corporate/../a.pdf",
    "https://nsearchives.nseindia.com/corporate/%61.pdf",
    "https://www.bseindia.com/xml-data/corpfiling/Other/a.pdf",
    "https://nsearchives.nseindia.com/corporate/a\\b.pdf",
    "https://nsearchives.nseindia.com/corporate/a.svg",
    "javascript:alert(1)",
  ])(
    "rejects missing or unsafe document link %s without fallback",
    async source_link => {
      const h = setup(page([row({ source_link })]));
      await h.source.refresh();
      expect(h.snapshot()).toMatchObject({ status: "incomplete", items: [] });
      expect(h.fetcher).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    "https://archives.nseindia.com/corporate/TCS.pdf",
    "https://www.bseindia.com/xml-data/corpfiling/AttachLive/TCS.pdf",
    "https://www.bseindia.com/xml-data/corpfiling/AttachHis/TCS.docx",
  ])("accepts only a direct known archive attachment %s", async source_link => {
    const h = setup(page([row({ source_link })]));
    await h.source.refresh();
    expect(h.snapshot().items[0]?.originalUrl).toBe(source_link);
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    { status: "error", data: [], meta: { total_count: 0, page: 1, limit: 0 } },
    page([row()], { total_count: 2 }),
    page([row()], { total_count: "1" }),
    page([row()], { page: 2 }),
    page([row()], { limit: 2 }),
    page([row()], { limit: 51 }),
    page([row()], { page: "1" }),
    page([row(), { id: "partial" }]),
    page(Array.from({ length: 50 }, (_, i) => row({ id: `id-${i}` }))),
    page([row({ id: 12 })]),
    page([row({ type: "report" })]),
    page([row({ exchange_tickers: [] })]),
  ])(
    "withholds the entire malformed, partial, paginated or limit-bound page %#",
    async fixture => {
      const h = setup(fixture);
      await h.source.refresh();
      expect(h.snapshot()).toMatchObject({ status: "incomplete", items: [] });
    }
  );

  it.each([
    "2026-12-01T10:00:01Z",
    "2026-02-30T09:00:00Z",
    "2026-11-31T09:00:00Z",
    "2026-12-01T24:00:00Z",
    "2026-12-01T09:00:60Z",
    "2026-12-01T09:00:00",
    "2026-12-01",
    "2026-12-01T09:00:00+24:00",
    "2026-12-01T09:00:00-00:00",
    "2026-11-29T23:59:59Z",
    "2026-12-01T09:00:00+05:99",
  ])(
    "rejects future, implicit-zone, invalid calendar or out-of-query publication %s",
    async published_date => {
      const h = setup(page([row({ published_date })]));
      await h.source.refresh();
      expect(h.snapshot()).toMatchObject({ status: "incomplete", items: [] });
    }
  );

  it("normalizes explicit offsets, preserves raw vintage, and accepts date-granularity older observations", async () => {
    const raw = "2026-12-01T15:20:00+05:30";
    const h = setup(
      page([
        row({ published_date: raw }),
        row({ id: "older", published_date: "2026-11-30T00:01:00Z" }),
      ])
    );
    await h.source.refresh();
    expect(h.snapshot().status).toBe("available");
    expect(h.snapshot().items[0]).toMatchObject({
      publishedAt: Date.parse("2026-12-01T09:50:00Z"),
      publishedDateRaw: raw,
    });
  });

  it("deduplicates identical rows without extending publication or observation clocks on repeat", async () => {
    const h = setup(page([row(), row()]));
    await h.source.refresh();
    const first = h.snapshot().items[0];
    expect(h.snapshot().items).toHaveLength(1);
    h.advance();
    await h.source.refresh();
    expect(h.snapshot().items[0]).toEqual(first);
    expect(h.snapshot().fetchedAt).toBe(START + LIMITS.readMs);
    expect(h.snapshot().validUntil).toBe(
      START + LIMITS.readMs + LIMITS.validMs
    );
    h.snapshot().items[0].symbol = "MUTATED";
    expect(h.snapshot().items[0].symbol).toBe("TCS");
  });

  it("binds revisions to link and raw publication vintage, retaining first observation", async () => {
    const h = setup();
    await h.source.refresh();
    const first = h.snapshot().items[0];
    h.advance();
    h.fetcher.mockResolvedValueOnce(
      response(page([row({ source_link: LINK.replace("TCS_", "TCS_REV_") })]))
    );
    await h.source.refresh();
    const revised = h.snapshot().items[0];
    expect(revised.id).toBe(first.id);
    expect(revised.revisionId).not.toBe(first.revisionId);
    expect(revised.firstSeenAt).toBe(START);
    expect(revised.revisionFirstSeenAt).toBe(START + LIMITS.readMs);
    expect(revised.publishedAt).toBe(first.publishedAt);
    h.advance();
    h.fetcher.mockResolvedValueOnce(
      response(
        page([
          row({
            source_link: revised.originalUrl,
            published_date: "2026-12-01T15:20:00+05:30",
          }),
        ])
      )
    );
    await h.source.refresh();
    expect(h.snapshot().items[0].revisionId).not.toBe(revised.revisionId);
    expect(h.snapshot().items[0].revisionFirstSeenAt).toBe(
      START + 2 * LIMITS.readMs
    );
  });

  it("does not reuse a revision clock from an expired issuer observation", async () => {
    const h = setup();
    await h.source.refresh();
    const first = h.snapshot().items[0];
    h.advance(LIMITS.displayMs + 1);
    await h.source.refresh();
    expect(h.snapshot().items[0]).toMatchObject({
      id: first.id,
      revisionId: first.revisionId,
      publishedAt: first.publishedAt,
      firstSeenAt: START + LIMITS.displayMs + 1,
      revisionFirstSeenAt: START + LIMITS.displayMs + 1,
    });
  });

  it("rejects conflicting same-ID versions, timestamp regression, identity change and unexplained recent disappearance", async () => {
    const conflict = setup(
      page([row(), row({ source_link: LINK.replace("TCS_", "REV_") })])
    );
    await conflict.source.refresh();
    expect(conflict.snapshot().status).toBe("incomplete");
    for (const next of [
      page([]),
      page([row({ published_date: "2026-12-01T09:49:59Z" })]),
      page([row({ exchange_tickers: [{ exchange: "NSE", ticker: "INFY" }] })]),
    ]) {
      const h = setup();
      await h.source.refresh();
      h.advance();
      h.fetcher.mockResolvedValueOnce(response(next));
      await h.source.refresh();
      expect(h.snapshot()).toMatchObject({ status: "incomplete", items: [] });
    }
  });

  it("allows an expired hold to disappear without asserting withdrawal", async () => {
    const h = setup();
    await h.source.refresh();
    h.advance(LIMITS.holdMs + 1);
    h.fetcher.mockResolvedValueOnce(response(page([])));
    await h.source.refresh();
    expect(h.snapshot()).toMatchObject({ status: "available", items: [] });
  });

  it("singleflights concurrent calls, timestamps body completion and throttles attempts", async () => {
    const h = setup();
    let finish!: (r: Response) => void;
    h.fetcher.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const a = h.source.refresh(),
      b = h.source.refresh();
    expect(a).toBe(b);
    expect(h.snapshot()).toMatchObject({ status: "checking", items: [] });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
    h.advance(1000);
    finish(response());
    await a;
    expect(h.snapshot()).toMatchObject({
      attemptedAt: START,
      fetchedAt: START + 1000,
      validUntil: START + 1000 + LIMITS.validMs,
    });
    await h.source.refresh();
    expect(h.fetcher).toHaveBeenCalledTimes(1);
    h.advance(LIMITS.readMs - 1000);
    await h.source.refresh();
    expect(h.fetcher).toHaveBeenCalledTimes(2);
  });

  it("expires exactly at the deadline and withholds old items after failures with no fallback", async () => {
    const h = setup();
    await h.source.refresh();
    h.advance(LIMITS.validMs);
    expect(h.snapshot()).toMatchObject({ status: "stale", items: [] });
    h.fetcher.mockRejectedValueOnce(new Error(`BODY-AND-SECRET-${KEY}`));
    await h.source.refresh();
    expect(h.snapshot()).toMatchObject({
      status: "unavailable",
      items: [],
      validUntil: null,
    });
    expect(JSON.stringify(h.snapshot())).not.toContain(KEY);
    expect(h.fetcher).toHaveBeenCalledTimes(2);
    expect(h.source.snapshot(START - 1).items).toEqual([]);
  });

  it.each(["1", "60", "bad"])("rejects advertised cached Age %s", async age => {
    const h = setup();
    h.fetcher.mockResolvedValueOnce(response(page(), { age }));
    await h.source.refresh();
    expect(h.snapshot()).toMatchObject({ status: "incomplete", items: [] });
  });
  it("permits Age zero but never claims that repeats establish upstream freshness", async () => {
    const h = setup();
    h.fetcher.mockResolvedValueOnce(response(page(), { age: "0" }));
    await h.source.refresh();
    expect(h.snapshot().status).toBe("available");
    expect(h.snapshot().detail).toContain("upstream freshness");
  });

  it("honors Retry-After seconds, HTTP-date, and increasing 429 backoff", async () => {
    const h = setup();
    h.fetcher.mockResolvedValueOnce(
      new Response("DO NOT READ", {
        status: 429,
        headers: { "retry-after": "180" },
      })
    );
    await h.source.refresh();
    expect(h.snapshot()).toMatchObject({
      status: "rate-limited",
      nextReadAt: START + 180_000,
      items: [],
    });
    h.advance();
    await h.source.refresh();
    expect(h.fetcher).toHaveBeenCalledTimes(1);
    h.advance(120_000);
    h.fetcher.mockResolvedValueOnce(new Response("", { status: 429 }));
    await h.source.refresh();
    expect(h.snapshot().nextReadAt).toBe(START + 300_000);
    h.advance(120_000);
    h.fetcher.mockResolvedValueOnce(
      new Response("", {
        status: 503,
        headers: { "retry-after": new Date(START + 900_000).toUTCString() },
      })
    );
    await h.source.refresh();
    expect(h.snapshot().nextReadAt).toBe(START + 900_000);
    expect(h.snapshot().items).toEqual([]);
  });

  it("reports a denied source read without using or leaking the response body", async () => {
    const h = setup();
    h.fetcher.mockResolvedValueOnce(new Response(KEY, { status: 403 }));
    await h.source.refresh();
    expect(h.snapshot()).toMatchObject({ status: "unavailable", items: [] });
    expect(h.snapshot().detail).toContain("denied this read");
    expect(JSON.stringify(h.snapshot())).not.toContain(KEY);
  });

  it("withholds a schema-valid body marked as partial by HTTP", async () => {
    const h = setup();
    h.fetcher.mockResolvedValueOnce(
      new Response(JSON.stringify(page([])), { status: 206 })
    );
    await h.source.refresh();
    expect(h.snapshot()).toMatchObject({ status: "incomplete", items: [] });
  });

  it("enforces the eight-second deadline even if the injected transport ignores abort", async () => {
    vi.useFakeTimers();
    const h = setup();
    h.fetcher.mockImplementationOnce(() => new Promise(() => undefined));
    const task = h.source.refresh();
    await vi.advanceTimersByTimeAsync(LIMITS.timeoutMs);
    await task;
    expect(h.snapshot().status).toBe("unavailable");
    expect(h.fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it("caps declared and streaming response bytes, malformed JSON and redirects without secondary reads", async () => {
    const fixtures = [
      new Response("{}", {
        headers: { "content-length": String(LIMITS.maxBytes + 1) },
      }),
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(LIMITS.maxBytes));
            c.enqueue(new Uint8Array(1));
            c.close();
          },
        })
      ),
      new Response("not-json"),
      new Response("", {
        status: 302,
        headers: { location: "https://evil.test/" },
      }),
    ];
    for (const fixture of fixtures) {
      const h = setup();
      h.fetcher.mockResolvedValueOnce(fixture);
      await h.source.refresh();
      expect(["incomplete", "unavailable"]).toContain(h.snapshot().status);
      expect(h.snapshot().items).toEqual([]);
      expect(h.fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("requires explicit permission plus a valid token; singleton remains inert without a credential", async () => {
    for (const token of [
      undefined,
      "",
      "short",
      "bad\r\nAuthorization:evil",
      "placeholder-token-not-usable",
      " key-with-whitespace ",
    ]) {
      const fetcher = vi.fn<typeof fetch>();
      const source = createDisclosureSource({
        fetch: fetcher,
        credential: () => token,
      });
      await source.refresh();
      expect(source.snapshot(START).status).toBe("not-configured");
      expect(fetcher).not.toHaveBeenCalled();
    }
    vi.stubEnv("LENS_DISCLOSURES_ALLOWED", "TRUE");
    const h = setup();
    await h.source.refresh();
    expect(h.snapshot().status).toBe("not-configured");
    expect(h.fetcher).not.toHaveBeenCalled();
    vi.stubEnv("STOCKINSIGHTS_API_KEY", "");
    expect(disclosureSource.snapshot(START).status).toBe("not-configured");
  });

  it("immediately erases cached observations on removal, rotation or permission revocation", async () => {
    const h = setup();
    await h.source.refresh();
    h.remove();
    expect(h.snapshot()).toMatchObject({
      status: "not-configured",
      items: [],
      fetchedAt: null,
      attemptedAt: null,
    });
    h.rotate();
    expect(h.snapshot()).toMatchObject({
      status: "awaiting-read",
      items: [],
      fetchedAt: null,
    });
    await h.source.refresh();
    expect(h.fetcher).toHaveBeenCalledTimes(1);
    h.advance();
    await h.source.refresh();
    expect(h.snapshot().items[0].firstSeenAt).toBe(START + LIMITS.readMs);
    vi.stubEnv("LENS_DISCLOSURES_ALLOWED", "false");
    expect(h.snapshot()).toMatchObject({ status: "not-configured", items: [] });
  });

  it("does not admit an in-flight response after credential removal", async () => {
    const h = setup();
    let finish!: (r: Response) => void;
    h.fetcher.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const task = h.source.refresh();
    h.remove();
    expect(h.snapshot().status).toBe("not-configured");
    finish(response());
    await task;
    expect(h.snapshot()).toMatchObject({
      status: "not-configured",
      items: [],
      fetchedAt: null,
    });
  });

  it("timestamps completed malformed bodies but not arrival of response headers", async () => {
    const h = setup();
    let body!: ReadableStreamDefaultController<Uint8Array>;
    h.fetcher.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(c) {
            body = c;
          },
        })
      )
    );
    const task = h.source.refresh();
    await Promise.resolve();
    expect(h.snapshot().fetchedAt).toBeNull();
    h.advance(2500);
    body.enqueue(new TextEncoder().encode("not-json"));
    body.close();
    await task;
    expect(h.snapshot()).toMatchObject({
      status: "incomplete",
      fetchedAt: START + 2500,
      items: [],
    });
  });

  it("times out a blocked streaming body and cancels its reader", async () => {
    vi.useFakeTimers();
    const h = setup();
    const cancel = vi.fn();
    h.fetcher.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode("{"));
          },
          cancel,
        })
      )
    );
    const task = h.source.refresh();
    await vi.advanceTimersByTimeAsync(LIMITS.timeoutMs);
    await task;
    expect(h.snapshot()).toMatchObject({
      status: "unavailable",
      fetchedAt: null,
      items: [],
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("does not let an ignored abort's late response mutate state or Retry-After", async () => {
    vi.useFakeTimers();
    const h = setup();
    let finish!: (r: Response) => void;
    h.fetcher.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const task = h.source.refresh();
    await vi.advanceTimersByTimeAsync(LIMITS.timeoutMs);
    await task;
    finish(response(page(), { "retry-after": "9000" }));
    await Promise.resolve();
    await Promise.resolve();
    expect(h.snapshot()).toMatchObject({
      status: "unavailable",
      items: [],
      fetchedAt: null,
      nextReadAt: START + LIMITS.readMs,
    });
  });

  it("rejects conflicting exchange identities even when their NSE mapping agrees", async () => {
    const h = setup(
      page([
        row(),
        row({
          exchange_tickers: [
            { exchange: "NSE", ticker: "TCS" },
            { exchange: "BSE", ticker: "INFY" },
          ],
        }),
      ])
    );
    await h.source.refresh();
    expect(h.snapshot()).toMatchObject({ status: "incomplete", items: [] });
  });
});
