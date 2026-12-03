import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AGENT_LIMITS,
  AGENT_UNIVERSE,
  type AgentDecision,
} from "@shared/lensAgent";
import PaperDesk, { PaperEvidence } from "./PaperDesk";
import ShadowDesk from "./ShadowDesk";
import {
  acceptsPaperReceipt,
  paperHasActivity,
  paperMarksCurrent,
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
    expect(html).toContain("Mark withheld");
    expect(html).toContain("Withheld · stale or missing");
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
        proposal: {
          stance: "long",
          preferredRule: "trend",
          abstain: false,
          reason: "Fixture cited evidence.",
          citations: ["ruleStatus"],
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
    expect(html).toContain("Packet fields: ruleStatus");
    expect(html).not.toContain("recorded fill");
    expect(html).not.toContain("₹");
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
