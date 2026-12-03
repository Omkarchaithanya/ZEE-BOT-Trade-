import { afterEach, describe, expect, it, vi } from "vitest";
import { ENV } from "./env";
import { invokeLLM } from "./llm";

// Read-only getter mocks: no environment mutation, credentials or real HTTP.
function fixtureConfig() {
  vi.spyOn(ENV, "forgeApiUrl", "get").mockReturnValue(
    "https://fixture.invalid"
  );
  vi.spyOn(ENV, "forgeApiKey", "get").mockReturnValue("fixture-only");
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("restricted propose-only LLM transport", () => {
  it("sends one fetch with the actual signal, no redirects/tools, temperature and completion cap", async () => {
    fixtureConfig();
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ choices: [] }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);
    const control = new AbortController();
    await invokeLLM(
      {
        model: "gpt-6-luna",
        messages: [{ role: "user", content: "synthetic protocol only" }],
        temperature: 0,
        reasoning: { effort: "none" },
        max_completion_tokens: 320,
      },
      {
        signal: control.signal,
        retry: false,
        redirect: "error",
        publicSafeErrors: true,
      }
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://fixture.invalid/v1/chat/completions");
    expect(init.signal).toBe(control.signal);
    expect(init.redirect).toBe("error");
    const payload = JSON.parse(init.body as string);
    expect(payload).toMatchObject({
      model: "gpt-6-luna",
      temperature: 0,
      reasoning: { effort: "none" },
      max_completion_tokens: 320,
    });
    for (const key of ["tools", "functions", "tool_choice", "max_tokens"])
      expect(payload).not.toHaveProperty(key);
  });
  it.each(["http", "network", "json"])(
    "never retries %s failures or echoes upstream details",
    async kind => {
      fixtureConfig();
      const fetchMock = vi.fn(async () => {
        if (kind === "network") throw new Error("SECRET provider address");
        return new Response("SECRET upstream content", {
          status: kind === "http" ? 503 : 200,
        });
      });
      vi.stubGlobal("fetch", fetchMock);
      await expect(
        invokeLLM(
          { messages: [{ role: "user", content: "synthetic" }] },
          { retry: false, publicSafeErrors: true }
        )
      ).rejects.toThrow(/^Analyst service unavailable\.$/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );
  it("retains legacy payload and default redirect behavior for other callers", async () => {
    fixtureConfig();
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await invokeLLM({
      messages: [{ role: "user", content: "synthetic" }],
      maxTokens: 100,
    });
    const init = (
      fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    )[1];
    expect(init).not.toHaveProperty("redirect");
    expect(JSON.parse(init.body as string)).toEqual({
      messages: [{ role: "user", content: "synthetic" }],
      max_tokens: 100,
    });
  });
});
