import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MacroContext, MacroRelease } from "./macro";
const { macro } = vi.hoisted(() => ({ macro: vi.fn() }));
vi.mock("./macro", () => ({ getMacroContext: macro }));
vi.mock("../_core/env", () => ({
  ENV: {
    forgeApiUrl: "https://platform.example.test",
    forgeApiKey: "test-only-placeholder",
  },
}));
const START = Date.parse("2026-12-01T12:00:00Z");
const release: MacroRelease = {
  id: "b".repeat(64),
  revisionId: "a".repeat(64),
  title: "Reserve Bank announces monetary policy statement",
  link: "https://rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=fixture",
  publisherDateRaw: "Tue, 01 Dec 2026 12:30:00",
  publisherDateAt: null,
  fetchedAt: START,
  firstSeenAt: START - 100,
  revisionFirstSeenAt: START,
  firstSeenBasis: "in-memory observation only; not publication or newness",
};
const input = {
  provider: "rbi" as const,
  revisionId: release.revisionId,
  consent: true as const,
};
function snapshot(source = release): MacroContext {
  return {
    serverAt: START,
    kind: "official-release-headlines",
    providers: [
      {
        provider: "rbi",
        label: "Reserve Bank of India",
        endpoint: "https://rbi.org.in/pressreleases_rss.xml",
        status: "available",
        detail: "official headline set",
        attemptedAt: START,
        fetchedAt: START,
        nextReadAt: START + 300_000,
        releases: [source],
      },
    ],
  };
}
function completion(value: unknown, extra: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: typeof value === "string" ? value : JSON.stringify(value),
            ...extra,
          },
        },
      ],
    })
  );
}
let network: ReturnType<typeof vi.fn>;
async function service() {
  return import("./eventAnalyst");
}
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(START);
  macro.mockReset();
  macro.mockResolvedValue(snapshot());
  network = vi.fn().mockResolvedValue(
    completion({
      eventType: "monetary-policy",
      quote: "monetary policy statement",
    })
  );
  vi.stubGlobal("fetch", network);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("owner-requested public RBI headline analyst", () => {
  it("has a strict allowlisted input schema with no caller text, uploads, dates or URLs", async () => {
    const { eventAnalystInput } = await service();
    expect(eventAnalystInput.parse(input)).toEqual(input);
    for (const invalid of [
      { ...input, provider: "fed" },
      { ...input, consent: false },
      { ...input, revisionId: "old" },
      { ...input, title: "private payload" },
      { ...input, url: "https://evil.test" },
      { ...input, ownerId: 2 },
      { ...input, uploads: [] },
    ])
      expect(eventAnalystInput.safeParse(invalid).success).toBe(false);
    expect(network).not.toHaveBeenCalled();
  });
  it("returns only validated classification, exact quote and server-grounded metadata", async () => {
    const { analyzeOfficialEvent } = await service();
    const result = await analyzeOfficialEvent(input, 7);
    expect(result).toMatchObject({
      ownerId: 7,
      mode: "model-classification",
      eventType: "monetary-policy",
      quote: "monetary policy statement",
      model: "gpt-6-luna",
      abstained: false,
      source: release,
    });
    expect(result.source.publisherDateAt).toBeNull();
    expect(result.source).not.toBe(release);
    const [url, options] = network.mock.calls[0];
    expect(url).toBe("https://platform.example.test/v1/chat/completions");
    const body = JSON.parse(options.body);
    expect(body.model).toBe("gpt-6-luna");
    expect(body.max_completion_tokens).toBe(400);
    expect(body.reasoning).toEqual({ effort: "none" });
    expect(body.tool_choice).toBe("none");
    expect(body).not.toHaveProperty("tools");
    expect(body).not.toHaveProperty("builtin_tools");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.response_format.json_schema.schema.additionalProperties).toBe(
      false
    );
    expect(JSON.parse(body.messages[1].content)).toEqual({
      publisher: "Reserve Bank of India",
      headline: release.title,
    });
    expect(options.body).not.toContain(release.link);
    expect(options.body).not.toContain(release.revisionId);
    expect(options.body).not.toContain(release.publisherDateRaw);
    expect(options.redirect).toBe("error");
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });
  it("does not invoke the model for a missing or replaced revision", async () => {
    const { analyzeOfficialEvent } = await service();
    await expect(
      analyzeOfficialEvent({ ...input, revisionId: "c".repeat(64) }, 7)
    ).rejects.toThrow("Official event request unavailable");
    expect(network).not.toHaveBeenCalled();
  });
  it("does not use the Fed lane as fallback", async () => {
    const data = snapshot();
    data.providers[0].provider = "fed";
    macro.mockResolvedValue(data);
    await expect(
      (await service()).analyzeOfficialEvent(input, 7)
    ).rejects.toThrow("Official event request unavailable");
    expect(network).not.toHaveBeenCalled();
  });
  it("withholds unavailable source snapshots", async () => {
    const data = snapshot();
    data.providers[0].status = "unavailable";
    macro.mockResolvedValue(data);
    await expect(
      (await service()).analyzeOfficialEvent(input, 7)
    ).rejects.toThrow("Official event request unavailable");
    expect(network).not.toHaveBeenCalled();
  });
  it.each([
    {
      eventType: "monetary-policy",
      quote: "RBI raised rates by 100 basis points",
    },
    { eventType: "buy", quote: "monetary policy statement" },
    {
      eventType: "monetary-policy",
      quote: "monetary policy statement",
      url: "https://fake.test",
    },
    { eventType: "monetary-policy", quote: " " },
    "not JSON",
  ])(
    "rejects fabricated, unallowlisted or extended model output %#",
    async value => {
      network.mockResolvedValue(completion(value));
      const result = await (await service()).analyzeOfficialEvent(input, 7);
      expect(result).toMatchObject({
        mode: "source-only",
        eventType: "unknown",
        quote: release.title,
        model: null,
        abstained: true,
      });
      expect(result.detail).toContain("Source-only");
      expect(network).toHaveBeenCalledTimes(1);
    }
  );
  it("labels a valid model abstention separately from failure", async () => {
    network.mockResolvedValue(
      completion({ eventType: "unknown", quote: "monetary policy statement" })
    );
    const result = await (await service()).analyzeOfficialEvent(input, 7);
    expect(result.mode).toBe("model-classification");
    expect(result.abstained).toBe(true);
    expect(result.detail).toContain("Model abstained");
  });
  it("rejects tool-bearing model responses without executing anything", async () => {
    network.mockResolvedValue(
      completion(
        { eventType: "liquidity", quote: "Reserve Bank" },
        { tool_calls: [{ id: "no-execution" }] }
      )
    );
    expect((await (await service()).analyzeOfficialEvent(input, 7)).mode).toBe(
      "source-only"
    );
    expect(network).toHaveBeenCalledTimes(1);
  });
  it("catches HTTP, proxy and transport failures with generic source-only output", async () => {
    const { analyzeOfficialEvent, EVENT_ANALYST_LIMITS } = await service();
    for (const response of [
      new Response("sensitive provider payload", { status: 503 }),
      new Response(JSON.stringify({ error: { message: "sensitive" } })),
    ]) {
      network.mockResolvedValueOnce(response);
      const result = await analyzeOfficialEvent(input, 7);
      expect(result.mode).toBe("source-only");
      expect(JSON.stringify(result)).not.toContain("sensitive");
      vi.advanceTimersByTime(EVENT_ANALYST_LIMITS.cooldownMs);
    }
    network.mockRejectedValueOnce(new Error("credential-like sensitive data"));
    const result = await analyzeOfficialEvent(input, 7);
    expect(result.mode).toBe("source-only");
    expect(JSON.stringify(result)).not.toContain("sensitive");
    expect(network).toHaveBeenCalledTimes(3);
  });
  it("caps response bytes", async () => {
    network.mockResolvedValue(new Response("x".repeat(40_000)));
    expect((await (await service()).analyzeOfficialEvent(input, 7)).mode).toBe(
      "source-only"
    );
  });
  it("aborts one timed-out request with no retry", async () => {
    network.mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener(
            "abort",
            () => reject(new Error("aborted")),
            { once: true }
          );
        })
    );
    const { analyzeOfficialEvent, EVENT_ANALYST_LIMITS } = await service();
    const pending = analyzeOfficialEvent(input, 7);
    await vi.advanceTimersByTimeAsync(EVENT_ANALYST_LIMITS.timeoutMs);
    expect((await pending).mode).toBe("source-only");
    expect(network).toHaveBeenCalledTimes(1);
  });
  it("permits only one in-flight request and rate-bounds explicit refresh", async () => {
    let resolve!: (value: Response) => void;
    network.mockImplementation(
      () =>
        new Promise<Response>(r => {
          resolve = r;
        })
    );
    const { analyzeOfficialEvent, EVENT_ANALYST_LIMITS } = await service();
    const first = analyzeOfficialEvent(input, 7);
    await Promise.resolve();
    await Promise.resolve();
    await expect(analyzeOfficialEvent(input, 7)).rejects.toThrow(
      "Official event request unavailable"
    );
    resolve(completion({ eventType: "unknown", quote: release.title }));
    await first;
    await expect(analyzeOfficialEvent(input, 7)).rejects.toThrow(
      "Official event request unavailable"
    );
    vi.advanceTimersByTime(EVENT_ANALYST_LIMITS.cooldownMs);
    network.mockResolvedValue(
      completion({ eventType: "unknown", quote: release.title })
    );
    expect((await analyzeOfficialEvent(input, 7)).ownerId).toBe(7);
    expect(network).toHaveBeenCalledTimes(2);
  });
  it("rejects invalid identity/input and source errors without leaking payloads", async () => {
    const { analyzeOfficialEvent } = await service();
    await expect(analyzeOfficialEvent(input, 0)).rejects.toThrow(
      "Official event request unavailable"
    );
    expect(macro).not.toHaveBeenCalled();
    macro.mockRejectedValue(new Error("private internal failure"));
    await expect(analyzeOfficialEvent(input, 7)).rejects.toThrow(
      "Official event request unavailable"
    );
    expect(network).not.toHaveBeenCalled();
  });
  it("rejects a non-RBI source link even in an otherwise selected snapshot", async () => {
    macro.mockResolvedValue(
      snapshot({ ...release, link: "https://evil.test/release" })
    );
    await expect(
      (await service()).analyzeOfficialEvent(input, 7)
    ).rejects.toThrow("Official event request unavailable");
    expect(network).not.toHaveBeenCalled();
  });
});
