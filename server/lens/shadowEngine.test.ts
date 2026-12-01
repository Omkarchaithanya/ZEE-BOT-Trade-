import { describe, expect, it } from "vitest";
import { AGENT_UNIVERSE } from "../../shared/lensAgent";
import { DISCLOSURE_LIMITS } from "../../shared/lensDisclosures";
import type { Quote } from "../../shared/lensMarket";
import {
  SHADOW_HEARTBEAT_MS,
  SHADOW_INTENT_TIMEOUT_MS,
  SHADOW_WIND_DOWN_MS,
  type ShadowRun,
} from "../../shared/lensShadow";
import {
  canonical,
  closeShadow,
  initializeShadow,
  replayShadow,
  SHADOW_VERSIONS,
  stepShadow,
  type ShadowFrame,
  type ShadowInput,
} from "./shadowEngine";
import { cashChargeEstimate } from "./cashCosts";
import { evaluatePaperOrder, createPaperFixture } from "./paper";

// Clock/price fixtures only. The UI and runtime never use these values as data.
const barClose = Date.parse("2026-12-01T10:00:00+05:30");
const first = barClose + 2_000;
export const SYMBOL = AGENT_UNIVERSE[0].symbol;
const basisRun: ShadowRun = {
  id: "run-test-only",
  strategy: "trend",
  state: "running",
  reason: null,
  startedAt: barClose - 2_000,
  expiresAt: barClose + 60 * 60_000,
  endedAt: null,
  lastFrameAt: null,
  sequence: 0,
  ...SHADOW_VERSIONS,
};
const emptyFilings: ShadowInput["disclosures"] = {
  status: "not-configured",
  fetchedAt: null,
  validUntil: null,
  attemptedAt: null,
  items: [],
};

function quote(at: number, symbol = SYMBOL, ask = 100, quantity = 1000): Quote {
  return {
    symbol,
    state: "live",
    price: ask,
    previousClose: null,
    exchangeAt: at - 300,
    providerAt: at - 200,
    receivedAt: at - 100,
    volume: null,
    depth: [{ bid: ask - 0.05, ask, askQty: quantity, bidQty: quantity }],
    spreadBps: 5,
  };
}
function input(
  at: number,
  changes: {
    q?: Quote | null;
    epoch?: string;
    status?: "enter" | "wait" | "exit";
    disclosures?: ShadowInput["disclosures"];
    bar?: boolean;
  } = {}
): ShadowInput {
  const {
    q = quote(at),
    epoch = "epoch-normal",
    status = "enter",
    disclosures = emptyFilings,
    bar = true,
  } = changes;
  return {
    at,
    disclosures,
    observations: AGENT_UNIVERSE.map(({ symbol, key }) => ({
      symbol,
      instrumentKey: key,
      marketState: q && symbol === SYMBOL ? q.state : "disconnected",
      streamEpoch: symbol === SYMBOL ? epoch : null,
      quote: symbol === SYMBOL ? q : null,
      signal: {
        strategy: "trend",
        status: symbol === SYMBOL ? status : "unavailable",
        rule: "Fixture rule",
        reason: "Fixture state",
        asOf: symbol === SYMBOL && bar ? barClose : null,
      },
      meanRangeBps: symbol === SYMBOL ? 50 : null,
      confirmedAt: symbol === SYMBOL ? barClose + 500 : null,
      contiguousBars: symbol === SYMBOL ? 22 : 0,
      indicators: null,
      completedBar:
        symbol === SYMBOL && bar
          ? {
              startAt: barClose - 60_000,
              availableAt: barClose + 600,
              open: 100,
              high: 101,
              low: 99,
              close: 100,
              volume: null,
            }
          : null,
    })),
  };
}
function filing(at: number, recent: boolean): ShadowInput["disclosures"] {
  const fetchedAt = at - 800;
  return {
    status: "available",
    fetchedAt,
    validUntil: fetchedAt + DISCLOSURE_LIMITS.validMs,
    attemptedAt: at - 900,
    items: recent
      ? [
          {
            id: "filing-key-fixture",
            revisionId: "revision-key-fixture",
            symbol: SYMBOL,
            publishedAt: at - 15_000,
            firstSeenAt: fetchedAt,
            revisionFirstSeenAt: fetchedAt,
          },
        ]
      : [],
  };
}
const framesOf = async function* (...frames: ShadowFrame[]) {
  yield* frames;
};
const completed = (frames: ShadowFrame[]) =>
  closeShadow(
    {
      ...basisRun,
      sequence: frames.length,
      lastFrameAt: frames.at(-1)?.input.at ?? null,
    },
    first + 60_000,
    "owner"
  );

describe("live-input shadow model (deterministic unit fixtures)", () => {
  it("records the two proposed intents from the same input without mutating either cash ledger", () => {
    const data = input(first, { disclosures: filing(first, false) });
    const start = initializeShadow(basisRun);
    const { frame, progress } = stepShadow(start, data);
    expect(frame.output.receipt).toMatchObject({
      qualifiedBars: 1,
      qualifiedBooks: 1,
      candidates: 2,
      modeledFills: 0,
    });
    expect(frame.output.intents).toHaveLength(2);
    expect(frame.output.intents.map(i => i.mode)).toEqual([
      "market-only",
      "guarded",
    ]);
    expect(frame.output.intents[0].priceBound).toBeGreaterThan(100);
    expect(frame.output.symbols[0]).toMatchObject({
      marketOnly: { action: "intent" },
      guarded: { action: "intent" },
    });
    expect(progress.paths.map(path => path.agent.book.cashPaise)).toEqual([
      10_000_000, 10_000_000,
    ]);
    expect(progress.report.paper.map(path => path.workingIntents)).toEqual([
      1, 1,
    ]);
    expect(start.report.scans).toBe(0);
  });

  it("waits for a strictly later receipt and never treats repeated signal receipts as new intents", () => {
    const planned = stepShadow(initializeShadow(basisRun), input(first));
    const repeat = stepShadow(
      planned.progress,
      input(first + 4_000, { q: quote(first) })
    );
    expect(repeat.frame.output.fills).toEqual([]);
    expect(repeat.frame.output.intents).toEqual([]);
    expect(repeat.frame.output.symbols[0].marketOnly).toMatchObject({
      stage: "cadence",
      at: first + 4_000,
    });
    const freshButBeforeIntent = quote(first + 8_000);
    freshButBeforeIntent.exchangeAt = first - 3;
    freshButBeforeIntent.providerAt = first - 2;
    freshButBeforeIntent.receivedAt = first + 5_000;
    const tooEarly = stepShadow(
      repeat.progress,
      input(first + 8_000, { q: freshButBeforeIntent })
    );
    expect(tooEarly.frame.output.fills).toEqual([]);
    expect(tooEarly.progress.paths[0].working?.at).toBe(first);
  });

  it("models only a later available slice, including exact dated charges, and drops the unfilled remainder", () => {
    const plan = stepShadow(initializeShadow(basisRun), input(first));
    const at = first + 4_000;
    const sampled = stepShadow(
      plan.progress,
      input(at, { q: quote(at, SYMBOL, 100, 30) })
    );
    const [fill] = sampled.frame.output.fills;
    expect(fill).toMatchObject({
      mode: "market-only",
      outcome: "partial",
      at,
      intentAt: first,
      shares: 3,
      side: "buy",
    });
    const fees = cashChargeEstimate(
      Math.round(fill.price! * 100) * 3,
      "buy",
      "delivery",
      at
    )!;
    expect(fill.fee).toBe(fees.totalPaise / 100);
    expect(fill.charges).toEqual(fees);
    expect(fill.spreadCost).toBeGreaterThan(0);
    expect(fill.slippageCost).toBeGreaterThan(0);
    expect(sampled.progress.paths[0]).toMatchObject({
      working: null,
      partials: 1,
      agent: { book: { positions: { [SYMBOL]: { quantity: 3 } } } },
    });
    expect(sampled.progress.report.paper[0].turnover).toBeCloseTo(
      fill.price! * 3
    );
    expect(sampled.progress.paths[1].agent.book.positions).toEqual({});
  });

  it("waits out an adverse price bound rather than assuming a fill and releases the virtual intent at expiry", () => {
    const plan = stepShadow(initializeShadow(basisRun), input(first));
    const at = first + 4_000;
    const moved = stepShadow(
      plan.progress,
      input(at, { q: quote(at, SYMBOL, 101) })
    );
    expect(moved.frame.output.fills).toHaveLength(0);
    const timeout = stepShadow(
      moved.progress,
      input(first + SHADOW_INTENT_TIMEOUT_MS)
    );
    expect(timeout.frame.output.fills).toEqual([
      expect.objectContaining({
        outcome: "missed",
        shares: 0,
        charges: null,
        intentAt: first,
      }),
    ]);
    expect(timeout.progress.paths[0].working).toBeNull();
    expect(timeout.progress.paths[0].agent.book.cashPaise).toBe(10_000_000);
  });

  it("uses the first available completed bar and withholds a quote from an unknown epoch", () => {
    const pending = input(first);
    pending.observations[0].completedBar!.availableAt = first + 1;
    const a = stepShadow(initializeShadow(basisRun), pending);
    expect(a.frame.output.receipt).toMatchObject({
      qualifiedBars: 0,
      candidates: 0,
    });
    const noEpoch = input(first);
    noEpoch.observations[0].streamEpoch = null;
    const b = stepShadow(initializeShadow(basisRun), noEpoch);
    expect(b.frame.output.receipt).toMatchObject({
      qualifiedBooks: 0,
      candidates: 0,
    });
  });

  it("registers sampled gaps and blocks crossing an observed phase or stream reset", () => {
    const plan = stepShadow(initializeShadow(basisRun), input(first));
    const at = first + 11_000;
    const next = stepShadow(plan.progress, input(at, { epoch: "new-epoch" }));
    expect(next.frame.output.fills[0]).toMatchObject({
      outcome: "missed",
      shares: 0,
    });
    expect(next.progress.report).toMatchObject({
      maxScanGapMs: 11_000,
      lateScans: 1,
      quoteAgeP95Ms: 500,
      receiptToScanP95Ms: 250,
    });
    expect(next.progress.report.coverage[0].discontinuities).toBe(1);
    expect(() =>
      stepShadow(plan.progress, input(first + SHADOW_HEARTBEAT_MS))
    ).toThrow(/time or scope/);
    expect(() => stepShadow(plan.progress, input(first))).toThrow(
      /time or scope/
    );
  });

  it("withholds portfolio marks when held risk cannot be priced, without rewriting past receipts", () => {
    const plan = stepShadow(initializeShadow(basisRun), input(first));
    const filled = stepShadow(plan.progress, input(first + 4_000));
    const lost = stepShadow(
      filled.progress,
      input(first + 8_000, { q: null, bar: false })
    );
    expect(lost.progress.report.paper[0]).toMatchObject({
      markedPnl: null,
      unpricedScans: 1,
      openPositions: [{ symbol: SYMBOL, mark: null }],
    });
    expect(filled.progress.report.paper[0].markedPnl).not.toBeNull();
  });

  it("separates the source-absence veto from actual recent filings and rechecks filing eligibility before settlement", () => {
    const notConfigured = stepShadow(initializeShadow(basisRun), input(first));
    expect(notConfigured.progress.report).toMatchObject({
      pairedGuardBlocks: 1,
      pairedSourceBlocks: 1,
      pairedRecentFilingBlocks: 0,
    });
    const recent = stepShadow(
      initializeShadow(basisRun),
      input(first, { disclosures: filing(first, true) })
    );
    expect(recent.progress.report).toMatchObject({
      pairedGuardBlocks: 1,
      pairedSourceBlocks: 0,
      pairedRecentFilingBlocks: 1,
    });
    expect(recent.progress.paths[0].working?.pairedFiling).toBe(true);
    const plan = stepShadow(
      initializeShadow(basisRun),
      input(first, { disclosures: filing(first, false) })
    );
    const later = stepShadow(
      plan.progress,
      input(first + 4_000, { disclosures: filing(first + 4_000, true) })
    );
    expect(later.frame.output.fills).toContainEqual(
      expect.objectContaining({
        mode: "guarded",
        outcome: "missed",
        reason: expect.stringContaining("filing policy"),
      })
    );
  });

  it.each([
    [106, "pairedModeledWinsMissed"],
    [96, "pairedModeledLossesAvoided"],
  ] as const)(
    "counts matched veto outcomes only after a complete later virtual exit at %s",
    (exitPrice, metric) => {
      const planned = stepShadow(
        initializeShadow(basisRun),
        input(first, { disclosures: filing(first, true) })
      );
      let settled = stepShadow(planned.progress, input(first + 4_000));
      expect(settled.progress.report[metric]).toBe(0);
      for (let offset = 8_000; offset <= 60_000; offset += 4_000)
        settled = stepShadow(
          settled.progress,
          input(first + offset, { q: quote(first + offset, SYMBOL, exitPrice) })
        );
      expect(settled.frame.output.intents.map(i => i.side)).toContain("sell");
      const final = stepShadow(
        settled.progress,
        input(first + 64_000, { q: quote(first + 64_000, SYMBOL, exitPrice) })
      );
      expect(final.frame.output.fills).toContainEqual(
        expect.objectContaining({
          mode: "market-only",
          side: "sell",
          outcome: "modeled",
        })
      );
      expect(final.progress.report[metric]).toBe(1);
      expect(final.progress.report.pairedNetCounterfactual).toBe(
        final.progress.report.paper[0].realizedPnl
      );
    }
  );

  it("prevents an in-flight buy from settling after wind-down begins and never forces liquidation on close", () => {
    const run = { ...basisRun, expiresAt: first + SHADOW_WIND_DOWN_MS + 2000 };
    const plan = stepShadow(initializeShadow(run), input(first));
    const later = stepShadow(plan.progress, input(first + 4000));
    expect(later.frame.output.fills[0]).toMatchObject({
      outcome: "missed",
      shares: 0,
    });
    expect(closeShadow(run, first + 4000, "owner")).toMatchObject({
      state: "stopped",
      reason: "owner",
    });
  });

  it("checks output, frame order, inputs, final summary and supported versions on replay", async () => {
    const plan = stepShadow(initializeShadow(basisRun), input(first));
    const fill = stepShadow(plan.progress, input(first + 4_000));
    const copies = [plan.frame, fill.frame].map(
      frame => JSON.parse(canonical(frame)) as ShadowFrame
    );
    const run = completed(copies);
    expect(
      await replayShadow(run, framesOf(...copies), fill.progress)
    ).toMatchObject({
      status: "match",
      checkedFrames: 2,
      digest: fill.progress.previousDigest,
    });
    const changed = structuredClone(copies[0]);
    changed.input.observations[0].quote!.volume = 1;
    expect(await replayShadow(run, framesOf(changed, copies[1]))).toMatchObject(
      { status: "mismatch", firstMismatch: 1 }
    );
    expect(await replayShadow(run, framesOf(copies[1]))).toMatchObject({
      status: "mismatch",
      firstMismatch: 1,
    });
    expect(await replayShadow(run, framesOf(copies[0]))).toMatchObject({
      status: "mismatch",
      firstMismatch: 2,
    });
    expect(
      await replayShadow(run, framesOf(...copies), {
        ...fill.progress,
        previousDigest: "incorrect",
      })
    ).toMatchObject({
      status: "mismatch",
      checkedFrames: 2,
      firstMismatch: null,
    });
    expect(
      await replayShadow({ ...run, riskVersion: "other" }, framesOf())
    ).toMatchObject({ status: "unsupported-version" });
    expect(await replayShadow(completed([]), framesOf())).toMatchObject({
      status: "no-evidence",
    });
  });
});

describe("shadow-only risk profile", () => {
  it("blocks new risk after the turnover budget while preserving the original profile", () => {
    const original = createPaperFixture(first);
    const ticket = {
      symbol: SYMBOL,
      side: "buy",
      quantity: 5,
      requestId: "fixture",
    } as const;
    expect(
      evaluatePaperOrder(original, ticket, () => quote(first), first).event
        .outcome
    ).toBe("filled");
    expect(
      evaluatePaperOrder(
        original,
        ticket,
        () => quote(first),
        first,
        undefined,
        { turnoverPaise: 10_000_000, chargeDp: true }
      ).event.reason
    ).toMatch(/turnover cap/);
  });
  it("blocks bank concentration and aggregate open risk without modifying the supplied book", () => {
    const original = createPaperFixture(first);
    original.cashPaise -= 1_480_000;
    original.positions.ICICIBANK = { quantity: 148, costBasisPaise: 1_480_000 };
    const policy = { turnoverPaise: 0, chargeDp: true };
    const bank = evaluatePaperOrder(
      original,
      { symbol: "SBIN", side: "buy", quantity: 12, requestId: "fixture" },
      symbol => quote(first, symbol),
      first,
      undefined,
      policy
    );
    expect(bank.event.reason).toMatch(/aggregate bank exposure/);
    original.positions = { INFY: { quantity: 300, costBasisPaise: 3_030_000 } };
    original.cashPaise = 6_970_000;
    const many = evaluatePaperOrder(
      original,
      { symbol: SYMBOL, side: "buy", quantity: 45, requestId: "fixture" },
      symbol => quote(first, symbol),
      first,
      undefined,
      policy
    );
    expect(many.event.reason).toMatch(/aggregate modeled loss budget/);
    expect(Object.keys(original.positions)).toEqual(["INFY"]);
  });
  it("rejects a new buy whose stressed loss exceeds the remaining daily allowance", () => {
    const original = createPaperFixture(first);
    original.cashPaise = 9_809_000;
    original.dayBaselinePaise = 10_000_000;
    const ticket = {
      symbol: SYMBOL,
      side: "buy",
      quantity: 45,
      requestId: "fixture",
    } as const;
    const legacy = evaluatePaperOrder(
      original,
      ticket,
      () => quote(first),
      first
    );
    expect(legacy.event.outcome).toBe("filled");
    const shadow = evaluatePaperOrder(
      original,
      ticket,
      () => quote(first),
      first,
      undefined,
      { turnoverPaise: 0, chargeDp: true }
    );
    expect(shadow.event.reason).toMatch(/headroom above the daily loss cutoff/);
    expect(shadow.state.dayLocked).toBe(false);
    expect(shadow.state.cashPaise).toBe(original.cashPaise);
  });
});
