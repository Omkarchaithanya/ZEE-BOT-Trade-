import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentDecision } from "../../shared/lensAgent";
import { PAPER_ANALYST_NOTE_VERSION } from "../../shared/lensAnalyst";
import {
  TRADER_BOOK_VERSION,
  PAPER_TRADER_BOOK_VERSION,
  TRADER_WORKFLOW_STEPS,
  traderFeeNote,
  type TraderPlaybook,
  type TraderSessionRecord,
  type TraderWorkflowStep,
} from "../../shared/traderPlaybook";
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

function bookDecision(patch: Partial<AgentDecision> = {}): AgentDecision {
  return decision({
    minuteAt: now - 60_000,
    ruleStates: { trend: "wait", breakout: "enter", reversion: "warming" },
    playbook: {
      version: TRADER_BOOK_VERSION,
      feeNote:
        patch.action === "buy" || patch.action === "sell"
          ? "modeled-cash-delivery"
          : "no-fill",
      checks: {
        sessionWindow: "pass",
        niftyRegime: "block",
        indiaVix: "unknown",
        ruleStates: "pass",
        relativeVolume: "pass",
        displayedBook: "pass",
        fiveMinute: "unknown",
        filingGuard: "unknown",
      },
      firstBlocker: "niftyRegime",
      vix: null,
      relativeVolume: null,
      spreadBps: null,
      validUntil: now + 2_000,
    },
    ...patch,
  });
}

describe("local saved paper book Copilot", () => {
  afterEach(() => {
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    "What is the book saying?",
    "What’s the book saying?",
    "What is TCS’s book saying?",
    "What does my book say for TCS?",
    "Show the paper book",
    "Explain the trader playbook",
    "Why is the book waiting for this equity?",
    "Summarize my saved book",
    "What is the book saying about risk?",
    "What is the book saying about spread checks?",
  ])("routes private book prompts locally: %s", async question => {
    const load = vi.fn(() => tape({ journal: [bookDecision()] }));
    expect(inferRoute(question, "TCS").intent).toBe("book-status");
    const answer = await answerQuestion(question, "TCS", true, load);
    expect(answer.mode).toBe("rules");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each([
    "What is the order book saying for TCS?",
    "Explain order-book liquidity for TCS",
    "What does the book depth show for TCS?",
    "TCS bid ask spread",
  ])("does not steal exchange book queries: %s", question => {
    expect(inferRoute(question, "TCS").intent).toBe("liquidity");
  });

  it("reports only latest saved action, all three states, checks and blocker", async () => {
    const answer = await answerQuestion(
      "What is the book saying?",
      "TCS",
      true,
      () =>
        tape({
          journal: [
            bookDecision(),
            bookDecision({ at: now - 2_000, rule: "OLDER RULE" }),
          ],
        })
    );
    expect(answer).toMatchObject({
      mode: "rules",
      symbol: "RELIANCE",
      evidence: {
        source: "saved-paper-book",
        state: "saved-not-live",
        exchangeAt: null,
        providerAt: null,
        receivedAt: null,
        barCloseAt: now - 60_000,
      },
    });
    expect(answer.text).toContain(
      "Actual saved action: Wait (abstain); trend rule: wait"
    );
    expect(answer.text).toContain(
      "trend: wait; breakout: enter; reversion: warming"
    );
    expect(answer.text).toContain("First blocker: Nifty regime");
    expect(answer.text).toContain(
      "Session window: pass; Nifty regime: block; India VIX: unknown"
    );
    expect(answer.text).toContain("Model off or unavailable");
    expect(answer.text).toContain("IST");
    expect(answer.text).toContain("Chat cannot buy or sell");
    expect(answer.text).not.toMatch(
      /OLDER RULE|whole shares|fee INR|profit|win rate|balance|₹/i
    );
  });

  it("gates owners and fails closed on absent or failing loader", async () => {
    const load = vi.fn(() => tape({ journal: [bookDecision()] }));
    const denied = await answerQuestion(
      "What is the book saying?",
      "TCS",
      false,
      load
    );
    expect(denied.text).toContain("signed-in configured owner");
    expect(denied.evidence).toBeNull();
    expect(load).not.toHaveBeenCalled();
    for (const loader of [
      undefined,
      () => {
        throw new Error("SECRET");
      },
      async () => {
        throw new Error("SECRET");
      },
    ]) {
      const answer = await answerQuestion(
        "What is the book saying?",
        "TCS",
        true,
        loader
      );
      expect(answer.text).toContain("saved paper book is unavailable");
      expect(answer.text).not.toContain("SECRET");
      expect(answer.evidence).toBeNull();
    }
  });

  it("uses the tracked book session for paused/cutoff/unconfigured history without borrowing another run", async () => {
    for (const state of [
      "paused",
      "expired",
      "interrupted",
      "unconfigured",
      "idle",
    ] as const) {
      const answer = await answerQuestion(
        "What is the book saying?",
        "TCS",
        true,
        () =>
          tape({
            state,
            activeSessionId: null,
            bookSessionId: "tracked",
            journal: [
              bookDecision({ sessionId: "tracked", rule: "TRACKED RULE" }),
              bookDecision({
                sessionId: "other",
                at: now,
                rule: "HIDDEN OTHER",
              }),
            ],
          })
      );
      expect(answer.text).toContain("Historical tracked session");
      expect(answer.text).toContain("TRACKED RULE");
      expect(answer.text).not.toContain("HIDDEN OTHER");
      expect(answer.evidence?.state).toBe("historical");
      for (const bookSessionId of ["empty-newest", null, undefined]) {
        const empty = await answerQuestion(
          "What is the book saying?",
          "TCS",
          true,
          () =>
            tape({
              state,
              activeSessionId: null,
              bookSessionId,
              journal: [bookDecision()],
            })
        );
        expect(empty.text).toContain("No saved versioned book row");
        expect(empty.evidence).toBeNull();
      }
    }
    const active = await answerQuestion(
      "What is the book saying?",
      "TCS",
      true,
      () =>
        tape({
          bookSessionId: "other",
          journal: [bookDecision({ sessionId: "other", rule: "HIDDEN OTHER" })],
        })
    );
    expect(active.text).toContain("No saved versioned book row");
    expect(active.text).not.toContain("HIDDEN OTHER");
  });

  it("isolates selected, explicitly named and unsupported symbol targets", async () => {
    for (const question of [
      "What is the book saying for TCS?",
      "What is the book saying for this symbol?",
      "What is the book saying for AAPL?",
      "What is TCS’s book saying?",
    ]) {
      const answer = await answerQuestion(question, "TCS", true, () =>
        tape({ journal: [bookDecision()] })
      );
      expect(answer.text).toContain("No saved versioned book row");
      expect(answer.evidence).toBeNull();
    }
    const answer = await answerQuestion(
      "What is the book saying for Tata Consultancy Services?",
      "RELIANCE",
      true,
      () =>
        tape({
          journal: [
            bookDecision({ symbol: "TCS" }),
            bookDecision({ at: now, rule: "HIDDEN RELIANCE" }),
          ],
        })
    );
    expect(answer.symbol).toBe("TCS");
    expect(answer.text).not.toContain("HIDDEN RELIANCE");
  });

  it("does not manufacture playbooks or missing states from blank/legacy rows", async () => {
    for (const journal of [
      [],
      [decision()],
      [bookDecision({ minuteAt: undefined })],
    ]) {
      const answer = await answerQuestion(
        "What is the book saying?",
        "TCS",
        true,
        () => tape({ journal })
      );
      expect(answer.text).toContain("No saved versioned book row");
      expect(answer.evidence).toBeNull();
    }
    const answer = await answerQuestion(
      "What is the book saying?",
      "TCS",
      true,
      () =>
        tape({
          journal: [bookDecision({ ruleStates: undefined, barAt: null })],
        })
    );
    expect(answer.text).toContain(
      "trend: not recorded; breakout: not recorded; reversion: not recorded"
    );
    expect(answer.text).toContain("completed bar missing");
  });

  it("shows whole shares and fees only for an actual saved hypothetical fill", async () => {
    const fill = bookDecision({
      action: "buy",
      side: "buy",
      quantity: 3,
      fillPrice: 100,
      fee: 1.25,
    });
    const answer = await answerQuestion(
      "What is the book saying?",
      "TCS",
      true,
      () => tape({ journal: [fill] })
    );
    expect(answer.text).toContain(
      "Actual saved action: Hypothetical buy (buy)"
    );
    expect(answer.text).toContain(
      "Hypothetical saved fill: 3 whole shares; fee INR 1.25"
    );
    for (const patch of [
      { action: "intent" as const },
      { action: "blocked" as const },
      { side: "sell" as const },
      { quantity: 1.5 },
      { fillPrice: null },
      { fee: null },
    ]) {
      const missing = await answerQuestion(
        "What is the book saying?",
        "TCS",
        true,
        () => tape({ journal: [{ ...fill, ...patch }] })
      );
      expect(missing.text).not.toMatch(/whole shares|fee INR/);
    }
  });

  it("includes only a validated saved analyst note bound to the completed bar", async () => {
    const note = "Selected trend rule status is wait.";
    const analyst: NonNullable<AgentDecision["analyst"]> = {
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
    };
    for (const [review, included] of [
      [analyst, true],
      [{ ...analyst, completedAt: now - 120_000 }, false],
      [{ ...analyst, noteVersion: undefined }, false],
      [{ ...analyst, status: "pending" as const }, false],
    ] as const) {
      const answer = await answerQuestion(
        "What is the book saying?",
        "TCS",
        true,
        () => tape({ journal: [bookDecision({ analyst: review })] })
      );
      expect(answer.text.includes(note)).toBe(included);
      expect(answer.text).toContain("a saved proposal is not an action");
    }
  });

  it.each([
    "What is the book saying? buy TCS",
    "what is the book saying and can you sell TCS",
    "What's the book saying buy TCS",
    "Show my book and cancel the order",
    "Explain the playbook and please buy RELIANCE",
    "Show the last book fill and buy TCS",
    "Show my last hypothetical book fill and also buy TCS",
    "Explain the last historical book fill; also sell TCS",
    "Show the recorded book fill, then also please buy RELIANCE",
  ])("refuses mixed order commands before all reads: %s", async question => {
    const load = vi.fn(() => tape({ journal: [bookDecision()] }));
    const answer = await answerQuestion(question, "TCS", true, load);
    expect(answer.text).toContain("Chat cannot buy or sell");
    expect(answer.mode).toBe("rules");
    expect(load).not.toHaveBeenCalled();
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps historical fill explanation read-only", async () => {
    expect(
      inferRoute("What was my book's last hypothetical buy fill?", "TCS").intent
    ).toBe("book-status");
  });
});

describe("saved book with no recorded blocker", () => {
  it("still shows a saved wait row rather than reporting an absent book", async () => {
    const row = bookDecision();
    row.playbook = { ...row.playbook!, firstBlocker: null };
    const answer = await answerQuestion(
      "What is the book saying?",
      "TCS",
      true,
      () => tape({ journal: [row] })
    );
    expect(answer.text).toContain("First blocker: none recorded");
    expect(answer.text).toContain("Actual saved action: Wait (abstain)");
    expect(answer.text).not.toContain("No saved versioned book row");
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

const frozenSession: TraderSessionRecord = {
  id: "current",
  startedAt: now - 120_000,
  expiresAt: now + 60_000,
  pausedAt: null,
  entrySymbol: "TCS",
};
function workflowDecision(patch: Partial<AgentDecision> = {}): AgentDecision {
  const steps = Object.fromEntries(
    (Object.keys(TRADER_WORKFLOW_STEPS) as TraderWorkflowStep[]).map(key => [
      key,
      { status: "pass", reason: `Saved ${key} reason.` },
    ])
  ) as NonNullable<TraderPlaybook["workflow"]>["steps"];
  steps.setup = { status: "block", reason: "Selected v2 rule is waiting." };
  steps.action = {
    status: "block",
    reason: "Wait: selected v2 rule is waiting.",
  };
  const base = bookDecision();
  return {
    ...base,
    symbol: "TCS",
    reason: "Saved wait because the selected v2 setup did not enter.",
    playbook: {
      ...base.playbook!,
      version: PAPER_TRADER_BOOK_VERSION,
      firstBlocker: "setup",
      workflow: {
        steps,
        invalidationPrice: 95,
        journalInvalidation: { price: 94, basis: "candidate" },
        costPerShare: 2,
        sizing: {
          budgetPaise: 10_000,
          distancePaise: 500,
          costPerSharePaise: 200,
          shares: 9,
        },
      },
    },
    ...patch,
  };
}

describe("Phase 3 saved v2 paper book Copilot", () => {
  afterEach(() => {
    expect(buildDesk).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("includes explicitly saved dated fee notes on v2 and legacy fills", async () => {
    for (const makeRow of [workflowDecision, bookDecision]) {
      const row = makeRow({
        action: "sell",
        side: "sell",
        quantity: 4,
        fillPrice: 93,
        fee: 1.25,
      });
      row.playbook!.feeNote = "modeled-cash-delivery";
      row.playbook!.cashCost = {
        version: "saved-costs/fixture",
        effectiveFrom: "2026-01-01",
        reviewedOn: "2026-06-30",
        afterReview: true,
        dpCharged: true,
      };
      const answer = await answerQuestion(
        "What is the book saying?",
        "TCS",
        true,
        () => tape({ journal: [row] })
      );
      expect(answer.text).toContain(
        `Saved fee note: ${traderFeeNote(row.playbook!)}`
      );
      expect(answer.text).toContain(
        "schedule from 2026-01-01, reviewed 2026-06-30"
      );
      expect(answer.text).toContain("frozen estimate");
      expect(answer.text).toContain("DP included");
      expect(answer.text).toContain("All currency amounts are Hypothetical");
    }
  });

  it("prefers the frozen entry equity over later routine skips and reports stored v2 steps", async () => {
    const row = workflowDecision();
    const answer = await answerQuestion(
      "What is the book saying?",
      "INFY",
      true,
      () =>
        tape({
          bookSession: frozenSession,
          journal: [
            bookDecision({
              at: now,
              reason: "HIDDEN routine other-equity skip",
            }),
            row,
          ],
        })
    );
    expect(answer.symbol).toBe("TCS");
    expect(answer.text).toContain("Tracked owner session current: started");
    expect(answer.text).toContain("cutoff");
    for (const key of Object.keys(
      TRADER_WORKFLOW_STEPS
    ) as TraderWorkflowStep[]) {
      const step = row.playbook!.workflow!.steps[key];
      expect(answer.text).toContain(
        `${TRADER_WORKFLOW_STEPS[key]}: ${step.status} (${step.reason})`
      );
    }
    expect(answer.text).toContain(`Short saved explanation: ${row.reason}`);
    expect(answer.text).toContain("Actual saved action: Wait (abstain)");
    expect(answer.text).toContain(
      "Saved candidate sizing (not a fill): 9 whole shares"
    );
    expect(answer.text).toContain("Actual saved fill shares: none recorded");
    expect(answer.text).toContain("budget Hypothetical INR 100.00");
    expect(answer.text).toContain("distance Hypothetical INR 5.00");
    expect(answer.text).toContain(
      "estimated cost per share Hypothetical INR 2.00"
    );
    expect(answer.text).toContain(
      "candidate (not an original filled-entry) invalidation: Hypothetical INR 94.00"
    );
    expect(answer.text).toContain(
      `Saved fee note: ${traderFeeNote(row.playbook!)}`
    );
    expect(answer.text).toContain("saved history only, never active quotes");
    expect(answer.text).not.toContain("HIDDEN");
    expect(answer.evidence).toMatchObject({
      source: "saved-paper-book",
      exchangeAt: null,
      providerAt: null,
      receivedAt: null,
    });
  });

  it("uses the exact tracked session window, including the recorded pause", async () => {
    const session = { ...frozenSession, pausedAt: now - 500 };
    const answer = await answerQuestion(
      "What is the book saying?",
      "RELIANCE",
      true,
      () =>
        tape({
          state: "paused",
          activeSessionId: null,
          bookSession: session,
          bookSessionId: "other",
          journal: [
            workflowDecision({
              at: session.startedAt - 1,
              rule: "HIDDEN before start",
            }),
            workflowDecision({
              at: session.pausedAt + 1,
              rule: "HIDDEN after pause",
            }),
            workflowDecision({
              at: session.expiresAt,
              rule: "HIDDEN at cutoff",
            }),
            workflowDecision({
              sessionId: "other",
              at: now,
              rule: "HIDDEN other run",
            }),
            workflowDecision({ at: session.pausedAt, rule: "SAVED at pause" }),
          ],
        })
    );
    expect(answer.text).toContain("Historical tracked session");
    expect(answer.text).toContain("paused");
    expect(answer.text).toContain("SAVED at pause");
    expect(answer.text).not.toContain("HIDDEN");
    expect(answer.evidence?.state).toBe("historical");
    const empty = await answerQuestion(
      "What is the book saying?",
      "TCS",
      true,
      () =>
        tape({
          bookSession: { ...frozenSession, id: "other" },
          journal: [
            workflowDecision({
              sessionId: "other",
              rule: "HIDDEN prior session",
            }),
          ],
        })
    );
    expect(empty.text).toContain("No saved versioned book row");
    expect(empty.text).not.toContain("HIDDEN");
    expect(empty.evidence).toBeNull();
  });

  it("never substitutes a frozen equity with no matching saved row, but supports old sessions without a frozen symbol", async () => {
    for (const entrySymbol of ["TCS", "AAPL"]) {
      const answer = await answerQuestion(
        "What is the book saying?",
        "RELIANCE",
        true,
        () =>
          tape({
            bookSession: { ...frozenSession, entrySymbol },
            journal: [bookDecision()],
          })
      );
      expect(answer.symbol).toBe(entrySymbol);
      expect(answer.text).toContain(
        `No saved versioned book row for ${entrySymbol}`
      );
      expect(answer.text).toContain(
        "No other symbol or session was substituted"
      );
      expect(answer.evidence).toBeNull();
    }
    const answer = await answerQuestion(
      "What is the book saying?",
      "TCS",
      true,
      () =>
        tape({
          bookSession: { ...frozenSession, entrySymbol: undefined },
          journal: [bookDecision(), workflowDecision({ at: now - 2_000 })],
        })
    );
    expect(answer.symbol).toBe("RELIANCE");
  });

  it("honors explicitly named symbols even when a different frozen equity has a saved v2 row", async () => {
    const answer = await answerQuestion(
      "What is the book saying for RELIANCE?",
      "INFY",
      true,
      () =>
        tape({
          bookSession: frozenSession,
          journal: [
            workflowDecision({ at: now, reason: "HIDDEN frozen TCS" }),
            bookDecision({ reason: "Named RELIANCE" }),
          ],
        })
    );
    expect(answer.symbol).toBe("RELIANCE");
    expect(answer.text).not.toContain("HIDDEN frozen TCS");
    const missing = await answerQuestion(
      "What is the book saying for INFY?",
      "TCS",
      true,
      () =>
        tape({
          bookSession: frozenSession,
          journal: [workflowDecision()],
        })
    );
    expect(missing.symbol).toBe("INFY");
    expect(missing.text).toContain("No saved versioned book row for INFY");
    expect(missing.evidence).toBeNull();
  });

  it("separates actual shares from candidate sizing and displays only explicitly saved original invalidation", async () => {
    const row = workflowDecision({
      action: "sell",
      side: "sell",
      quantity: 4,
      fillPrice: 93,
      fee: 1.25,
    });
    row.playbook!.workflow!.journalInvalidation = {
      price: 98,
      basis: "original-filled-entry",
    };
    const answer = await answerQuestion(
      "What is the book saying?",
      "TCS",
      true,
      () => tape({ bookSession: frozenSession, journal: [row] })
    );
    expect(answer.text).toContain(
      "Actual saved action: Hypothetical sell (sell)"
    );
    expect(answer.text).toContain("Actual saved fill shares: 4");
    expect(answer.text).toContain(
      "candidate sizing (not a fill): 9 whole shares"
    );
    expect(answer.text).toContain(
      "original filled-entry invalidation: Hypothetical INR 98.00"
    );
    for (const journalInvalidation of [undefined, null]) {
      row.playbook!.workflow!.journalInvalidation = journalInvalidation;
      const missing = await answerQuestion(
        "What is the book saying?",
        "TCS",
        true,
        () => tape({ bookSession: frozenSession, journal: [row] })
      );
      expect(missing.text).toContain(
        "no original filled-entry level is inferred"
      );
      expect(missing.text).not.toContain("Hypothetical INR 95.00");
    }
  });

  it.each([
    "What is the book saying about India VIX? Buy TCS",
    "Show the saved v2 playbook context and cancel my order",
    "Show my last hypothetical book fill and also sell TCS now",
  ])(
    "refuses combined context/order prompts before accessing saved v2 data: %s",
    async question => {
      const load = vi.fn(() =>
        tape({ bookSession: frozenSession, journal: [workflowDecision()] })
      );
      const answer = await answerQuestion(question, "TCS", true, load);
      expect(answer.text).toContain("Chat cannot buy or sell");
      expect(answer.evidence).toBeNull();
      expect(load).not.toHaveBeenCalled();
    }
  );
});
