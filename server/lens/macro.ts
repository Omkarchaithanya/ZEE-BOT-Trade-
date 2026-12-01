import { createHash } from "node:crypto";
import { SaxesParser } from "saxes";

// No caller-supplied URL, redirects, credentials, persistence or background work.
export const MACRO_LIMITS = Object.freeze({
  timeoutMs: 8_000,
  maxBytes: 512 * 1024,
  maxFeedItems: 200,
  maxRows: 8,
  maxSeen: 512,
  cacheMs: 5 * 60_000,
  backoffMs: 60_000,
  maxBackoffMs: 15 * 60_000,
  maxDepth: 24,
  maxNodes: 12_000,
});
const PROVIDERS = [
  {
    id: "rbi",
    label: "Reserve Bank of India",
    endpoint: "https://rbi.org.in/pressreleases_rss.xml",
    linkHosts: ["rbi.org.in", "www.rbi.org.in"] as readonly string[],
  },
  {
    id: "fed",
    label: "Federal Reserve · monetary policy",
    endpoint: "https://www.federalreserve.gov/feeds/press_monetary.xml",
    linkHosts: ["www.federalreserve.gov"] as readonly string[],
  },
] as const;
type Provider = (typeof PROVIDERS)[number];
export type MacroRelease = {
  id: string;
  title: string;
  link: string;
  publisherDateRaw: string | null;
  publisherDateAt: number | null;
  fetchedAt: number;
  firstSeenAt: number;
  firstSeenBasis: "in-memory observation only; not publication or newness";
  revisionId: string;
  revisionFirstSeenAt: number;
};
export type MacroProviderRow = {
  provider: Provider["id"];
  label: string;
  endpoint: string;
  status: "available" | "unavailable";
  detail: string;
  attemptedAt: number;
  fetchedAt: number | null;
  nextReadAt: number;
  releases: MacroRelease[];
};
export type MacroContext = {
  serverAt: number;
  kind: "official-release-headlines";
  providers: MacroProviderRow[];
};
type ParsedRelease = Pick<
  MacroRelease,
  "title" | "link" | "publisherDateRaw" | "publisherDateAt"
>;
type State = {
  row?: MacroProviderRow;
  flight?: Promise<MacroProviderRow>;
  failures: number;
  seen: Map<string, number>;
  revisions: Map<string, number>;
};
const states = new Map<string, State>();
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

function observeClock(store: Map<string, number>, key: string, at: number) {
  const known = store.get(key);
  if (known !== undefined) return known;
  if (store.size >= MACRO_LIMITS.maxSeen)
    store.delete(store.keys().next().value!);
  store.set(key, at);
  return at;
}

function publisherLink(value: string, provider: Provider): string {
  if (value.length > 2_048 || /[\s\u0000-\u001f\u007f\\]/u.test(value))
    throw new Error("invalid-metadata");
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    !provider.linkHosts.includes(url.hostname) ||
    url.username ||
    url.password ||
    url.port ||
    url.hash
  ) {
    throw new Error("invalid-metadata");
  }
  // Never dereferenced by the server; only an official publisher hyperlink.
  return url.href;
}
function plainText(value: string): string {
  return value
    .replace(/<[^>]*>/gu, " ")
    .replace(/[\u0000-\u001f\u007f]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}
function normalizeDate(raw: string | null): number | null {
  // Date.parse must never infer the host's timezone for RBI's offset-free dates.
  if (
    !raw ||
    !/\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?\s*(?:GMT|UTC|[+-]\d{4}|[+-]\d{2}:\d{2}|Z)\s*$/iu.test(
      raw
    )
  )
    return null;
  const at = Date.parse(raw);
  return Number.isFinite(at) ? at : null;
}
function parseFeed(xml: string, provider: Provider): ParsedRelease[] {
  // Reject declarations before parser entry as well as at the parser's doctype event.
  // Saxes has no network/entity resolver; only built-in XML entities are accepted.
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(xml)) throw new Error("unsafe-xml");
  const parser = new SaxesParser({ xmlns: false });
  const stack: string[] = [];
  let nodes = 0;
  let itemCount = 0;
  let channelSeen = false;
  let item: Record<string, string> | undefined;
  const rows: ParsedRelease[] = [];
  parser.on("doctype", () => {
    throw new Error("unsafe-xml");
  });
  parser.on("error", () => {
    throw new Error("malformed-xml");
  });
  parser.on("opentag", tag => {
    stack.push(tag.name);
    if (++nodes > MACRO_LIMITS.maxNodes || stack.length > MACRO_LIMITS.maxDepth)
      throw new Error("xml-limit");
    if (stack.length === 1 && tag.name !== "rss")
      throw new Error("invalid-feed");
    if (stack.join("/") === "rss/channel") channelSeen = true;
    if (stack.join("/") === "rss/channel/item") {
      if (++itemCount > MACRO_LIMITS.maxFeedItems)
        throw new Error("item-limit");
      item = {};
    }
    if (
      item &&
      stack.length === 4 &&
      ["title", "link", "pubDate"].includes(tag.name)
    ) {
      if (Object.hasOwn(item, tag.name)) throw new Error("duplicate-metadata");
      item[tag.name] = "";
    }
    // Metadata must be text or CDATA, never nested markup.
    if (
      item &&
      stack.length > 4 &&
      ["title", "link", "pubDate"].includes(stack[3])
    )
      throw new Error("invalid-metadata");
  });
  const text = (value: string) => {
    const field = stack[3];
    if (
      item &&
      stack.length === 4 &&
      ["title", "link", "pubDate"].includes(field)
    ) {
      item[field] += value;
      if (
        item[field].length >
        (field === "title" ? 1_000 : field === "link" ? 2_048 : 160)
      )
        throw new Error("metadata-limit");
    }
  };
  parser.on("text", text);
  parser.on("cdata", text);
  parser.on("closetag", () => {
    if (stack.join("/") === "rss/channel/item" && item) {
      const title = plainText(item.title ?? "");
      const link = publisherLink((item.link ?? "").trim(), provider);
      if (!title) throw new Error("invalid-metadata");
      // Preserve publisher's date string, including its absence of an offset.
      const publisherDateRaw = item.pubDate?.trim() ? item.pubDate : null;
      rows.push({
        title,
        link,
        publisherDateRaw,
        publisherDateAt: normalizeDate(publisherDateRaw),
      });
      item = undefined;
    }
    stack.pop();
  });
  parser.write(xml).close();
  if (!channelSeen || !rows.length) throw new Error("empty-feed");
  // Preserve publisher order: latest release set, not inferred chronological ticks.
  return rows;
}
async function readOfficial(
  provider: Provider,
  signal: AbortSignal
): Promise<string> {
  const response = await fetch(provider.endpoint, {
    method: "GET",
    redirect: "error",
    credentials: "omit",
    signal,
    headers: { Accept: "application/rss+xml, application/xml, text/xml" },
  });
  if (!response.ok || (response.url && response.url !== provider.endpoint)) {
    await response.body?.cancel();
    throw new Error("http-unavailable");
  }
  const length = response.headers.get("content-length");
  if (
    length &&
    (!/^\d+$/u.test(length) || Number(length) > MACRO_LIMITS.maxBytes)
  ) {
    await response.body?.cancel();
    throw new Error("byte-limit");
  }
  if (!response.body) throw new Error("empty-body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MACRO_LIMITS.maxBytes) throw new Error("byte-limit");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks)
  );
}
async function refresh(
  provider: Provider,
  state: State
): Promise<MacroProviderRow> {
  const attemptedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MACRO_LIMITS.timeoutMs);
  const base = {
    provider: provider.id,
    label: provider.label,
    endpoint: provider.endpoint,
    attemptedAt,
  };
  try {
    const xml = await readOfficial(provider, controller.signal);
    const fetchedAt = Date.now();
    const parsed = parseFeed(xml, provider);
    const unique = new Set<string>();
    const releases = parsed
      .flatMap(row => {
        const id = hash(`${provider.id}\n${row.link}`);
        if (unique.has(id)) return [];
        unique.add(id);
        const revisionId = hash(
          `${row.title}\n${row.link}\n${row.publisherDateRaw ?? ""}`
        );
        return [
          {
            ...row,
            id,
            fetchedAt,
            firstSeenAt: observeClock(state.seen, id, fetchedAt),
            revisionFirstSeenAt: observeClock(
              state.revisions,
              revisionId,
              fetchedAt
            ),
            firstSeenBasis:
              "in-memory observation only; not publication or newness" as const,
            revisionId,
          },
        ];
      })
      .slice(0, MACRO_LIMITS.maxRows);
    state.failures = 0;
    state.row = {
      ...base,
      status: "available",
      detail:
        "Latest publisher-ordered headline set; no full text, consensus or market ticks.",
      fetchedAt,
      nextReadAt: Date.now() + MACRO_LIMITS.cacheMs,
      releases,
    };
  } catch {
    state.failures = Math.min(state.failures + 1, 5);
    state.row = {
      ...base,
      status: "unavailable",
      detail:
        "Official feed unavailable or failed metadata safety checks. Prior releases withheld; retry is on demand after backoff.",
      fetchedAt: null,
      nextReadAt:
        Date.now() +
        Math.min(
          MACRO_LIMITS.maxBackoffMs,
          MACRO_LIMITS.backoffMs * 2 ** (state.failures - 1)
        ),
      releases: [],
    };
  } finally {
    clearTimeout(timeout);
  }
  return state.row!;
}
async function readProvider(provider: Provider): Promise<MacroProviderRow> {
  let state = states.get(provider.id);
  if (!state) {
    state = { failures: 0, seen: new Map(), revisions: new Map() };
    states.set(provider.id, state);
  }
  if (state.flight) return state.flight;
  if (state.row && Date.now() < state.row.nextReadAt) return state.row;
  state.flight = refresh(provider, state);
  try {
    return await state.flight;
  } finally {
    state.flight = undefined;
  }
}
/** Call only from an owner-authorized server procedure. No input or scheduled work. */
export async function getMacroContext(): Promise<MacroContext> {
  const providers = await Promise.all(PROVIDERS.map(readProvider));
  return structuredClone({
    serverAt: Date.now(),
    kind: "official-release-headlines" as const,
    providers,
  });
}
