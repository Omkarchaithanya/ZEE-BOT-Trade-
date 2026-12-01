import { describe, expect, it, vi } from "vitest";
vi.mock("../db", () => ({ getDb: vi.fn(async () => null) }));
import {
  createPaperFixture,
  evaluatePaperOrder,
  evaluatePaperOverview,
  paperDayKey,
  PAPER_LIMITS,
  submitPaper,
  validatePaperQuote,
  type PaperOrderInput,
  type Quote,
} from "./paper";
const now = Date.parse("2026-12-01T06:00:00Z");
const order = (overrides: Partial<PaperOrderInput> = {}): PaperOrderInput => ({
  symbol: "RELIANCE",
  side: "buy",
  quantity: 10,
  requestId: "request-0001",
  ...overrides,
});
const quote = (overrides: Partial<Quote> = {}): Quote => ({
  symbol: "RELIANCE",
  state: "live",
  price: 100,
  previousClose: 99,
  exchangeAt: now - 1000,
  providerAt: now - 800,
  receivedAt: now - 500,
  volume: 100000,
  depth: [{ bid: 99.9, bidQty: 10000, ask: 100, askQty: 10000 }],
  spreadBps: 10.01,
  ...overrides,
});
const run = (
  state = createPaperFixture(now),
  input = order(),
  q: Quote | undefined = quote()
) =>
  evaluatePaperOrder(
    state,
    input,
    symbol => (q?.symbol === symbol ? q : undefined),
    now
  );

describe("paper quote fail-closed", () => {
  it("accepts fresh matching live two-sided books", () =>
    expect(validatePaperQuote("RELIANCE", quote(), now)).toBeNull());
  it.each([
    ["missing", undefined],
    ["mismatch", quote({ symbol: "TCS" })],
    ["not live", quote({ state: "stale" })],
    ["trade stale", quote({ exchangeAt: now - 15000 })],
    ["provider stale", quote({ providerAt: now - 15000 })],
    ["receive stale", quote({ receivedAt: now - 15000 })],
    ["future", quote({ providerAt: now + 1 })],
    ["missing time", quote({ exchangeAt: null })],
    ["book missing", quote({ depth: null as unknown as Quote["depth"] })],
    ["empty book", quote({ depth: [] })],
    [
      "one-sided",
      quote({ depth: [{ bid: null, bidQty: 1, ask: 100, askQty: 1 }] }),
    ],
    [
      "zero size",
      quote({ depth: [{ bid: 99.9, bidQty: 0, ask: 100, askQty: 1 }] }),
    ],
    [
      "negative size",
      quote({ depth: [{ bid: 99.9, bidQty: 1, ask: 100, askQty: -1 }] }),
    ],
    [
      "crossed",
      quote({ depth: [{ bid: 101, bidQty: 1, ask: 100, askQty: 1 }] }),
    ],
    [
      "locked",
      quote({ depth: [{ bid: 100, bidQty: 1, ask: 100, askQty: 1 }] }),
    ],
    [
      "wide computed spread",
      quote({
        depth: [{ bid: 99, bidQty: 1, ask: 100, askQty: 1 }],
        spreadBps: 1,
      }),
    ],
    ["wide reported spread", quote({ spreadBps: 35 })],
    ["unknown spread", quote({ spreadBps: null })],
    ["NaN", quote({ depth: [{ bid: NaN, bidQty: 1, ask: 100, askQty: 1 }] })],
  ])("blocks %s", (_name, q) => {
    expect(
      evaluatePaperOrder(
        createPaperFixture(now),
        order(),
        () => q as Quote | undefined,
        now
      ).event.outcome
    ).toBe("blocked");
  });
});

describe("paper safety caps", () => {
  it("has no broker path and fails if persistent DB is unavailable", async () => {
    await expect(submitPaper(1, order(), () => quote(), now)).rejects.toThrow(
      "database unavailable"
    );
  });
  it("rejects invalid owner/request IDs before persistence", async () => {
    await expect(submitPaper(0, order(), () => quote(), now)).rejects.toThrow(
      "owner"
    );
    await expect(
      submitPaper(1, order({ requestId: "x" }), () => quote(), now)
    ).rejects.toThrow("Invalid");
  });
  it.each([
    "NIFTY",
    "NIFTY50",
    "BANKNIFTY",
    "NSE_INDEX|Nifty 50",
    "UNKNOWN",
    "RELIANCE-FUT",
  ])("never fills %s", symbol => {
    expect(
      run(undefined, order({ symbol }), quote({ symbol })).event.reason
    ).toMatch(/indexes disabled/);
  });
  it("blocks buys and exits while paused", () => {
    const state = run().state;
    state.paused = true;
    expect(run(state).event.reason).toMatch(/paused/);
    expect(run(state, order({ side: "sell" })).event.reason).toMatch(/paused/);
  });
  it.each([0, -1, 1.5, NaN, Infinity, 1_000_000_001])(
    "rejects quantity %s",
    quantity => {
      expect(run(undefined, order({ quantity })).event.outcome).toBe("blocked");
    }
  );
  it("does not mutate fixtures", () => {
    const state = createPaperFixture(now);
    run(state);
    expect(state).toEqual(createPaperFixture(now));
  });
  it("blocks shorts and overselling", () => {
    expect(run(undefined, order({ side: "sell" })).event.reason).toMatch(
      /short selling/
    );
    expect(
      run(run().state, order({ side: "sell", quantity: 11 })).event.reason
    ).toMatch(/Insufficient shares/);
  });
  it("caps displayed side participation for both sides", () => {
    const thin = quote({
      depth: [{ bid: 99.9, bidQty: 50, ask: 100, askQty: 50 }],
    });
    expect(run(undefined, order(), thin).event.reason).toMatch(/10%/);
    expect(
      run(run().state, order({ side: "sell" }), thin).event.reason
    ).toMatch(/10%/);
    expect(run(undefined, order({ quantity: 5 }), thin).event.outcome).toBe(
      "filled"
    );
  });
  it("enforces 20% per symbol and conservatively includes costs", () => {
    expect(run(undefined, order({ quantity: 200 })).event.reason).toMatch(
      /20%/
    );
    expect(run(undefined, order({ quantity: 199 })).event.outcome).toBe(
      "filled"
    );
  });
  it("enforces aggregate 50% gross across symbols", () => {
    const feed = (symbol: string) => quote({ symbol });
    let state = createPaperFixture(now);
    for (const symbol of ["RELIANCE", "TCS"])
      state = evaluatePaperOrder(
        state,
        order({ symbol, quantity: 190 }),
        feed,
        now
      ).state;
    expect(
      evaluatePaperOrder(
        state,
        order({ symbol: "INFY", quantity: 130 }),
        feed,
        now
      ).event.reason
    ).toMatch(/50%/);
  });
  it("checks available cash independently", () => {
    const state = createPaperFixture(now);
    state.cashPaise = 100;
    expect(run(state).event.reason).toMatch(/cash/);
  });
  it("blocks added exposure when another held position has no fresh mark, but permits fresh exits", () => {
    const state = run().state;
    expect(
      run(state, order({ symbol: "TCS" }), quote({ symbol: "TCS" })).event
        .reason
    ).toMatch(/Unknown position marks/);
    state.positions.TCS = { quantity: 1, costBasisPaise: 10_000 };
    expect(run(state, order({ side: "sell", quantity: 1 })).event.outcome).toBe(
      "filled"
    );
  });
  it("keeps accepted modeled order risk below 0.5% equity", () => {
    const result = run(undefined, order({ quantity: 199 }));
    const notional = Math.round(result.event.price! * 100) * 199;
    const risk =
      Math.ceil(
        (notional *
          (PAPER_LIMITS.referenceStopDistanceBps +
            PAPER_LIMITS.adverseSlippageBps)) /
          10000
      ) +
      2 * Math.round(result.event.fee! * 100);
    const equity = result.state.cashPaise + Math.floor(99.9 * 100) * 199;
    expect(risk).toBeLessThanOrEqual(Math.floor(equity * 0.005));
  });
  it("blocks modeled risk independently when conservative paise fees exceed the risk budget", () => {
    const state = createPaperFixture(now);
    state.cashPaise = 300;
    const tiny = quote({
      depth: [{ bid: 0.04, bidQty: 10000, ask: 0.04001, askQty: 10000 }],
      spreadBps: 2.5,
    });
    expect(run(state, order({ quantity: 1 }), tiny).event.reason).toMatch(
      /modeled order-risk/
    );
  });
  it("snapshots quote once even when the feed changes on each read", () => {
    let calls = 0;
    const result = evaluatePaperOrder(
      run().state,
      order(),
      () => {
        calls++;
        return calls === 1 ? quote() : quote({ state: "stale" });
      },
      now
    );
    expect(result.event.outcome).toBe("filled");
    expect(calls).toBe(1);
  });
});

describe("integer paise fees, fills and P&L", () => {
  it("reports public rupee equity using bid marks, fee-inclusive average and exact unrealized P&L", () => {
    const bought = run();
    const { overview } = evaluatePaperOverview(
      bought.state,
      () => quote(),
      now,
      [bought.event]
    );
    expect(overview).toMatchObject({
      valuedAt: now,
      cash: 98997.99,
      initialCapital: 100000,
      equity: 99996.99,
      realized: 0,
      unrealized: -3.01,
      dayLocked: false,
    });
    expect(overview.positions[0]).toEqual({
      symbol: "RELIANCE",
      quantity: 10,
      avgPrice: 100.201,
      mark: 99.9,
      markValidUntil: now + 14_000,
      unrealized: -3.01,
    });
    expect(overview.events).toEqual([bought.event]);
  });
  it("shows unknown equity/P&L instead of inventing marks, without mutating state", () => {
    const state = run().state;
    const original = structuredClone(state);
    const { overview } = evaluatePaperOverview(state, () => undefined, now);
    expect(overview).toMatchObject({
      equity: null,
      unrealized: null,
      dayLossPct: null,
    });
    expect(overview.positions[0]).toMatchObject({
      mark: null,
      markValidUntil: null,
      unrealized: null,
    });
    expect(state).toEqual(original);
  });
  it("an overview observation can latch the daily cutoff without an order", () => {
    const state = createPaperFixture(now);
    state.cashPaise = 9_800_000;
    state.dayBaselinePaise = 10_000_000;
    const result = evaluatePaperOverview(state, () => undefined, now);
    expect(result.overview).toMatchObject({ dayLocked: true, dayLossPct: 2 });
    expect(result.state.dayLocked).toBe(true);
    expect(state.dayLocked).toBe(false);
  });
  it("applies adverse 5bps per side and ceil 15bps fee, including both in net P&L", () => {
    const bought = run();
    expect(bought.event).toMatchObject({
      outcome: "filled",
      price: 100.05,
      fee: 1.51,
      quoteAt: now - 1000,
    });
    expect(bought.state.cashPaise).toBe(9_899_799);
    expect(bought.state.positions.RELIANCE.costBasisPaise).toBe(100_201);
    const sold = run(bought.state, order({ side: "sell" }));
    expect(sold.event).toMatchObject({
      outcome: "filled",
      price: 99.85,
      fee: 1.5,
    });
    expect(sold.state.realizedPaise).toBe(-501);
    expect(sold.state.cashPaise).toBe(PAPER_LIMITS.initialCapitalPaise - 501);
    expect(sold.state.positions).toEqual({});
  });
  it("allocates fractional basis conservatively and preserves total through partial exits", () => {
    const bought = run().state;
    const partial = run(bought, order({ side: "sell", quantity: 3 }));
    expect(partial.state.positions.RELIANCE.costBasisPaise).toBe(
      100_201 - Math.ceil((100_201 * 3) / 10)
    );
    const final = run(partial.state, order({ side: "sell", quantity: 7 }));
    expect(final.state.positions).toEqual({});
    expect(final.state.cashPaise - PAPER_LIMITS.initialCapitalPaise).toBe(
      final.state.realizedPaise
    );
    expect(Number.isInteger(final.state.realizedPaise)).toBe(true);
  });
});

describe("IST daily loss observation and persistent latch", () => {
  it("uses the first fully priced observation as daily baseline", () => {
    const bought = run();
    expect(bought.state.dayBaselinePaise).toBe(
      PAPER_LIMITS.initialCapitalPaise
    );
    const state = bought.state;
    state.dayKey = "2026-11-30";
    const stale = run(state, order(), quote({ state: "stale" }));
    expect(stale.state.dayBaselinePaise).toBeNull();
    expect(stale.state.dayKey).toBe("2026-12-01");
  });
  it("latches observed loss, stays locked on recovery, permits only fresh exits", () => {
    const state = run(undefined, order({ quantity: 190 })).state;
    const loss = quote({
      price: 80,
      depth: [{ bid: 79.9, bidQty: 10000, ask: 80, askQty: 10000 }],
      spreadBps: 12.51,
    });
    const blocked = run(state, order({ quantity: 1 }), loss);
    expect(blocked.state.dayLocked).toBe(true);
    expect(blocked.event.reason).toMatch(/Daily loss/);
    expect(run(blocked.state).event.reason).toMatch(/Daily loss/);
    expect(
      run(
        blocked.state,
        order({ side: "sell", quantity: 1 }),
        quote({ state: "stale" })
      ).event.outcome
    ).toBe("blocked");
    expect(
      run(blocked.state, order({ side: "sell", quantity: 1 })).event.outcome
    ).toBe("filled");
  });
  it("latches at exactly 2%, including on a blocked request", () => {
    const state = createPaperFixture(now);
    state.dayBaselinePaise = 10_000_000;
    state.cashPaise = 9_800_000;
    const result = run(state, order({ symbol: "NIFTY" }));
    expect(result.state.dayLocked).toBe(true);
  });
  it("resets lock on a new IST date without pretending to have missing marks", () => {
    const state = createPaperFixture(now);
    state.dayLocked = true;
    const tomorrow = now + 86400000;
    const result = evaluatePaperOrder(
      state,
      order(),
      () =>
        quote({
          exchangeAt: tomorrow - 1,
          providerAt: tomorrow - 1,
          receivedAt: tomorrow - 1,
        }),
      tomorrow
    );
    expect(result.state.dayLocked).toBe(false);
    expect(result.state.dayKey).toBe("2026-12-02");
    expect(paperDayKey(Date.parse("2026-12-01T18:29:59Z"))).toBe("2026-12-01");
    expect(paperDayKey(Date.parse("2026-12-01T18:30:00Z"))).toBe("2026-12-02");
  });
});
