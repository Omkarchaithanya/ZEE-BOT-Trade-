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
import {
  PAPER_TRADER_BOOK_VERSION,
  TRADER_BOOK_VERSION,
  TRADER_WORKFLOW_STEPS,
} from "../../../shared/traderPlaybook";
import PaperDesk, {
  PaperEntryEquityControl,
  PaperEvidence,
  PaperStatusStrip,
} from "./PaperDesk";
import { PaperAgentBook, PaperAgentJournal } from "./PaperAgentBook";
import ShadowDesk from "./ShadowDesk";
import {
  acceptsPaperReceipt,
  paperBookDecision,
  paperBookJournal,
  paperBookReadingsCurrent,
  paperEntrySymbol,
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
        expect(html).not.toContain("paper-book-checks");
        expect(html).not.toContain("data-paper-workflow-step");
        expect(html).not.toContain("Agent journal");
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
    expect(html).toContain("LEGACY SAVED BOOK");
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
    expect(renderBook(data).match(/paper-check is-unknown/g)).toHaveLength(10);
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
    expect(html).toContain("Policy");
    expect(html).toContain("Unknown · no matched action");
    expect(html.match(/paper-check is-unknown/g)).toHaveLength(10);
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

function workflowReceipt(): PaperReceipt {
  const data = bookReceipt();
  data.bookSession!.entrySymbol = "TCS";
  const row = bookDecision();
  const keys = Object.keys(TRADER_WORKFLOW_STEPS) as Array<
    keyof typeof TRADER_WORKFLOW_STEPS
  >;
  row.playbook = {
    ...row.playbook!,
    version: PAPER_TRADER_BOOK_VERSION,
    workflow: {
      steps: Object.fromEntries(
        keys.map(key => [
          key,
          {
            status:
              key === "cost" ? "block" : key === "watch" ? "unknown" : "pass",
            reason: `Server fixture reason for ${key}`,
          },
        ])
      ) as NonNullable<
        NonNullable<AgentDecision["playbook"]>["workflow"]
      >["steps"],
      invalidationPrice: 98.76,
      costPerShare: 1.23,
    },
  };
  data.decisions = data.journal = [row];
  return data;
}

function sizingReceipt(): PaperReceipt {
  const data = workflowReceipt();
  const row = data.journal[0];
  row.action = "hold";
  row.side = null;
  row.quantity = row.fillPrice = row.fee = null;
  row.playbook!.feeNote = "no-fill";
  row.playbook!.workflow!.sizing = {
    budgetPaise: 45678,
    distancePaise: 234,
    costPerSharePaise: 56,
    shares: 0,
  };
  return data;
}

describe("Phase 1 ten-step server workflow", () => {
  it("keeps the exact numbered server order, reasons and saved three-rule states", () => {
    const data = workflowReceipt();
    const html = renderBook(data);
    const keys = [
      "session",
      "context",
      "scan",
      "setup",
      "invalidation",
      "cost",
      "book",
      "policy",
      "action",
      "watch",
    ];
    expect(html.match(/data-paper-workflow-step=/g)).toHaveLength(10);
    for (let index = 0; index < keys.length; index++) {
      expect(html).toContain(`Server fixture reason for ${keys[index]}`);
      if (index > 0)
        expect(
          html.indexOf(`data-paper-workflow-step="${keys[index]}"`)
        ).toBeGreaterThan(
          html.indexOf(`data-paper-workflow-step="${keys[index - 1]}"`)
        );
    }
    expect(html.match(/paper-check is-pass/g)).toHaveLength(8);
    expect(html.match(/paper-check is-block/g)).toHaveLength(1);
    expect(html.match(/paper-check is-unknown/g)).toHaveLength(1);
    expect(html).toContain("Current qualified row");
    expect(html).toContain("trend: <b>enter</b>");
    expect(html).toContain("breakout: <b>wait</b>");
    expect(html).toContain("reversion: <b>wait</b>");
    expect(html).toContain("Hypothetical ₹98.76");
    expect(html).toContain("Hypothetical ₹1.23");
  });

  it("shows saved zero-share sizing under Policy as a capped candidate, never a wait fill or an extra step", () => {
    const html = renderBook(sizingReceipt());
    expect(html.match(/data-paper-workflow-step=/g)).toHaveLength(10);
    const policy = html
      .split('data-paper-workflow-step="policy"')[1]
      .split("</li>")[0];
    expect(policy).toContain("budget: Hypothetical ₹456.78");
    expect(policy).toContain(
      "invalidation distance / share: Hypothetical ₹2.34"
    );
    expect(policy).toContain("modeled cost / share: Hypothetical ₹0.56");
    expect(policy).toContain(
      "Hypothetical capped candidate size: 0 whole shares"
    );
    expect(policy).toContain("Not guaranteed execution or an actual fill");
    expect(policy).toContain("a Wait remains no fill");
    expect(html).toContain("<strong>Wait</strong>");
    expect(renderBook(workflowReceipt())).not.toContain("Saved sizing");
  });

  it.each([
    "stale",
    "paused",
    "pause-timestamp",
    "historical",
    "different-owner",
    "different-symbol",
  ])("withholds every saved sizing amount for %s", mode => {
    const data = sizingReceipt();
    if (mode === "paused") {
      data.status = "paused";
      data.paper.paused = true;
    }
    if (mode === "pause-timestamp") data.bookSession!.pausedAt = now;
    if (mode === "historical") data.decisions = [];
    const accepted =
      mode === "different-owner" &&
      !acceptsPaperReceipt(data, 12, now, now, 0, false)
        ? undefined
        : data;
    const html = renderToStaticMarkup(
      createElement(PaperAgentBook, {
        receipt: accepted,
        symbol: mode === "different-symbol" ? "INFY" : "TCS",
        now: mode === "stale" ? now + 1000 : now,
      })
    );
    for (const amount of ["₹456.78", "₹2.34", "₹0.56", "0 whole shares"])
      expect(html).not.toContain(amount);
    if (accepted && mode !== "different-symbol") {
      expect(html).toContain("Current reading withheld");
      expect(html).toContain("Server fixture reason for policy");
    }
  });

  it.each([
    "evidence",
    "book",
    "pause",
    "closed",
    "unsaved",
    "different-owner",
    "different-symbol",
    "invalid-values",
  ])(
    "withholds workflow rupees for %s while retaining only saved step reasons",
    mode => {
      const data = workflowReceipt();
      const row = data.journal[0];
      if (mode === "evidence") row.evidenceUntil = now;
      if (mode === "book") row.playbook!.validUntil = now;
      if (mode === "pause") data.bookSession!.pausedAt = now;
      if (mode === "closed") data.marketWindow = false;
      if (mode === "unsaved") data.decisions = [{ ...row, at: now }];
      if (mode === "invalid-values") {
        row.playbook!.workflow!.invalidationPrice = NaN;
        row.playbook!.workflow!.costPerShare = null;
      }
      const accepted =
        mode === "different-owner"
          ? acceptsPaperReceipt(data, 12, now, now, 0, false)
            ? data
            : undefined
          : data;
      const html = renderToStaticMarkup(
        createElement(PaperAgentBook, {
          receipt: accepted,
          symbol: mode === "different-symbol" ? "INFY" : "TCS",
          now,
        })
      );
      expect(html).not.toContain("₹");
      expect(html).not.toContain("NaN");
      if (accepted && mode !== "different-symbol")
        expect(html).toContain("Server fixture reason for invalidation");
    }
  );

  it("uses empty unknown steps for missing workflow, untracked rules or an empty session", () => {
    const data = workflowReceipt();
    data.journal[0].playbook!.workflow = undefined;
    expect(renderBook(data).match(/paper-check is-unknown/g)).toHaveLength(10);
    data.journal[0].playbook!.workflow =
      workflowReceipt().journal[0].playbook!.workflow;
    data.journal[0].ruleset = undefined;
    expect(renderBook(data).match(/paper-check is-unknown/g)).toHaveLength(10);
    expect(renderBook(data)).not.toContain("Server fixture reason");
    data.journal = data.decisions = [];
    expect(renderBook(data).match(/paper-check is-unknown/g)).toHaveLength(10);
    expect(renderBook(data)).not.toContain("₹");
  });

  it("separates inspected equity, explicit next Start selection and saved frozen entry", () => {
    expect(paperEntrySymbol("TCS", null)).toBe("TCS");
    expect(paperEntrySymbol("INFY", null)).toBe("INFY");
    expect(paperEntrySymbol("INFY", "TCS")).toBe("TCS");
    const control = renderToStaticMarkup(
      createElement(PaperEntryEquityControl, {
        inspectedSymbol: "INFY",
        selection: null,
        onSelect: () => {},
      })
    );
    expect(control).toContain("Entry equity · next Start only");
    expect(control).toContain("Use inspected equity (INFY) · default");
    const data = workflowReceipt();
    const html = renderBook(data, now, "INFY");
    expect(html).toContain("Frozen entry equity: <strong>TCS</strong>");
    expect(html).toContain("inspection only");
    expect(data.bookSession!.entrySymbol).toBe("TCS");
    expect(html).not.toContain("Server fixture reason");
  });
});

describe("Phase 3 saved hypothetical journal", () => {
  function paused(data: PaperReceipt) {
    data.status = "paused";
    data.paper.paused = true;
    data.session = null;
    data.decisions = [];
    data.bookSession!.pausedAt = now;
    data.marketWindow = false;
    data.tokenConfigured = false;
    return data;
  }

  it("retains ten ordered saved v2 statuses and reasons after Pause, with explicit saved hypothetical fill and original invalidation", () => {
    const data = paused(workflowReceipt());
    const row = data.journal[0];
    row.playbook!.workflow!.journalInvalidation = {
      price: 95.67,
      basis: "original-filled-entry",
    };
    const html = renderJournal(data);
    expect(html).toContain(
      "<details><summary>Ten saved step results</summary>"
    );
    const keys = Object.keys(TRADER_WORKFLOW_STEPS);
    expect(html.match(/data-paper-journal-step=/g)).toHaveLength(10);
    keys.forEach((key, index) => {
      expect(html).toContain(`Server fixture reason for ${key}`);
      if (index)
        expect(
          html.indexOf(`data-paper-journal-step="${key}"`)
        ).toBeGreaterThan(
          html.indexOf(`data-paper-journal-step="${keys[index - 1]}"`)
        );
    });
    expect(html.match(/paper-check is-pass/g)).toHaveLength(8);
    expect(html.match(/paper-check is-block/g)).toHaveLength(1);
    expect(html.match(/paper-check is-unknown/g)).toHaveLength(1);
    expect(html).toContain("Saved hypothetical fill: 2 modeled shares");
    expect(html).toContain("Hypothetical ₹101.25");
    expect(html).toContain("original filled entry: Hypothetical ₹95.67");
    expect(html).toContain("Hypothetical ₹0.85");
    for (const reading of ["₹98.76", "₹1.23", "17.43", "2.37", "12.79"])
      expect(html).not.toContain(reading);
    expect(html).not.toMatch(/return|profit|win rate|%|unrealized|bid mark/i);
  });

  it.each([0, 7])(
    "keeps a saved %i-share wait candidate separate from a fill after Pause",
    shares => {
      const data = paused(sizingReceipt());
      const row = data.journal[0];
      row.playbook!.workflow!.sizing!.shares = shares;
      row.playbook!.workflow!.journalInvalidation = {
        price: 96.54,
        basis: "candidate",
      };
      // Bad legacy fill-like fields on a Wait must not become fill evidence.
      row.quantity = 999;
      row.fillPrice = 888.88;
      row.fee = 777.77;
      row.equityAfterFill = { sequence: 1, equity: 99999 };
      const html = renderJournal(data);
      expect(html).toContain(
        `Saved hypothetical capped candidate size: ${shares} whole shares`
      );
      expect(html).toContain("Not an actual fill; a Wait remains no fill");
      expect(html).toContain("candidate: Hypothetical ₹96.54");
      expect(html).toContain("No fill · no modeled fee");
      expect(html).not.toContain("Saved hypothetical fill:");
      for (const value of ["999 modeled shares", "888.88", "777.77"])
        expect(html).not.toContain(value);
      expect(paperFillEquity(data.journal)).toEqual([]);
      const cockpit = renderToStaticMarkup(
        createElement(PaperEvidence, { receipt: data, now })
      );
      expect(cockpit).toContain("No hypothetical fills yet");
      expect(cockpit).not.toContain("data-paper-equity-sequence");
    }
  );

  it.each([
    undefined,
    null,
    { price: NaN, basis: "candidate" as const },
    { price: 0, basis: "candidate" as const },
  ])(
    "does not substitute a current workflow price when the explicit journal level is missing or invalid: %s",
    level => {
      const data = paused(workflowReceipt());
      data.journal[0].playbook!.workflow!.journalInvalidation = level;
      const html = renderJournal(data);
      expect(html).toContain("Saved invalidation: Not recorded");
      expect(html).not.toContain("₹98.76");
      expect(html).not.toContain("NaN");
    }
  );

  it("shows legacy saved statuses only, without inventing ten-step reasons or numeric levels", () => {
    const data = paused(bookReceipt());
    const html = renderJournal(data);
    expect(html).toContain("Legacy saved check statuses");
    expect(html.match(/paper-check is-pass/g)).toHaveLength(8);
    expect(html).toContain("Selected v2 rule");
    expect(html).toContain("Saved invalidation: Not recorded");
    expect(html).not.toContain("data-paper-journal-step");
    expect(html).not.toContain("Server fixture reason");
    expect(html).not.toContain("candidate size");
    for (const reading of ["17.43", "2.37", "12.79"])
      expect(html).not.toContain(reading);
  });

  it("leaves unknown v2 steps and invalidation unrecorded for missing workflow or untracked rules", () => {
    for (const mode of ["missing-workflow", "untracked-rules"] as const) {
      const data = workflowReceipt();
      if (mode === "missing-workflow")
        data.journal[0].playbook!.workflow = undefined;
      else data.journal[0].ruleset = undefined;
      const html = renderJournal(data);
      expect(html.match(/paper-check is-unknown/g)).toHaveLength(10);
      expect(html).toContain("No server step recorded");
      expect(html).toContain("Saved invalidation: Not recorded");
      expect(html).not.toContain("Server fixture reason");
    }
  });

  it("renders an empty saved session and a zero-scan counts-only recap with no fabricated fills", () => {
    const data = paused(workflowReceipt());
    data.journal = [];
    data.bookSummary = {
      endedAt: now,
      endedBy: "pause",
      scans: 0,
      waits: 0,
      buys: 0,
      sells: 0,
      topBlocker: null,
    };
    const html = renderJournal(data);
    expect(html).toContain("No saved Agent journal for the latest session");
    expect(html).toContain("No scans ran in this session.");
    expect(html).toContain("Most frequent first entry blocker: None recorded");
    expect(html).toContain("<dt>Scans</dt><dd>0</dd>");
    expect(html).toContain("<dt>Hypothetical buys</dt><dd>0</dd>");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("₹");
    expect(html).not.toMatch(/return|profit|win rate|%/i);
    const noReceipt = renderToStaticMarkup(createElement(PaperAgentJournal));
    expect(noReceipt).toContain("No saved Agent journal");
    expect(noReceipt).not.toContain("Completed session");
    expect(noReceipt).not.toContain("data-paper-journal-step");
    expect(noReceipt).not.toContain("₹");
  });

  it("labels the new-session recap entry blocker, retaining counts without percentages", () => {
    const data = paused(workflowReceipt());
    data.bookSummary = {
      endedAt: now,
      endedBy: "pause",
      scans: 2,
      waits: 1,
      buys: 1,
      sells: 0,
      topBlocker: { key: "cost", count: 1 },
    };
    const html = renderJournal(data);
    expect(html).toContain("Most frequent first entry blocker: Cost (1)");
    expect(html).not.toContain("No scans ran");
    expect(html).not.toMatch(/return|profit|win rate|%/i);
  });
});

describe("Phase 3 saved fee provenance and candidate validation", () => {
  it("renders the saved cash-cost schedule, review fence, DP note and hypothetical amount without importing current costs", () => {
    const data = workflowReceipt();
    data.bookSession!.pausedAt = now;
    data.journal[0].playbook!.cashCost = {
      version: "fixture-cash-cost/1",
      effectiveFrom: "2026-01-01",
      reviewedOn: "2026-02-02",
      afterReview: true,
      dpCharged: true,
    };
    const html = renderJournal(data);
    expect(html).toContain("fixture-cash-cost/1");
    expect(html).toContain("schedule from 2026-01-01, reviewed 2026-02-02");
    expect(html).toContain("frozen estimate");
    expect(html).toContain("DP included");
    expect(html).toContain("Hypothetical ₹0.85");
    data.journal[0].playbook!.cashCost!.dpCharged = false;
    expect(renderJournal(data)).toContain("no DP on this fill");
  });

  it.each([NaN, Infinity, -1, 0.5])(
    "does not display malformed saved candidate shares %s",
    shares => {
      const data = sizingReceipt();
      data.journal[0].playbook!.workflow!.sizing!.shares = shares;
      const html = renderJournal(data);
      expect(html).not.toContain("candidate size:");
      expect(html).not.toContain("NaN");
      expect(html).not.toContain("Infinity");
      expect(html).not.toContain("Saved hypothetical fill:");
      expect(html).toContain("No fill · no modeled fee");
    }
  );
});
