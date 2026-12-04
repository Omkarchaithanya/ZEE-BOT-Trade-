import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPaperAnalyst,
  makePaperAnalystCandidate,
  buildPaperAnalystRequest,
  withPaperAnalystBook,
  type PaperAnalystCandidate,
} from "./aiAnalyst";
import type { PaperScanRow } from "./paperScanner";
import type { InvokeOptions, InvokeParams, InvokeResult } from "../_core/llm";
import {
  PAPER_ANALYST_NOTE_VERSION,
  paperAnalystNote,
} from "../../shared/lensAnalyst";
import {
  TRADER_BOOK_STEPS,
  type TraderChecks,
  type TraderStep,
} from "../../shared/traderPlaybook";

const closeAt = Date.parse("2026-12-03T11:05:00+05:30");
const now = closeAt + 5000;
function row(status: "enter" | "wait" | "exit" = "enter"): PaperScanRow {
  const signal = (strategy: "trend" | "breakout" | "reversion") => ({
    strategy,
    status,
    asOf: closeAt,
    rule: "PRIVATE RAW RULE",
    reason: "PRIVATE USER TEXT",
  });
  const spreadBps = ((104.01 - 103.99) / 104) * 10_000;
  const checks = {
    niftyRegime: "pass",
    indiaVix: "pass",
    ruleStates: status === "enter" ? "pass" : "block",
    relativeVolume: "pass",
    displayedBook: "pass",
    fiveMinute: "pass",
  } as const;
  const traderEvidence = {
    checks,
    firstBlocker: null,
    vix: 15,
    relativeVolume: 2,
    spreadBps,
    validUntil: now + 14_000,
  };
  return {
    marketCurrent: true,
    epochQualified: true,
    expectedCloseAt: closeAt,
    streamEpoch: "PRIVATE STREAM EPOCH",
    confirmedAt: closeAt + 500,
    completedBar: {
      startAt: closeAt - 60_000,
      availableAt: closeAt + 4800,
      open: 104,
      high: 104,
      low: 104,
      close: 104,
      volume: 200,
    },
    quote: {
      symbol: "RELIANCE",
      state: "live",
      price: 104,
      previousClose: null,
      exchangeAt: closeAt + 4000,
      providerAt: closeAt + 4500,
      receivedAt: closeAt + 4900,
      volume: 10000,
      depth: [{ bid: 103.99, ask: 104.01, bidQty: 100, askQty: 100 }],
      spreadBps: 2,
    },
    signals: {
      trend: signal("trend"),
      breakout: signal("breakout"),
      reversion: signal("reversion"),
    },
    ruleStates: {
      trend: status === "exit" ? "wait" : status,
      breakout: status === "exit" ? "wait" : status,
      reversion: status === "exit" ? "wait" : status,
    },
    traderEvidence: {
      trend: traderEvidence,
      breakout: traderEvidence,
      reversion: traderEvidence,
    },
    features: {
      sampleBars: 110,
      closeAt,
      confirmedAt: closeAt + 500,
      close: 104,
      ema9: 101,
      ema21: 100,
      atr14: 1,
      atrBps: 100,
      rsi14: 60,
      latestVolume: 200,
      relativeVolume20: 2,
      meanRangeBps10: 1,
    },
    regime: {
      state: "trend",
      niftyCloseAt: closeAt,
      niftyConfirmedAt: closeAt + 500,
      niftyEma9: 20010,
      niftyEma21: 20000,
      separationBps: 5,
      vix: 15,
      vixTradeAt: closeAt + 4000,
      reason: "PRIVATE INDEX REASON",
    },
    fiveMinuteContext: {
      state: "bullish",
      sampleBars: 22,
      closeAt,
      expectedCloseAt: closeAt,
      ema9: 101,
      ema21: 100,
    },
    book: {
      levels: [{ bid: 103.99, ask: 104.01, bidQty: 100, askQty: 100 }],
      midpoint: 104,
      spreadBps,
      imbalancePct: 0,
      bidShares: 100,
      askShares: 100,
    },
  };
}
const candidate = (status: "enter" | "wait" | "exit" = "enter") =>
  makePaperAnalystCandidate("RELIANCE", "breakout", row(status), now)!;
function response(
  overrides: Record<string, unknown> = {},
  status: "enter" | "wait" | "exit" = "enter"
): InvokeResult {
  return {
    id: "mock",
    created: 1,
    model: "gpt-6-luna",
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: {
          role: "assistant",
          content: JSON.stringify({
            stance: "long",
            preferredRule: "breakout",
            abstain: false,
            reason: `Selected status is ${status}.`,
            citations: ["selectedStatus"],
            ...overrides,
          }),
        },
      },
    ],
  };
}
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("propose-only paper analyst", () => {
  it("freshly projects only allowlisted facts; no text, raw quote, identity or stream data reaches the model", () => {
    const c = candidate();
    expect(c).not.toBeNull();
    const request = buildPaperAnalystRequest(c.facts);
    const text = JSON.stringify(request);
    expect(text).not.toContain("PRIVATE");
    expect(text).not.toContain("previousClose");
    expect(text).not.toContain("depth");
    expect(Object.isFrozen(c.facts)).toBe(true);
    expect(request).toMatchObject({
      model: "gpt-6-luna",
      temperature: 0,
      reasoning: { effort: "none" },
      max_completion_tokens: 320,
    });
    expect(request).not.toHaveProperty("tools");
    expect(request).not.toHaveProperty("functions");
    expect(request.response_format).toMatchObject({
      type: "json_schema",
      json_schema: {
        strict: true,
        schema: {
          additionalProperties: false,
          required: [
            "stance",
            "preferredRule",
            "abstain",
            "reason",
            "citations",
          ],
          properties: { reason: { type: "string", maxLength: 400 } },
        },
      },
    });
    const envelope = JSON.parse(request.messages[1].content as string);
    expect(Object.keys(envelope).sort()).toEqual(["facts", "noteClauses"]);
    expect(envelope.noteClauses).toMatchObject({
      selectedStatus: "Selected status is enter",
      rsi14: "RSI is 60",
    });
  });
  it("projects only own pass/block checks, omits unknown/absent checks and preserves base facts", () => {
    const base = candidate();
    const checks = {
      sessionWindow: "pass",
      niftyRegime: "unknown",
      indiaVix: "block",
      relativeVolume: 2,
      displayedBook: { status: "pass", reason: "PRIVATE BOOK TEXT" },
      fiveMinute: "bullish",
      filingGuard: "block",
      action: "buy",
      quantity: 900,
      reason: "PRIVATE USER TEXT",
      sessionId: "PRIVATE SESSION",
      rules: "pass",
    } as unknown as TraderChecks;
    const enriched = withPaperAnalystBook(base, checks);
    expect(enriched.facts).toEqual({
      ...base.facts,
      sessionWindow: "pass",
      indiaVix: "block",
      filingGuard: "block",
    });
    expect(base.facts).not.toHaveProperty("sessionWindow");
    expect(Object.isFrozen(enriched)).toBe(true);
    expect(Object.isFrozen(enriched.facts)).toBe(true);
    const request = buildPaperAnalystRequest(enriched.facts);
    const packet = JSON.parse(request.messages[1].content as string);
    expect(packet.noteClauses).toMatchObject({
      sessionWindow: "Session window check is pass",
      indiaVix: "India VIX check is block",
      filingGuard: "Filing guard check is block",
      relativeVolume20: "Relative volume is 2x",
      fiveMinuteState: "Five-minute state is bullish",
    });
    for (const key of [
      "niftyRegime",
      "ruleStates",
      "relativeVolume",
      "displayedBook",
      "fiveMinute",
    ])
      expect(packet.noteClauses).not.toHaveProperty(key);
    const citations = (request.response_format as any).json_schema.schema
      .properties.citations.items.enum;
    expect(citations).toContain("filingGuard");
    expect(citations).not.toContain("niftyRegime");
    expect(JSON.stringify(request)).not.toMatch(/PRIVATE|quantity|sessionId/);
    expect(packet.facts).not.toHaveProperty("action");
    expect(withPaperAnalystBook(enriched).facts).toEqual(base.facts);
    const inherited = Object.create({ sessionWindow: "pass" }) as TraderChecks;
    expect(withPaperAnalystBook(base, inherited).facts).toEqual(base.facts);
  });
  it.each(
    (Object.keys(TRADER_BOOK_STEPS) as TraderStep[]).flatMap(key =>
      (["pass", "block"] as const).map(status => ({ key, status }))
    )
  )(
    "binds exact $key $status clauses to distinct fact citations",
    async ({ key, status }) => {
      const base = candidate();
      const c = withPaperAnalystBook(base, { [key]: status } as TraderChecks);
      const clause = `${TRADER_BOOK_STEPS[key]} check is ${status}`;
      const request = buildPaperAnalystRequest(c.facts);
      const packet = JSON.parse(request.messages[1].content as string);
      expect(packet.noteClauses[key]).toBe(clause);
      const reason = `Selected status is enter. ${clause}.`;
      const citations = ["selectedStatus", key];
      const a = createPaperAnalyst({
        configured: () => true,
        invoke: async () => response({ reason, citations }),
      });
      a.request("r", c, new AbortController().signal);
      await flush();
      expect(a.peek("r", base)).toMatchObject({
        status: "agrees",
        proposal: { reason, citations },
      });
    }
  );
  it("rejects wrong or absent book outcomes, wrong citation keys, duplicate citations and action metadata", async () => {
    const c = withPaperAnalystBook(candidate(), {
      sessionWindow: "pass",
      filingGuard: "block",
      niftyRegime: "unknown",
    } as TraderChecks);
    for (const overrides of [
      {
        reason: "Selected status is enter; session window check is block.",
        citations: ["selectedStatus", "sessionWindow"],
      },
      {
        reason: "Selected status is enter; filing guard check is pass.",
        citations: ["selectedStatus", "filingGuard"],
      },
      {
        reason: "Selected status is enter; filing guard check is unknown.",
        citations: ["selectedStatus", "filingGuard"],
      },
      {
        reason: "Selected status is enter; nifty regime check is pass.",
        citations: ["selectedStatus", "niftyRegime"],
      },
      {
        reason: "Selected status is enter; filing guard check is block.",
        citations: ["selectedStatus", "sessionWindow"],
      },
      {
        reason: "Selected status is enter; filing guard check is block.",
        citations: ["selectedStatus", "filing_guard"],
      },
      {
        reason: "Selected status is enter; filing guard check is block.",
        citations: ["selectedStatus", "filingGuard", "filingGuard"],
      },
      { reason: "Filing guard check is block.", citations: ["filingGuard"] },
      { action: "buy" },
      { quantity: 100 },
      {
        reason:
          "Selected status is enter; filing guard check is block; buy now.",
        citations: ["selectedStatus", "filingGuard"],
      },
    ]) {
      const a = createPaperAnalyst({
        configured: () => true,
        invoke: async () => response(overrides),
      });
      a.request("r", c, new AbortController().signal);
      await flush();
      expect(a.peek("r", c)).toMatchObject({
        status: "invalid",
        proposal: null,
      });
    }
  });
  it("rejects malformed flat packet fields and never invokes a transport for them", async () => {
    for (const extra of [
      { sessionWindow: "unknown" },
      { indiaVix: true },
      { filingGuard: null },
      { displayedBook: { status: "pass" } },
      { relativeVolume: 2 },
      { fiveMinute: "bullish" },
      { session_window: "pass" },
      { action: "buy" },
      { checks: { filingGuard: "block" } },
      { selectedStatus: undefined },
    ]) {
      const base = candidate();
      const c = {
        ...base,
        facts: { ...base.facts, ...extra },
      } as PaperAnalystCandidate;
      expect(() => buildPaperAnalystRequest(c.facts)).toThrow();
      expect(() => withPaperAnalystBook(c)).toThrow();
      const invoke = vi.fn();
      const a = createPaperAnalyst({ configured: () => true, invoke });
      a.request("r", c, new AbortController().signal);
      await flush();
      expect(invoke).not.toHaveBeenCalled();
      expect(a.peek("r", c).status).toBe("not-reviewed");
    }
  });
  it("enforces the 400-character cap even for entirely exact book and base clauses", async () => {
    const checks = Object.fromEntries(
      Object.keys(TRADER_BOOK_STEPS).map(key => [key, "pass"])
    ) as TraderChecks;
    const c = withPaperAnalystBook(candidate(), checks);
    const request = buildPaperAnalystRequest(c.facts);
    const clauses = JSON.parse(
      request.messages[1].content as string
    ).noteClauses;
    const reason = `${Object.values(clauses).join("; ")}.`;
    expect(reason.length).toBeGreaterThan(400);
    const a = createPaperAnalyst({
      configured: () => true,
      invoke: async () => response({ reason, citations: Object.keys(clauses) }),
    });
    a.request("r", c, new AbortController().signal);
    await flush();
    expect(a.peek("r", c)).toMatchObject({ status: "invalid", proposal: null });
  });
  it("keeps enriched and unenriched cache identity across refreshes without another request", async () => {
    const base = candidate();
    const c = withPaperAnalystBook(base, {
      filingGuard: "block",
    } as TraderChecks);
    const invoke = vi.fn(async () =>
      response({
        reason: "Selected status is enter; filing guard check is block.",
        citations: ["selectedStatus", "filingGuard"],
      })
    );
    const a = createPaperAnalyst({ configured: () => true, invoke });
    const signal = new AbortController().signal;
    a.request("r", c, signal);
    expect(a.peek("r", base).status).toBe("pending");
    await flush();
    expect(a.peek("r", base)).toEqual(a.peek("r", c));
    const refreshed = withPaperAnalystBook(base, {
      filingGuard: "pass",
    } as TraderChecks);
    expect(a.peek("r", refreshed).status).toBe("agrees");
    a.request("r", base, signal);
    a.request("r", refreshed, signal);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(a.peek("r", candidate("wait")).status).toBe("not-reviewed");
  });
  it("rejects stale, missing, unknown, wrong epoch-qualified and non-equity evidence", () => {
    for (const mutate of [
      (r: PaperScanRow) => {
        r.marketCurrent = false;
      },
      (r: PaperScanRow) => {
        r.epochQualified = false;
      },
      (r: PaperScanRow) => {
        r.streamEpoch = null;
      },
      (r: PaperScanRow) => {
        r.book = null;
      },
      (r: PaperScanRow) => {
        r.quote!.depth = [];
      },
      (r: PaperScanRow) => {
        r.quote!.exchangeAt = now - 15000;
      },
      (r: PaperScanRow) => {
        r.regime.state = "unknown";
      },
      (r: PaperScanRow) => {
        r.regime.niftyCloseAt = closeAt - 60000;
      },
      (r: PaperScanRow) => {
        r.regime.vixTradeAt = now - 15_000;
      },
      (r: PaperScanRow) => {
        r.signals.breakout.status = "warming";
      },
      (r: PaperScanRow) => {
        r.completedBar!.availableAt = now + 1;
      },
    ]) {
      const r = row();
      mutate(r);
      expect(
        makePaperAnalystCandidate("RELIANCE", "breakout", r, now)
      ).toBeNull();
    }
    expect(
      makePaperAnalystCandidate("NIFTY", "breakout", row(), now)
    ).toBeNull();
    expect(
      makePaperAnalystCandidate("RELIANCE", "breakout", row(), now + 60000)
    ).toBeNull();
  });
  it("can project a still-fresh India VIX tick observed just before the minute closed", () => {
    const r = row();
    r.regime.vixTradeAt = closeAt - 1;
    expect(
      makePaperAnalystCandidate("RELIANCE", "breakout", r, now)?.facts
        .vixTradeAt
    ).toBe(closeAt - 1);
  });
  it("is unavailable with zero calls when not configured, including viable default opt-in", async () => {
    const invoke = vi.fn();
    const a = createPaperAnalyst({ invoke, configured: () => false });
    expect(a.available()).toBe(false);
    expect(a.peek("r", candidate()).status).toBe("unavailable");
    a.request("r", candidate(), new AbortController().signal);
    await flush();
    expect(invoke).not.toHaveBeenCalled();
    const defaultAnalyst = createPaperAnalyst({ invoke });
    if (process.env.LENS_PAPER_ANALYST_ALLOWED !== "true")
      expect(defaultAnalyst.available()).toBe(false);
  });
  it("uses a single abortable restricted transport and caches each close across refreshes", async () => {
    const invoke = vi.fn(
      async (_params: InvokeParams, _options?: InvokeOptions) => response()
    );
    const a = createPaperAnalyst({ invoke, configured: () => true });
    const c = candidate(),
      signal = new AbortController().signal;
    expect(a.peek("r", c)).toEqual({
      status: "pending",
      completedAt: c.completedAt,
      proposal: null,
    });
    a.request("r", c, signal);
    a.request("r", c, signal);
    await flush();
    expect(a.peek("r", c).status).toBe("agrees");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0]?.[1]).toMatchObject({
      retry: false,
      redirect: "error",
      publicSafeErrors: true,
      signal: expect.any(AbortSignal),
    });
    const copy = a.peek("r", c);
    copy.proposal!.reason = "mutated";
    expect(a.peek("r", c).proposal!.reason).not.toBe("mutated");
    for (const [runId, changed] of [
      ["other", c],
      ["r", { ...c, streamEpoch: "other" }],
      [
        "r",
        {
          ...c,
          strategy: "trend",
          facts: { ...c.facts, selectedRule: "trend" },
        },
      ],
      ["r", candidate("wait")],
    ] as [string, PaperAnalystCandidate][]) {
      expect(a.peek(runId, changed).status).toBe("not-reviewed");
      a.request(runId, changed, signal);
    }
    a.request("r", { ...c, completedAt: c.completedAt - 60000 }, signal);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it.each(["wait", "exit"] as const)(
    "records long as disagreement on %s; flat/none agrees without authority",
    async status => {
      const c = candidate(status);
      for (const [proposal, expected] of [
        [response({}, status), "disagrees"],
        [response({ stance: "flat", preferredRule: "none" }, status), "agrees"],
      ] as const) {
        const a = createPaperAnalyst({
          configured: () => true,
          invoke: async () => proposal,
        });
        a.request("r", c, new AbortController().signal);
        await flush();
        expect(a.peek("r", c).status).toBe(expected);
      }
    }
  );
  it("records nonmatching selected rule as disagreement and explicit abstention separately", async () => {
    for (const [p, expected] of [
      [response({ preferredRule: "trend" }), "disagrees"],
      [
        response({
          abstain: true,
          stance: "flat",
          preferredRule: "none",
          reason: "Selected status is enter; regime is trend.",
          citations: ["selectedStatus", "regime"],
        }),
        "abstained",
      ],
    ] as const) {
      const a = createPaperAnalyst({
        configured: () => true,
        invoke: async () => p,
      });
      a.request("r", candidate(), new AbortController().signal);
      await flush();
      expect(a.peek("r", candidate()).status).toBe(expected);
    }
  });
  it("rejects malformed JSON, extra keys, tool/function calls, bad citations and invented reasons", async () => {
    const malformed = response();
    malformed.choices[0].message.content = "not JSON SECRET";
    const tool = response();
    tool.choices[0].message.tool_calls = [
      { id: "x", type: "function", function: { name: "buy", arguments: "{}" } },
    ];
    const legacy = response();
    Object.assign(legacy.choices[0].message, {
      function_call: { name: "buy" },
    });
    const truncated = response();
    truncated.choices[0].finish_reason = "length";
    for (const p of [
      malformed,
      tool,
      legacy,
      truncated,
      response({ extra: "secret" }),
      response({ citations: ["account"] }),
      response({ citations: [] }),
      response({ citations: ["selectedStatus", "selectedStatus"] }),
      response({ reason: "Price will rise" }),
      response({ reason: "Buy at 105" }),
      response({ reason: "https://evil.invalid" }),
      response({ reason: "Selected status is wait." }),
    ]) {
      const a = createPaperAnalyst({
        configured: () => true,
        invoke: async () => p,
      });
      a.request("r", candidate(), new AbortController().signal);
      await flush();
      expect(a.peek("r", candidate())).toMatchObject({
        status: "invalid",
        proposal: null,
      });
    }
  });
  it.each([
    [
      "Regime is trend; selected rule is breakout; selected status is enter.",
      ["regime", "selectedRule", "selectedStatus"],
    ],
    [
      "Selected status is enter; RSI is 60.625. ATR is 100 bps; relative volume is 2x; spread is 2 bps; five-minute state is bullish.",
      [
        "selectedStatus",
        "rsi14",
        "atrBps",
        "relativeVolume20",
        "spreadBps",
        "fiveMinuteState",
      ],
    ],
  ] as const)(
    "accepts a one- or two-sentence composition without changing numeric precision: %s",
    async (reason, citations) => {
      const c = candidate();
      const changed = { ...c, facts: { ...c.facts, rsi14: 60.625 } };
      const a = createPaperAnalyst({
        configured: () => true,
        invoke: async () => response({ reason, citations }),
      });
      a.request("r", changed, new AbortController().signal);
      await flush();
      const review = a.peek("r", changed);
      expect(review).toMatchObject({
        status: "agrees",
        noteVersion: PAPER_ANALYST_NOTE_VERSION,
        proposal: { reason, citations },
      });
      expect(paperAnalystNote(review, closeAt)).toBe(reason);
      expect(paperAnalystNote(review, closeAt + 60_000)).toBeNull();
      expect(Object.keys(review.proposal!).sort()).toEqual([
        "abstain",
        "citations",
        "preferredRule",
        "reason",
        "stance",
      ]);
    }
  );
  it.each([
    ["Selected status is enter; close is 104.", ["selectedStatus", "close"]],
    ["Selected status is enter; price is 60.625.", ["selectedStatus", "rsi14"]],
    ["Selected status is enter; RSI is 100.", ["selectedStatus", "rsi14"]],
    ["Selected status is enter; RSI is 60.63.", ["selectedStatus", "rsi14"]],
    ["Selected status is enter; RSI is 6.0625e1.", ["selectedStatus", "rsi14"]],
    [
      "Selected status is enter; spread is 2%.",
      ["selectedStatus", "spreadBps"],
    ],
    [
      "Selected status is enter; relative volume is 2x next minute.",
      ["selectedStatus", "relativeVolume20"],
    ],
    ["Selected status is enter; RSI is 60.625.", ["selectedStatus", "atrBps"]],
    ["Selected status is enter.", ["selectedStatus", "regime"]],
    [
      "Selected status is enter; regime is range.",
      ["selectedStatus", "regime"],
    ],
    [
      "Selected status is enter; five-minute state is neutral.",
      ["selectedStatus", "fiveMinuteState"],
    ],
    ["Regime is trend.", ["regime"]],
    [
      "Selected status is enter. Selected rule is breakout. Regime is trend.",
      ["selectedStatus", "selectedRule", "regime"],
    ],
    ["Selected status is enter; selected status is enter.", ["selectedStatus"]],
    ["Selected status is enter." + " ".repeat(401), ["selectedStatus"]],
  ] as const)(
    "rejects ungrounded or malformed reason: %s",
    async (reason, citations) => {
      const c = candidate();
      const changed = { ...c, facts: { ...c.facts, rsi14: 60.625 } };
      const a = createPaperAnalyst({
        configured: () => true,
        invoke: async () => response({ reason, citations }),
      });
      a.request("r", changed, new AbortController().signal);
      await flush();
      expect(a.peek("r", changed)).toEqual({
        status: "invalid",
        proposal: null,
        completedAt: closeAt,
      });
    }
  );
  it("excludes a null field from the prompt, citation schema and accepted reason", async () => {
    const c = candidate();
    const changed = { ...c, facts: { ...c.facts, rsi14: null } };
    const request = buildPaperAnalystRequest(changed.facts);
    expect(request.messages[1].content).not.toContain("RSI is");
    expect(JSON.stringify(request.response_format)).not.toContain("rsi14");
    const a = createPaperAnalyst({
      configured: () => true,
      invoke: async () =>
        response({
          reason: "Selected status is enter; RSI is null.",
          citations: ["selectedStatus", "rsi14"],
        }),
    });
    a.request("r", changed, new AbortController().signal);
    await flush();
    expect(a.peek("r", changed)).toEqual({
      status: "invalid",
      proposal: null,
      completedAt: closeAt,
    });
  });
  it("settles timeout even if transport ignores abort; no overlap, no retry, no late overwrite", async () => {
    vi.useFakeTimers();
    let resolve!: (r: InvokeResult) => void;
    const invoke = vi.fn(
      (_p, _o) =>
        new Promise<InvokeResult>(r => {
          resolve = r;
        })
    );
    const a = createPaperAnalyst({
      invoke,
      configured: () => true,
      timeoutMs: 10,
    });
    const c = candidate();
    a.request("r", c, new AbortController().signal);
    await flush();
    await vi.advanceTimersByTimeAsync(10);
    expect(invoke.mock.calls[0][1].signal.aborted).toBe(true);
    expect(a.peek("r", c).status).toBe("timeout");
    a.request("r", c, new AbortController().signal);
    const next = { ...c, completedAt: c.completedAt + 60000 };
    expect(a.peek("r", next)).toMatchObject({
      status: "error",
      completedAt: next.completedAt,
    });
    a.request("r", next, new AbortController().signal);
    expect(invoke).toHaveBeenCalledTimes(1);
    resolve(response());
    await flush();
    expect(a.peek("r", c).status).toBe("timeout");
    a.request("r", next, new AbortController().signal);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(2);
    resolve(response());
    await flush();
  });
  it("propagates worker cancellation and catches provider and synchronous failures generically", async () => {
    const control = new AbortController();
    const invoke = vi.fn((_p, _o) => new Promise<InvokeResult>(() => {}));
    const a = createPaperAnalyst({ invoke, configured: () => true });
    a.request("r", candidate(), control.signal);
    await flush();
    control.abort();
    expect(invoke.mock.calls[0][1].signal.aborted).toBe(true);
    expect(a.peek("r", candidate())).toMatchObject({
      status: "error",
      proposal: null,
    });
    for (const invoke of [
      async () => {
        throw new Error("PROVIDER SECRET");
      },
      () => {
        throw new Error("SYNC SECRET");
      },
    ]) {
      const failed = createPaperAnalyst({ invoke, configured: () => true });
      failed.request("r", candidate(), new AbortController().signal);
      await flush();
      expect(failed.peek("r", candidate())).toEqual({
        status: "error",
        completedAt: closeAt,
        proposal: null,
      });
    }
    const already = createPaperAnalyst({ invoke, configured: () => true });
    already.request("r", candidate(), control.signal);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it("caps at the eight equities and never invokes unknown symbols", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async () => new Promise<InvokeResult>(() => {}));
    const a = createPaperAnalyst({
      invoke,
      configured: () => true,
      timeoutMs: 10,
    });
    const c = candidate();
    for (const symbol of [
      "RELIANCE",
      "TCS",
      "INFY",
      "HDFCBANK",
      "ICICIBANK",
      "SBIN",
      "BHARTIARTL",
      "LT",
      "NIFTY",
      "EVIL",
    ])
      a.request("r", { ...c, symbol }, new AbortController().signal);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(8);
    await vi.advanceTimersByTimeAsync(10);
  });
});
