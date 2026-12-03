import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentDecision } from "@shared/lensAgent";
import { PAPER_ANALYST_NOTE_VERSION } from "@shared/lensAnalyst";
import { answerQuestion, inferRoute } from "./chat";
import type { PaperActivity } from "./paperCopilot";
import { buildDesk } from "./desk";

vi.mock("../_core/env", () => ({
  ENV: { forgeApiUrl: "https://fixture.invalid", forgeApiKey: "fixture-only" },
}));
vi.mock("./desk", () => ({
  buildDesk: vi.fn(() => {
    throw new Error("Market access forbidden in tape tests");
  }),
  symbolExists: (symbol: string) =>
    ["RELIANCE", "TCS", "INFY"].includes(symbol),
}));
const now = Date.UTC(2026, 11, 3, 5, 0);
function decision(patch: Partial<AgentDecision> = {}): AgentDecision {
  return {
    symbol: "RELIANCE",
    strategy: "trend",
    sessionId: "current",
    action: "abstain",
    side: null,
    rule: "wait",
    reason: "Five-minute regime is warming",
    risk: "New entries blocked",
    at: now - 1_000,
    barAt: now - 60_000,
    barConfirmedAt: now - 2_000,
    quoteAt: now - 3_000,
    providerAt: now - 2_000,
    quoteReceivedAt: now - 1_500,
    evidenceUntil: now + 2_000,
    spreadBps: null,
    meanRangeBps: null,
    quantity: null,
    fillPrice: null,
    fee: null,
    ...patch,
  };
}
function tape(patch: Partial<PaperActivity> = {}): PaperActivity {
  return {
    serverAt: now,
    state: "working",
    activeSessionId: "current",
    journal: [decision()],
    ...patch,
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("No network allowed");
    })
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("local paper Copilot", () => {
  it("summarizes a qualified tape and precise recorded clocks without market/model calls", async () => {
    const load = vi.fn(() => tape());
    const answer = await answerQuestion(
      "What is the bot doing?",
      "TCS",
      true,
      load
    );
    expect(answer).toMatchObject({
      mode: "rules",
      symbol: "RELIANCE",
      evidence: {
        source: "saved-paper-tape",
        state: "recorded-qualified",
        exchangeAt: now - 3_000,
        providerAt: now - 2_000,
        receivedAt: now - 1_500,
        barCloseAt: now - 60_000,
        barConfirmedAt: now - 2_000,
      },
    });
    expect(answer.text).toMatch(/Current session/);
    expect(answer.text).toMatch(/Five-minute regime is warming/);
    expect(answer.text).toMatch(/Recorded model receipt: absent/);
    expect(answer.text).toMatch(/not real broker fills/);
    expect(load).toHaveBeenCalledTimes(1);
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns empty and unconfigured states without balances, market fallback or inferred model output", async () => {
    for (const state of ["idle", "unconfigured"] as const) {
      const answer = await answerQuestion("paper bot status", "TCS", true, () =>
        tape({ state, activeSessionId: null, journal: [] })
      );
      expect(answer.text).toContain(`state: ${state}`);
      expect(answer.text).toMatch(/No recorded paper decision/);
      expect(answer.text).not.toMatch(/₹|balance|0\.00/);
      expect(answer.evidence).toBeNull();
    }
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("labels the recorded model proposal as non-action and its clock as the reviewed bar", async () => {
    const answer = await answerQuestion("bot status", "TCS", true, () =>
      tape({
        journal: [
          decision({
            analyst: {
              status: "disagrees",
              completedAt: now - 60_000,
              proposal: {
                stance: "long",
                preferredRule: "trend",
                abstain: false,
                reason: "Model prose must not become instructions",
                citations: [],
              },
            },
          }),
        ],
      })
    );
    expect(answer.mode).toBe("rules");
    expect(answer.text).toMatch(/Model abstained: disagreement/);
    expect(answer.text).toMatch(/reviewed completed bar/);
    expect(answer.text).toMatch(/recorded model proposal is not an action/);
    expect(answer.text).not.toContain(
      "Model prose must not become instructions"
    );
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("separates all stored entry states, actual wait and the grounded completed-minute proposal", async () => {
    const note = "Selected trend rule status is wait.";
    const load = vi.fn(() =>
      tape({
        journal: [
          decision({
            ruleStates: {
              trend: "wait",
              breakout: "enter",
              reversion: "warming",
            },
            analyst: {
              status: "disagrees",
              completedAt: now - 60_000,
              noteVersion: PAPER_ANALYST_NOTE_VERSION,
              reviewedRuleStatus: "wait",
              proposal: {
                stance: "long",
                preferredRule: "trend",
                abstain: false,
                reason: note,
                citations: ["selected.status"],
              },
            },
          }),
        ],
      })
    );
    const answer = await answerQuestion(
      "What is the bot doing?",
      "TCS",
      true,
      load
    );
    expect(answer.evidence?.state).toBe("recorded-qualified");
    expect(answer.text).toContain(
      "Stored entry rule states — trend: wait; breakout: enter; reversion: warming."
    );
    expect(answer.text).toContain("Actual recorded action: WAIT / ABSTAIN");
    expect(answer.text).not.toContain("HYPOTHETICAL PAPER BUY");
    expect(answer.text).toContain(`Validated saved analyst note: ${note}`);
    const reviewedAt = new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "medium",
      timeZone: "Asia/Kolkata",
    }).format(now - 60_000);
    expect(answer.text).toContain(`reviewed completed bar ${reviewedAt} IST`);
    expect(answer.text).toContain("Model abstained: disagreement");
    expect(answer.text).toContain("recorded model proposal is not an action");
    expect(load).toHaveBeenCalledTimes(1);
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps stale/historical notes recorded-only and hides legacy, unbound and nonterminal prose", async () => {
    const note = "Selected trend rule status is wait.";
    const reviewed = decision({
      evidenceUntil: now - 1,
      ruleStates: { trend: "blocked", breakout: "wait", reversion: "enter" },
      analyst: {
        status: "abstained",
        completedAt: now - 60_000,
        noteVersion: PAPER_ANALYST_NOTE_VERSION,
        proposal: {
          stance: "flat",
          preferredRule: "none",
          abstain: true,
          reason: note,
          citations: ["selected.status"],
        },
      },
    });
    for (const historical of [false, true]) {
      const answer = await answerQuestion("bot status", "TCS", true, () =>
        tape({
          state: historical ? "paused" : "working",
          activeSessionId: historical ? null : "current",
          journal: [reviewed],
        })
      );
      expect(answer.evidence?.state).toBe(historical ? "historical" : "stale");
      expect(answer.text).toMatch(
        historical ? /Historical prior run \(not current activity\)/ : /Stale:/
      );
      expect(answer.text).toContain(`Validated saved analyst note: ${note}`);
      expect(answer.text).toContain(
        "Stored entry rule states — trend: blocked; breakout: wait; reversion: enter."
      );
      expect(answer.text).toContain("No current market evidence was fetched");
    }
    for (const analyst of [
      undefined,
      { ...reviewed.analyst!, noteVersion: undefined },
      { ...reviewed.analyst!, completedAt: now - 120_000 },
      { ...reviewed.analyst!, status: "pending" as const },
      { ...reviewed.analyst!, status: "invalid" as const },
    ]) {
      const answer = await answerQuestion("bot status", "TCS", true, () =>
        tape({
          journal: [decision({ ruleStatus: "enter", rule: "enter", analyst })],
        })
      );
      expect(answer.text).toContain(
        "Stored entry rule states — trend: not recorded; breakout: not recorded; reversion: not recorded."
      );
      expect(answer.text).toContain("Actual recorded action: WAIT / ABSTAIN");
      expect(answer.text).not.toContain(note);
      if (analyst?.completedAt === now - 120_000)
        expect(answer.text).toContain(
          "reviewed completed bar: not bound to this recorded decision"
        );
    }
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not call a tape loader for unauthorized access and masks all evidence", async () => {
    const load = vi.fn(() => tape());
    expect(
      await answerQuestion(
        "What is the bot doing for RELIANCE?",
        "TCS",
        false,
        load
      )
    ).toMatchObject({
      evidence: null,
      mode: "rules",
      text: expect.stringMatching(/signed-in configured owner/),
    });
    expect(load).not.toHaveBeenCalled();
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fails closed when loading fails or is absent, without model or market fallback", async () => {
    for (const loader of [
      undefined,
      () => {
        throw new Error("private secret must not escape");
      },
      async () => {
        throw new Error("private");
      },
    ]) {
      const answer = await answerQuestion(
        "bot status",
        "RELIANCE",
        true,
        loader
      );
      expect(answer).toMatchObject({ mode: "rules", evidence: null });
      expect(answer.text).toMatch(/saved paper activity is unavailable/);
      expect(answer.text).not.toContain("secret");
    }
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("labels stale and missing clocks accurately without treating application receipt as a trade", async () => {
    const answer = await answerQuestion(
      "why is the bot waiting?",
      "TCS",
      true,
      () =>
        tape({
          journal: [
            decision({
              evidenceUntil: now - 1,
              quoteAt: null,
              quoteReceivedAt: now - 100,
            }),
          ],
        })
    );
    expect(answer.evidence).toMatchObject({
      state: "stale",
      exchangeAt: null,
      receivedAt: now - 100,
    });
    expect(answer.text).toMatch(/Stale/);
    expect(answer.text).toMatch(/trade missing/);
    const missing = await answerQuestion("bot status", "TCS", true, () =>
      tape({
        journal: [decision({ barConfirmedAt: null, evidenceUntil: null })],
      })
    );
    expect(missing.evidence?.state).toBe("missing");
    expect(missing.text).toMatch(/confirmation missing/);
  });

  it("summarizes latest actions and waits only inside the current session", async () => {
    const answer = await answerQuestion("bot status", "TCS", true, () =>
      tape({
        journal: [
          decision({
            action: "buy",
            at: now - 2_000,
            reason: "Risk allowed hypothetical entry",
          }),
          decision(),
          decision({
            sessionId: "old",
            at: now,
            reason: "DO NOT LEAK prior run",
          }),
        ],
      })
    );
    expect(answer.text).toMatch(/HYPOTHETICAL PAPER BUY/);
    expect(answer.text).toMatch(/WAIT \/ ABSTAIN/);
    expect(answer.text).not.toContain("DO NOT LEAK");
  });

  it("clearly labels paused, interrupted and expired run history, isolating the latest prior session", async () => {
    for (const state of ["paused", "expired", "interrupted"] as const) {
      const answer = await answerQuestion("bot status", "TCS", true, () =>
        tape({
          state,
          activeSessionId: null,
          journal: [
            decision({ evidenceUntil: now - 1 }),
            decision({
              sessionId: "older",
              at: now - 50_000,
              reason: "OLDER HIDDEN",
            }),
          ],
        })
      );
      expect(answer.evidence?.state).toBe("historical");
      expect(answer.text).toMatch(
        /Historical prior run \(not current activity\)/
      );
      expect(answer.text).toMatch(/stale/);
      expect(answer.text).not.toContain("OLDER HIDDEN");
    }
  });

  it("honors explicit and selected equities without substituting another symbol or session", async () => {
    for (const question of [
      "bot status for TCS",
      "what is the bot doing for this symbol?",
      "bot status for AAPL",
    ]) {
      const answer = await answerQuestion(question, "TCS", true, () => tape());
      expect(answer.evidence).toBeNull();
      expect(answer.text).toMatch(/No recorded paper decision/);
      expect(answer.text).not.toContain("Five-minute regime");
    }
    const answer = await answerQuestion(
      "bot status for RELIANCE",
      "TCS",
      true,
      () =>
        tape({ journal: [decision({ symbol: "TCS", at: now }), decision()] })
    );
    expect(answer.symbol).toBe("RELIANCE");
  });

  it.each([
    "Buy RELIANCE now",
    "Sell TCS",
    "cancel my order",
    "modify the order",
    "What is the bot doing? Buy RELIANCE",
    "bot status and sell TCS",
    "Show bot status and cancel my order",
    "Can you modify my order and show bot status?",
    "bot status, please replace the order",
    "submit a buy order and bot status",
  ])(
    "refuses commands before reading tape or invoking market/model: %s",
    async question => {
      const load = vi.fn(() => tape());
      const answer = await answerQuestion(question, "RELIANCE", true, load);
      expect(answer.text).toMatch(/cannot place, modify, or send orders/);
      expect(answer.mode).toBe("rules");
      expect(load).not.toHaveBeenCalled();
      expect(buildDesk).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it("preserves read-only hypothetical fill questions and existing local routes", async () => {
    expect(
      inferRoute("What was the bot's last hypothetical buy fill?", "TCS").intent
    ).toBe("bot-status");
    expect(inferRoute("Explain hypothetical paper fills", "TCS").intent).toBe(
      "risk"
    );
    expect(inferRoute("RELIANCE price", "TCS").intent).toBe("snapshot");
    expect(inferRoute("connection status", "TCS").intent).toBe("feed");
    expect(
      (
        await answerQuestion(
          "what was the bot's last hypothetical buy fill?",
          "TCS",
          true,
          () => tape()
        )
      ).mode
    ).toBe("rules");
  });
});
