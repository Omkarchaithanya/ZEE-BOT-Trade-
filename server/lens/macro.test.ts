import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RBI = "https://rbi.org.in/pressreleases_rss.xml";
const FED = "https://www.federalreserve.gov/feeds/press_monetary.xml";
const START = Date.parse("2026-12-01T10:00:00Z");
const item = (
  host: string,
  opts: { title?: string; date?: string; link?: string; id?: string } = {}
) =>
  `<item><title>${opts.title ?? "Official policy release"}</title><link>${opts.link ?? `https://${host}/release/${opts.id ?? "one"}`}</link><pubDate>${opts.date ?? (host === "rbi.org.in" ? "Tue, 01 Dec 2026 12:30:00" : "Tue, 01 Dec 2026 07:00:00 GMT")}</pubDate><description><![CDATA[Full text must not be returned.]]></description></item>`;
const rss = (items: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Official</title>${items}</channel></rss>`;
const host = (url: string) =>
  url === RBI ? "rbi.org.in" : "www.federalreserve.gov";
let fetcher: ReturnType<typeof vi.fn>;
async function service() {
  return import("./macro");
}
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(START);
  fetcher = vi.fn(
    async (url: string) => new Response(rss(item(host(url))), { status: 200 })
  );
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("official macro headline boundary", () => {
  it("GETs only two fixed endpoints without redirects, credentials or caller URLs", async () => {
    const { getMacroContext } = await service();
    const data = await getMacroContext();
    expect(fetcher.mock.calls.map(call => call[0])).toEqual([RBI, FED]);
    for (const call of fetcher.mock.calls)
      expect(call[1]).toMatchObject({
        method: "GET",
        redirect: "error",
        credentials: "omit",
        signal: expect.any(AbortSignal),
      });
    expect(data.kind).toBe("official-release-headlines");
    expect(data.providers.map(row => row.status)).toEqual([
      "available",
      "available",
    ]);
    expect(JSON.stringify(data)).not.toContain("Full text");
    expect(data.providers[0].releases[0]).toMatchObject({
      publisherDateRaw: "Tue, 01 Dec 2026 12:30:00",
      publisherDateAt: null,
      firstSeenAt: START,
      fetchedAt: START,
      firstSeenBasis: "in-memory observation only; not publication or newness",
    });
    expect(data.providers[1].releases[0].publisherDateAt).toBe(
      Date.parse("2026-12-01T07:00:00Z")
    );
    expect(data.providers[0].releases[0]).not.toHaveProperty("isNew");
  });
  it("normalizes an explicitly offset RBI date without inventing a timezone", async () => {
    fetcher.mockImplementation(
      async (url: string) =>
        new Response(
          rss(item(host(url), { date: "Tue, 01 Dec 2026 12:30:00 +0530" }))
        )
    );
    const data = await (await service()).getMacroContext();
    expect(data.providers[0].releases[0].publisherDateAt).toBe(
      Date.parse("2026-12-01T07:00:00Z")
    );
  });
  it("accepts the verified RBI HTTPS item-link host and preserves raw date whitespace", async () => {
    fetcher.mockImplementation(
      async (url: string) =>
        new Response(
          rss(
            item(
              host(url),
              url === RBI
                ? {
                    link: "https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=fixture",
                    date: "  Tue, 01 Dec 2026 12:30:00  ",
                  }
                : {}
            )
          )
        )
    );
    const data = await (await service()).getMacroContext();
    expect(data.providers[0].status).toBe("available");
    expect(data.providers[0].releases[0]).toMatchObject({
      publisherDateRaw: "  Tue, 01 Dec 2026 12:30:00  ",
      publisherDateAt: null,
    });
  });
  it("keeps raw invalid dates and minimal title/link syndication metadata", async () => {
    fetcher.mockImplementation(
      async (url: string) =>
        new Response(
          rss(
            `<item><title>Minimal release</title><link>https://${host(url)}/minimal</link></item>`
          )
        )
    );
    const data = await (await service()).getMacroContext();
    expect(data.providers[0].releases[0]).toMatchObject({
      publisherDateRaw: null,
      publisherDateAt: null,
    });
  });
  it("shares concurrent reads, caches by provider, and protects cache from caller mutation", async () => {
    const { getMacroContext, MACRO_LIMITS } = await service();
    const [first, second] = await Promise.all([
      getMacroContext(),
      getMacroContext(),
      getMacroContext(),
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    first.providers[0].releases[0].title = "Mutated";
    expect(second.providers[0].releases[0].title).toBe(
      "Official policy release"
    );
    await getMacroContext();
    expect(fetcher).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(MACRO_LIMITS.cacheMs);
    const later = await getMacroContext();
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(later.providers[0].releases[0].firstSeenAt).toBe(START);
    expect(later.providers[0].releases[0].fetchedAt).toBe(
      START + MACRO_LIMITS.cacheMs
    );
  });
  it("withholds stale releases after refresh failure, backs off and recovers on demand only", async () => {
    const { getMacroContext, MACRO_LIMITS } = await service();
    await getMacroContext();
    vi.advanceTimersByTime(MACRO_LIMITS.cacheMs);
    fetcher.mockImplementation(async (url: string) =>
      url === RBI
        ? new Response("unavailable", { status: 503 })
        : new Response(rss(item(host(url))))
    );
    const failed = await getMacroContext();
    expect(failed.providers[0]).toMatchObject({
      status: "unavailable",
      releases: [],
      fetchedAt: null,
    });
    expect(failed.providers[1].status).toBe("available");
    const calls = fetcher.mock.calls.length;
    await getMacroContext();
    expect(fetcher).toHaveBeenCalledTimes(calls);
    vi.advanceTimersByTime(MACRO_LIMITS.backoffMs);
    expect(fetcher).toHaveBeenCalledTimes(calls); // no timer-driven publisher calls
    const again = await getMacroContext();
    expect(again.providers[0].nextReadAt - Date.now()).toBe(
      2 * MACRO_LIMITS.backoffMs
    );
    vi.advanceTimersByTime(2 * MACRO_LIMITS.backoffMs);
    fetcher.mockImplementation(
      async (url: string) => new Response(rss(item(host(url))))
    );
    const recovered = await getMacroContext();
    expect(recovered.providers[0].status).toBe("available");
    expect(recovered.providers[0].releases[0].firstSeenAt).toBe(START);
  });
  it("caps failure backoff, without sustained retry jobs", async () => {
    const { getMacroContext, MACRO_LIMITS } = await service();
    fetcher.mockRejectedValue(new Error("secret network exception"));
    for (let attempt = 0; attempt < 8; attempt++) {
      const data = await getMacroContext();
      expect(JSON.stringify(data)).not.toContain("secret network exception");
      const wait = data.providers[0].nextReadAt - Date.now();
      expect(wait).toBe(
        Math.min(
          MACRO_LIMITS.maxBackoffMs,
          MACRO_LIMITS.backoffMs * 2 ** Math.min(attempt, 4)
        )
      );
      vi.advanceTimersByTime(wait);
    }
    expect(fetcher).toHaveBeenCalledTimes(16);
  });
  it("retains first observation across revisions but changes metadata revision identity", async () => {
    const { getMacroContext, MACRO_LIMITS } = await service();
    const first = (await getMacroContext()).providers[0].releases[0];
    vi.advanceTimersByTime(MACRO_LIMITS.cacheMs);
    fetcher.mockImplementation(
      async (url: string) =>
        new Response(
          rss(item(host(url), { title: "Revised official heading" }))
        )
    );
    const revision = (await getMacroContext()).providers[0].releases[0];
    expect(revision.id).toBe(first.id);
    expect(revision.firstSeenAt).toBe(first.firstSeenAt);
    expect(revision.revisionId).not.toBe(first.revisionId);
    expect(revision.revisionFirstSeenAt).toBe(START + MACRO_LIMITS.cacheMs);
    vi.advanceTimersByTime(MACRO_LIMITS.cacheMs);
    const repeated = (await getMacroContext()).providers[0].releases[0];
    expect(repeated.revisionFirstSeenAt).toBe(revision.revisionFirstSeenAt);
  });
  it("returns at most eight unique items in publisher order, not date sorting", async () => {
    fetcher.mockImplementation(
      async (url: string) =>
        new Response(
          rss(
            Array.from({ length: 12 }, (_, i) =>
              item(host(url), { id: String(i), title: `Release ${i}` })
            ).join("")
          )
        )
    );
    const data = await (await service()).getMacroContext();
    expect(data.providers[0].releases.map(row => row.title)).toEqual(
      Array.from({ length: 8 }, (_, i) => `Release ${i}`)
    );
  });
  it("renders CDATA headline as plain text and drops full text", async () => {
    fetcher.mockImplementation(
      async (url: string) =>
        new Response(
          rss(item(host(url), { title: "<![CDATA[<b>Policy</b> & context]]>" }))
        )
    );
    const data = await (await service()).getMacroContext();
    expect(data.providers[0].releases[0].title).toBe("Policy & context");
  });
  it.each([
    ["mismatched XML", "<rss><channel><item></channel></rss>"],
    ["truncated XML", "<rss><channel>"],
    ["non-feed XML", "<html><body>blocked</body></html>"],
    [
      "DTD",
      '<!DOCTYPE rss [<!ENTITY x SYSTEM "https://evil.test/">]><rss><channel>&x;</channel></rss>',
    ],
    [
      "entity expansion",
      '<!DOCTYPE rss [<!ENTITY a "a"><!ENTITY b "&a;&a;">]><rss/>',
    ],
    ["unknown entity", rss(item("rbi.org.in", { title: "Unknown &unsafe;" }))],
    [
      "unsafe HTTP link",
      rss(item("rbi.org.in", { link: "http://rbi.org.in/release" })),
    ],
    [
      "off-host link",
      rss(item("rbi.org.in", { link: "https://evil.test/release" })),
    ],
    [
      "host suffix",
      rss(item("rbi.org.in", { link: "https://rbi.org.in.evil.test/release" })),
    ],
    [
      "credentials",
      rss(item("rbi.org.in", { link: "https://secret@rbi.org.in/release" })),
    ],
    [
      "custom port",
      rss(item("rbi.org.in", { link: "https://rbi.org.in:444/release" })),
    ],
    [
      "nested markup",
      rss(item("rbi.org.in", { title: "<script>bad()</script>" })),
    ],
    ["oversized title", rss(item("rbi.org.in", { title: "x".repeat(1_001) }))],
    ["too many feed items", rss(item("rbi.org.in").repeat(201))],
    [
      "too much nesting",
      `<rss><channel>${"<node>".repeat(25)}${"</node>".repeat(25)}</channel></rss>`,
    ],
  ])(
    "fails closed for %s with no raw error or stale replacement",
    async (_name, body) => {
      const { getMacroContext, MACRO_LIMITS } = await service();
      await getMacroContext();
      vi.advanceTimersByTime(MACRO_LIMITS.cacheMs);
      fetcher.mockImplementation(async () => new Response(body));
      const data = await getMacroContext();
      expect(data.providers[0]).toMatchObject({
        status: "unavailable",
        releases: [],
        fetchedAt: null,
      });
      expect(fetcher).toHaveBeenCalledTimes(4); // XML never triggers further network access
    }
  );
  it("rejects oversized declared content before reading", async () => {
    const { getMacroContext, MACRO_LIMITS } = await service();
    fetcher.mockImplementation(
      async () =>
        new Response("", {
          headers: { "content-length": String(MACRO_LIMITS.maxBytes + 1) },
        })
    );
    expect(
      (await getMacroContext()).providers.every(
        row => row.status === "unavailable"
      )
    ).toBe(true);
  });
  it("enforces streaming byte limit even with no content-length", async () => {
    const { getMacroContext, MACRO_LIMITS } = await service();
    fetcher.mockImplementation(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(MACRO_LIMITS.maxBytes + 1));
              controller.close();
            },
          })
        )
    );
    expect(
      (await getMacroContext()).providers.every(
        row => row.status === "unavailable"
      )
    ).toBe(true);
  });
  it("times out an outstanding official GET and returns unavailable", async () => {
    const { getMacroContext, MACRO_LIMITS } = await service();
    fetcher.mockImplementation(
      (_url: string, options: RequestInit) =>
        new Promise((_resolve, reject) =>
          options.signal!.addEventListener("abort", () =>
            reject(new Error("aborted"))
          )
        )
    );
    const pending = getMacroContext();
    await vi.advanceTimersByTimeAsync(MACRO_LIMITS.timeoutMs);
    expect(
      (await pending).providers.every(
        row => row.status === "unavailable" && row.releases.length === 0
      )
    ).toBe(true);
  });
});
