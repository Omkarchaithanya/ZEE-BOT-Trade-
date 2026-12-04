import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AGENT_LIMITS,
  AGENT_UNIVERSE,
  type AgentDecision,
} from "../../../shared/lensAgent";
import { PAPER_ANALYST_NOTE_VERSION } from "../../../shared/lensAnalyst";
import { STRATEGY_RULESET_VERSION_V2 } from "../../../shared/lensStrategy";
import { TRADER_BOOK_VERSION } from "../../../shared/traderPlaybook";
import PaperDesk, { PaperEvidence, PaperStatusStrip } from "./PaperDesk";
import { PaperAgentBook, PaperAgentJournal } from "./PaperAgentBook";
import ShadowDesk from "./ShadowDesk";
import {
  acceptsPaperReceipt,
  paperBookDecision,
  paperBookJournal,
  paperBookReadingsCurrent,
  paperFillEquity,
  paperHasActivity,
  paperMarksCurrent,
  paperModeledMoney,
  paperSessionState,
  type PaperReceipt,
} from "./paperDeskModel";

// Fixtures are isolated to this test module, never shipped as observations.
const now = Date.parse("2026-12-03T10:30:00+05:30");
function receipt(): PaperReceipt {
  return {
    ownerId: 11,
    serverAt: now,
    revision: 0,
    status: "ready",
    detail: "Idle fixture",
    tokenConfigured: true,
    marketWindow: true,
    session: null,
    lockedStrategy: null,
    decisions: [],
    journal: [],
    counts: { buys: 0, sells: 0, blocked: 0 },
    paper: {
      valuedAt: now,
      cash: 100000,
      equity: 100000,
      realized: 0,
      unrealized: 0,
      positions: [],
    },
  };
}
function active(): PaperReceipt {
  return {
    ...receipt(),
    status: "waiting",
    session: {
      id: "test-session",
      strategy: "trend",
      inputMode: "guarded",
      startedAt: now - 5000,
      heartbeatAt: now - 1000,
      expiresAt: now + 60000,
    },
  };
}
function held(): PaperReceipt {
  const data = active();
  data.counts.buys = 1;
  data.paper.positions = [
    {
      symbol: "TCS",
      quantity: 1,
      avgPrice: 101,
      mark: 102,
      markValidUntil: now + 1000,
      unrealized: 1,
    },
  ];
  return data;
}

describe("Phase 1 paper receipt guards", () => {
  it("rejects signed-out, wrong-owner, pre-mount cached, expired and failed receipts", () => {
    const data = receipt();
    expect(acceptsPaperReceipt(data, undefined, now, now, 0, false)).toBe(
      false
    );
    expect(acceptsPaperReceipt(data, 12, now, now, 0, false)).toBe(false);
    expect(acceptsPaperReceipt(data, 11, now - 1, now, 0, false)).toBe(false);
    expect(acceptsPaperReceipt(data, 11, now, now, 8000, false)).toBe(false);
    expect(acceptsPaperReceipt(data, 11, now, now, 0, true)).toBe(false);
    expect(
      acceptsPaperReceipt({ ...data, serverAt: NaN }, 11, now, now, 0, false)
    ).toBe(false);
    expect(acceptsPaperReceipt(data, 11, now, now, 0, false)).toBe(true);
  });
  it("maps the five session states without calling a waiting session idle", () => {
    expect(paperSessionState(receipt(), now)).toBe("idle");
    const setupPaused = { ...receipt(), status: "setup" as const };
    setupPaused.paper.paused = true;
    expect(paperSessionState(setupPaused, now)).toBe("paused");
    expect(paperSessionState(active(), now)).toBe("scanning");
    expect(paperSessionState(held(), now)).toBe("in position");
    expect(paperSessionState({ ...active(), status: "paused" }, now)).toBe(
      "paused"
    );
    expect(paperSessionState({ ...active(), status: "expired" }, now)).toBe(
      "expired"
    );
    expect(paperSessionState(active(), now + AGENT_LIMITS.heartbeatGapMs)).toBe(
      "expired"
    );
    expect(paperSessionState(active(), now + 60000)).toBe("expired");
  });
  it("does not expose unused initial capital as performance", () => {
    const data = receipt();
    expect(paperHasActivity(data)).toBe(false);
    const html = renderToStaticMarkup(
      createElement(PaperEvidence, { receipt: data, now })
    );
    expect(html).not.toContain("₹");
    expect(html).toContain("No hypothetical fills recorded");
    expect(html).toContain("No hypothetical fills yet");
    expect(html).not.toContain("data-paper-equity-sequence");
    expect(html).toContain("No verified decision tape");
    expect(AGENT_UNIVERSE).toHaveLength(8);
    for (const item of AGENT_UNIVERSE) expect(html).toContain(item.symbol);
  });
  it("withholds expired, missing and closed-session bid marks", () => {
    const data = held();
    expect(paperMarksCurrent(data, now)).toBe(true);
    expect(paperMarksCurrent(data, now + 1000)).toBe(false);
    expect(paperMarksCurrent({ ...data, marketWindow: false }, now)).toBe(
      false
    );
    const html = renderToStaticMarkup(
      createElement(PaperEvidence, { receipt: data, now: now + 1000 })
    );
    expect(html).toContain("Virtual inventory · Hypothetical");
    expect(html).not.toContain("bid mark");
    expect(html).not.toContain("unrealized");
    expect(html).not.toContain("₹102.00");
  });
  it("preserves the blocker on scanner skips and journal rows", () => {
    const data = receipt();
    const decision: AgentDecision = {
      symbol: "TCS",
      strategy: "trend",
      action: "blocked",
      side: "buy",
      rule: "Fixture rule",
      reason: "Filing source unavailable",
      risk: "No entry allowed",
      at: now,
      barAt: null,
      quoteAt: null,
      providerAt: null,
      evidenceUntil: null,
      spreadBps: null,
      meanRangeBps: null,
      quantity: null,
      fillPrice: null,
      fee: null,
      stage: "filings",
    };
    data.decisions = [decision];
    data.journal = [decision];
    const html = renderToStaticMarkup(
      createElement(PaperEvidence, { receipt: data, now })
    );
    expect(html.match(/Filing source unavailable/g)).toHaveLength(2);
    expect(html).toContain("No entry allowed");
    expect(html).toContain("Hypothetical");
  });
  it("shows a disagreeing long proposal beside the wait without rendering it as a fill", () => {
    const data = receipt();
    const decision: AgentDecision = {
      symbol: "TCS",
      strategy: "trend",
      ruleStatus: "wait",
      action: "hold",
      side: null,
      stage: "rule",
      rule: "Fixture rule",
      reason: "No crossover",
      risk: null,
      at: now,
      barAt: now,
      quoteAt: null,
      providerAt: null,
      evidenceUntil: null,
      spreadBps: null,
      meanRangeBps: null,
      quantity: null,
      fillPrice: null,
      fee: null,
      analyst: {
        status: "disagrees",
        completedAt: now,
        reviewedRuleStatus: "wait",
        noteVersion: PAPER_ANALYST_NOTE_VERSION,
        proposal: {
          stance: "long",
          preferredRule: "trend",
          abstain: false,
          reason: "Selected status is wait; RSI is 60.625.",
          citations: ["selectedStatus", "rsi14"],
        },
      },
    };
    data.decisions = data.journal = [decision];
    const html = renderToStaticMarkup(
      createElement(PaperEvidence, { receipt: data, now })
    );
    expect(html).toContain("Model abstained: disagreement");
    expect(html).toContain("Proposal: long");
    expect(html).toContain("Action: hold");
    expect(html).toContain("rule: wait");
    expect(html).toContain(
      "Saved analyst note: Selected status is wait; RSI is 60.625."
    );
    expect(html).toContain("Packet fields: selectedStatus, rsi14");
    expect(html).not.toContain("recorded fill");
    expect(html).not.toContain("₹");
    const review = decision.analyst!;
    decision.analyst = {
      ...review,
      noteVersion: undefined,
      proposal: {
        ...review.proposal!,
        reason: "Unvalidated historical fixture text.",
      },
    };
    const legacy = renderToStaticMarkup(
      createElement(PaperEvidence, { receipt: data, now })
    );
    expect(legacy).toContain("Model abstained: disagreement");
    expect(legacy).not.toContain("Unvalidated historical fixture text.");
  });
  it("renders three server-recorded entry verdicts separately from the actual action and selects the scanner equity", () => {
    const data = receipt();
    data.decisions = data.journal = [cockpitDecision()];
    const html = renderToStaticMarkup(
      createElement(PaperEvidence, {
        receipt: data,
        now,
        selectedSymbol: "TCS",
      })
    );
    expect(html).toContain('aria-pressed="true">TCS');
    for (const state of ["enter", "warming", "blocked"]) {
      expect(
        html.match(new RegExp(`paper-rule is-${state}`, "g"))
      ).toHaveLength(2);
    }
    expect(html).toContain("Action: abstain");
    expect(html).toContain("No hypothetical fills yet");
    expect(html).not.toContain("data-paper-equity-sequence");
  });
  it("plots recorded equity after hypothetical fills only, not waits or missing estimates", () => {
    const data = receipt();
    const buy = cockpitDecision({
      action: "buy",
      quantity: 1,
      fillPrice: 101,
      fee: 1,
      equityAfterFill: { sequence: 2, equity: 99806 },
    });
    const sell = cockpitDecision({
      action: "sell",
      quantity: 1,
      fillPrice: 102,
      fee: 1,
      equityAfterFill: { sequence: 4, equity: 99807 },
    });
    const wait = cockpitDecision({
      equityAfterFill: { sequence: 3, equity: 555 },
    });
    const oldFill = cockpitDecision({
      action: "sell",
      quantity: 1,
      fillPrice: 100,
      fee: 1,
    });
    data.journal = [sell, wait, oldFill, buy];
    expect(paperFillEquity(data.journal).map(point => point.sequence)).toEqual([
      2, 4,
    ]);
    const html = renderToStaticMarkup(
      createElement(PaperEvidence, { receipt: data, now })
    );
    expect(html).toContain('data-paper-equity-sequence="2"');
    expect(html).toContain('data-paper-equity-sequence="4"');
    expect(html).not.toContain('data-paper-equity-sequence="3"');
    expect(html).not.toContain('class="paper-equity-line"');
    expect(html).not.toContain("No hypothetical fills yet");
  });
  it("removes the feed age at exact expiry or when the receipt does not match the selected equity", () => {
    const data = {
      ...receipt(),
      analystConfigured: false,
      chart: {
        symbol: "TCS",
        state: "live" as const,
        detail: "Fixture qualified chart",
        evidenceAt: now - 2000,
        validUntil: now + 1000,
        bars: [],
        overlays: [],
      },
    };
    function status(symbol: string, ts: number) {
      return renderToStaticMarkup(
        createElement(PaperStatusStrip, { receipt: data, symbol, now: ts })
      );
    }
    expect(status("TCS", now)).toContain('class="mono">2s');
    expect(status("TCS", now + 1000)).toContain("Stale data");
    expect(status("TCS", now + 1000)).not.toContain('class="mono">3s');
    expect(status("RELIANCE", now)).not.toContain('class="mono">2s');
    expect(status("TCS", now)).toContain("Live routing off");
  });
  it.each([PaperDesk, ShadowDesk])(
    "does not mount private hooks or render numbers when signed out or owner-mismatched",
    Desk => {
      const props = {
        signedIn: false,
        ownerId: 11,
        signIn: () => {},
        openSetup: () => {},
        now,
      };
      // No query provider: rendering succeeds only when owner hooks are not mounted.
      const signedOut = renderToStaticMarkup(createElement(Desk, props));
      const wrongOwner = renderToStaticMarkup(
        createElement(Desk, { ...props, signedIn: true, ownerId: undefined })
      );
      for (const html of [signedOut, wrongOwner]) {
        expect(html).not.toContain("₹");
        expect(html).not.toContain("TCS");
        expect(html).toContain("hypothetical");
        expect(html).toContain("owner");
      }
    }
  );
});

function cockpitDecision(
  overrides: Partial<AgentDecision> = {}
): AgentDecision {
  return {
    symbol: "TCS",
    strategy: "trend",
    ruleStatus: "enter",
    ruleStates: { trend: "enter", breakout: "warming", reversion: "blocked" },
    regime: "trend",
    action: "abstain",
    side: null,
    stage: "analyst",
    rule: "Fixture rule",
    reason: "Required proposal pending",
    risk: null,
    at: now,
    barAt: now,
    quoteAt: now,
    providerAt: now,
    evidenceUntil: now + 1000,
    spreadBps: 15,
    meanRangeBps: null,
    quantity: null,
    fillPrice: null,
    fee: null,
    ...overrides,
  };
}

// Complete versioned observations live only in this fixture module.
function bookDecision(overrides: Partial<AgentDecision> = {}): AgentDecision {
  return cockpitDecision({
    sessionId: "test-session",
    minuteAt: now - 60000,
    inputMode: "guarded",
    ruleset: STRATEGY_RULESET_VERSION_V2,
    at: now - 1000,
    barAt: now - 60000,
    ruleStates: { trend: "enter", breakout: "wait", reversion: "wait" },
    fiveMinuteContext: "bullish",
    action: "buy",
    side: "buy",
    stage: "simulation",
    reason: "Saved deterministic hypothetical buy fixture",
    quantity: 2,
    fillPrice: 101.25,
    fee: 0.85,
    analyst: {
      status: "agrees",
      completedAt: now - 60000,
      reviewedRuleStatus: "enter",
      proposal: null,
    },
    playbook: {
      version: TRADER_BOOK_VERSION,
      checks: {
        sessionWindow: "pass",
        niftyRegime: "pass",
        indiaVix: "pass",
        ruleStates: "pass",
        relativeVolume: "pass",
        displayedBook: "pass",
        fiveMinute: "pass",
        filingGuard: "pass",
      },
      firstBlocker: null,
      vix: 17.43,
      relativeVolume: 2.37,
      spreadBps: 12.79,
      validUntil: now + 1000,
      feeNote: "modeled-cash-delivery",
    },
    ...overrides,
  });
}
function bookReceipt(): PaperReceipt {
  const data = active();
  data.session!.startedAt = now - 120000;
  data.bookSession = {
    id: "test-session",
    startedAt: now - 120000,
    expiresAt: now + 60000,
    pausedAt: null,
  };
  data.bookSummary = null;
  data.decisions = data.journal = [bookDecision()];
  return data;
}
function renderBook(data: PaperReceipt, at = now, symbol = "TCS") {
  return renderToStaticMarkup(
    createElement(PaperAgentBook, { receipt: data, symbol, now: at })
  );
}
function renderJournal(data: PaperReceipt) {
  return renderToStaticMarkup(
    createElement(PaperAgentJournal, { receipt: data })
  );
}

describe("Selected-equity Agent book and latest saved journal", () => {
  it("renders ordered positive saved checks, all three recorded rule states and the actual hypothetical buy", () => {
    const data = bookReceipt();
    const html = renderBook(data);
    const labels = [
      "Session window",
      "Nifty regime",
      "India VIX",
      "Selected v2 rule",
      "Relative volume",
      "Spread / displayed book",
      "Five-minute context",
      "Filing guard",
    ];
    for (let i = 1; i < labels.length; i++)
      expect(html.indexOf(labels[i])).toBeGreaterThan(
        html.indexOf(labels[i - 1])
      );
    expect(html.match(/paper-check is-pass/g)).toHaveLength(8);
    expect(html).toContain("Current qualified row");
    expect(html).toContain("17.43");
    expect(html).toContain("2.37×");
    expect(html).toContain("12.79 bps");
    expect(html).toContain("Selected trend · enter");
    expect(html).toContain("trend: <b>enter</b>");
    expect(html).toContain("breakout: <b>wait</b>");
    expect(html).toContain("reversion: <b>wait</b>");
    expect(html).toContain("bullish");
    expect(html).toContain("Hypothetical buy");
    expect(html).toContain("Model agreed");
    expect(html).not.toContain("₹");
  });

  it("keeps blocked missing book evidence spread-free even if a legacy spread field exists", () => {
    const data = bookReceipt();
    const row = bookDecision();
    row.action = "blocked";
    row.quantity = row.fillPrice = row.fee = null;
    row.playbook = {
      ...row.playbook!,
      checks: { ...row.playbook!.checks, displayedBook: "block" },
      firstBlocker: "displayedBook",
      spreadBps: null,
      feeNote: "no-fill",
    };
    row.spreadBps = 999.99;
    data.decisions = data.journal = [row];
    const html = renderBook(data);
    expect(html).toContain("paper-check is-block");
    expect(html).toContain("No spread recorded");
    expect(html).toContain("First blocker: Spread / displayed book");
    expect(html).toContain("<strong>Wait</strong>");
    expect(html).not.toContain("999.99");
    const cockpit = renderToStaticMarkup(
      createElement(PaperEvidence, {
        receipt: data,
        now,
        selectedSymbol: "TCS",
      })
    );
    expect(cockpit).not.toContain("999.99 bps");
  });

  it("uses authoritative unknown checks without default readings or invented rule states", () => {
    const data = bookReceipt();
    const row = bookDecision();
    row.ruleStates = undefined;
    row.playbook = {
      ...row.playbook!,
      checks: {
        sessionWindow: "pass",
        niftyRegime: "unknown",
        indiaVix: "unknown",
        ruleStates: "unknown",
        relativeVolume: "unknown",
        displayedBook: "unknown",
        fiveMinute: "unknown",
        filingGuard: "unknown",
      },
      firstBlocker: "niftyRegime",
      vix: null,
      relativeVolume: null,
      spreadBps: null,
    };
    data.decisions = data.journal = [row];
    const html = renderBook(data);
    expect(html.match(/paper-check is-unknown/g)).toHaveLength(7);
    expect(html).toContain("trend: <b>unknown</b>");
    expect(html).toContain("Current reading withheld");
    expect(html).not.toContain("17.43");
    data.decisions = data.journal = [];
    expect(renderBook(data)).toContain("Unknown · no matched action");
    expect(renderBook(data).match(/paper-check is-unknown/g)).toHaveLength(8);
  });

  it("uses only the latest saved row for the equity; an unsaved wait does not replace a saved sell", () => {
    const data = bookReceipt();
    const saved = bookDecision({
      reason: "Historical selected row",
      action: "hold",
    });
    const fresh = bookDecision({
      at: now,
      action: "sell",
      reason: "Newest current selected row",
    });
    data.decisions = [
      bookDecision({ at: now - 500, action: "hold" }),
      fresh,
      bookDecision({ sessionId: "other-session", at: now + 1 }),
    ];
    data.journal = [
      saved,
      fresh,
      bookDecision({ sessionId: "other-session" }),
      bookDecision({ symbol: "INFY" }),
    ];
    expect(paperBookDecision(data, "TCS", now)?.row).toBe(fresh);
    expect(renderBook(data)).toContain("Hypothetical sell");
    expect(paperBookDecision(data, "RELIANCE", now)).toBeNull();
    expect(renderBook(data, now, "RELIANCE")).not.toContain("17.43");
    data.decisions = [
      bookDecision({ symbol: "INFY" }),
      bookDecision({ sessionId: "other-session" }),
      { ...fresh, action: "hold" },
    ];
    expect(paperBookDecision(data, "TCS", now)).toEqual({
      row: fresh,
      historical: true,
    });
    expect(renderBook(data)).toContain("Historical saved row · not live");
    expect(renderBook(data)).toContain("Hypothetical sell");
    expect(renderBook(data)).not.toContain("17.43");
    data.bookSession = { ...data.bookSession!, id: "new-empty-session" };
    expect(paperBookDecision(data, "TCS", now)).toBeNull();
    expect(paperBookJournal(data)).toHaveLength(0);
  });

  it("keeps a saved scan exactly at Pause but not one at the cutoff or after the receipt clock", () => {
    const data = bookReceipt();
    const last = bookDecision({ at: now });
    data.journal = [last, bookDecision({ at: now + 1 })];
    data.bookSession!.pausedAt = now;
    expect(paperBookJournal(data)).toEqual([last]);
    data.bookSession!.pausedAt = null;
    expect(paperBookJournal(data)).toEqual([last]);
    data.bookSession!.expiresAt = now;
    expect(paperBookJournal(data)).toEqual([]);
  });

  it.each([
    [
      "token unavailable",
      (data: PaperReceipt) => {
        data.tokenConfigured = false;
      },
    ],
    [
      "server window closed",
      (data: PaperReceipt) => {
        data.marketWindow = false;
      },
    ],
    [
      "paused",
      (data: PaperReceipt) => {
        data.status = "paused";
        data.paper.paused = true;
      },
    ],
    [
      "no current session",
      (data: PaperReceipt) => {
        data.session = null;
      },
    ],
    [
      "different current session",
      (data: PaperReceipt) => {
        data.session!.id = "other-session";
      },
    ],
    [
      "expired saved evidence",
      (data: PaperReceipt) => {
        data.decisions[0].evidenceUntil = now;
      },
    ],
    [
      "missing saved evidence",
      (data: PaperReceipt) => {
        data.decisions[0].evidenceUntil = null;
      },
    ],
    [
      "expired playbook evidence",
      (data: PaperReceipt) => {
        data.decisions[0].playbook!.validUntil = now;
      },
    ],
    [
      "missing playbook evidence",
      (data: PaperReceipt) => {
        data.decisions[0].playbook!.validUntil = null;
      },
    ],
    [
      "session paused timestamp",
      (data: PaperReceipt) => {
        data.bookSession!.pausedAt = now;
      },
    ],
  ] as const)("masks all numeric current readings when %s", (_label, alter) => {
    const data = bookReceipt();
    alter(data);
    expect(paperBookReadingsCurrent(data, data.decisions[0], "TCS", now)).toBe(
      false
    );
    const html = renderBook(data);
    for (const value of ["17.43", "2.37", "12.79"])
      expect(html).not.toContain(value);
  });

  it("masks readings at local market close, exact expiry and symbol mismatch", () => {
    const data = bookReceipt();
    expect(paperBookReadingsCurrent(data, data.decisions[0], "INFY", now)).toBe(
      false
    );
    expect(renderBook(data, now + 1000)).not.toContain("17.43");
    const closedAt = Date.parse("2026-12-03T16:00:00+05:30");
    data.session = {
      ...data.session!,
      startedAt: closedAt - 1000,
      heartbeatAt: closedAt,
      expiresAt: closedAt + 60000,
    };
    data.bookSession = {
      ...data.bookSession!,
      startedAt: closedAt - 1000,
      expiresAt: closedAt + 60000,
    };
    data.decisions = data.journal = [
      bookDecision({
        at: closedAt,
        evidenceUntil: closedAt + 1000,
        playbook: { ...bookDecision().playbook!, validUntil: closedAt + 1000 },
      }),
    ];
    expect(
      paperBookReadingsCurrent(data, data.decisions[0], "TCS", closedAt)
    ).toBe(false);
    expect(renderBook(data, closedAt)).not.toContain("17.43");
  });

  it("omits the optional filing check only when no guarded check was saved", () => {
    const data = bookReceipt();
    const row = bookDecision({ inputMode: "market-only" });
    delete row.playbook!.checks.filingGuard;
    data.decisions = data.journal = [row];
    expect(renderBook(data)).not.toContain("Filing guard");
    row.inputMode = "guarded";
    expect(renderBook(data)).toContain("Filing guard");
    expect(renderBook(data)).toContain("paper-check is-unknown");
  });

  it("remembers a guarded session paused before its first saved scan without inventing a guard result", () => {
    const data = bookReceipt();
    data.journal = data.decisions = [];
    data.status = "paused";
    data.session = null;
    data.bookSession!.pausedAt = now;
    data.bookSession!.inputMode = "guarded";
    const html = renderBook(data);
    expect(html).toContain("Filing guard");
    expect(html).toContain("Unknown · no matched action");
    expect(html.match(/paper-check is-unknown/g)).toHaveLength(8);
  });

  it("renders newest-first IST scoped journal with saved quantities and saved fee notes, never wait amounts", () => {
    const data = bookReceipt();
    const wait = bookDecision({
      action: "hold",
      at: now - 500,
      quantity: 999,
      fillPrice: 888.88,
      fee: 777.77,
      analyst: { status: "not-reviewed", proposal: null, completedAt: null },
      playbook: {
        ...bookDecision().playbook!,
        feeNote: "no-fill",
        firstBlocker: null,
      },
    });
    const buy = bookDecision({ at: now - 1000 });
    data.journal = [
      buy,
      bookDecision({
        symbol: "INFY",
        sessionId: "old-session",
        rule: "DO NOT BORROW OLD SESSION",
      }),
      wait,
    ];
    const html = renderJournal(data);
    expect(html.indexOf(">Wait<")).toBeLessThan(
      html.indexOf(">Hypothetical buy<")
    );
    expect(html).toContain("IST");
    expect(html).toContain("2 modeled shares");
    expect(html).toContain("Hypothetical ₹101.25");
    expect(html).toContain(
      "Modeled NSE cash-delivery charges · Hypothetical ₹0.85"
    );
    expect(html).toContain("No fill · no modeled fee");
    expect(html).toContain("Model not reviewed");
    expect(html).toContain("Model agreed");
    expect(html).not.toContain("888.88");
    expect(html).not.toContain("777.77");
    expect(html).not.toContain("999 modeled shares");
    expect(html).not.toContain("DO NOT BORROW OLD SESSION");
    buy.fee = NaN;
    expect(renderJournal(data)).toContain("amount not recorded");
    expect(renderJournal(data)).not.toContain("NaN");
    expect(paperModeledMoney(null)).toBe("Not recorded");
  });

  it.each(["pause", "cutoff"] as const)(
    "retains saved fills and factual %s recap without profit or marks",
    endedBy => {
      const data = bookReceipt();
      data.status = endedBy === "pause" ? "paused" : "expired";
      data.session = null;
      if (endedBy === "pause") data.bookSession!.pausedAt = now;
      else data.bookSession!.expiresAt = now;
      data.bookSummary = {
        endedAt: now,
        endedBy,
        scans: 3,
        waits: 2,
        buys: 1,
        sells: 0,
        topBlocker: { key: "displayedBook", count: 2 },
      };
      const html = renderJournal(data);
      expect(html).toContain("Completed session");
      expect(html).toContain(endedBy === "pause" ? "Paused" : "Session closed");
      expect(html).toContain("Scans");
      expect(html).toContain("Waits");
      expect(html).toContain("Hypothetical buys");
      expect(html).toContain("Hypothetical sells");
      expect(html).toContain("Spread / displayed book (2)");
      expect(html).toContain("Hypothetical ₹101.25");
      expect(renderBook(data)).toContain("Historical saved row · not live");
      expect(renderBook(data)).not.toContain("17.43");
      const cockpit = renderToStaticMarkup(
        createElement(PaperEvidence, {
          receipt: data,
          now,
          selectedSymbol: "TCS",
        })
      );
      expect(cockpit).not.toMatch(
        /realized|unrealized|P&amp;L|marked equity|profit|win rate|forecast/i
      );
      expect(cockpit.indexOf("paper-tape-panel")).toBeLessThan(
        cockpit.indexOf("paper-agent-journal")
      );
      expect(cockpit.indexOf("paper-agent-journal")).toBeLessThan(
        cockpit.indexOf("paper-chart-region")
      );
    }
  );
});
