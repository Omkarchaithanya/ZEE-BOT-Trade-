import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveControlRecord, LiveOrderRecord } from "../../drizzle/schema";
import {
  LIVE_CONFIRMATION,
  isTerminalLiveOrder,
  type StartLiveAgent,
} from "../../shared/liveExecution";
import type { AuthenticatedUser } from "../_core/sdk";
import type { buildDesk } from "./desk";
import type { BrokerClient, BrokerOrder, BrokerSnapshot } from "./liveBroker";
import type { LiveConfig } from "./liveConfig";
import { createLiveExecution } from "./liveExecution";
import type { LiveOwnerTransaction, LiveStore } from "./liveStore";

// Deliberately do not mock execution, policy, reconciliation, or broker receipts.
// The production singleton may be imported, but an accidental DB/network call fails.
vi.mock("../db", () => ({
  getDb: vi.fn(() => {
    throw new Error("No database in live execution tests");
  }),
}));

const BASE = Date.parse("2026-12-02T11:00:00+05:30");
const TOKEN = "NSE_EQ|INE002A01018";
const ACCOUNT = "fixture-account-fingerprint";
const clone = <T>(value: T): T => structuredClone(value);
const user: AuthenticatedUser = {
  id: 1,
  openId: "fixture-owner",
  name: "Fixture owner",
  email: "owner@example.invalid",
  loginMethod: "fixture",
  role: "user",
  createdAt: new Date(BASE),
  updatedAt: new Date(BASE),
  lastSignedIn: new Date(BASE),
  isCron: false,
};
const approval = (expectedRevision = 0): StartLiveAgent => ({
  symbol: "RELIANCE",
  strategy: "breakout",
  inputMode: "market-only",
  durationMinutes: 10,
  maxOrderRupees: 10_000,
  dailyLossRupees: 500,
  confirmation: LIVE_CONFIRMATION,
  expectedRevision,
});
const configuration = (): LiveConfig => ({
  enabled: true,
  brokerAccepted: true,
  analyticsConfigured: true,
  filingsEnabled: false,
  broker: {
    accessToken: "inert-fixture-not-a-credential",
    accountId: "fixture",
    registeredIp: null,
    algoName: null,
  },
  accountFingerprint: ACCOUNT,
  configKey: "fixture-configuration-v1",
  writeBlock: null,
  startBlock: null,
});
const blankControl = (): LiveControlRecord => ({
  userId: user.id,
  armed: 0,
  killSwitch: 1,
  revision: 0,
  reconciledAt: null,
  lastError: null,
  accountFingerprint: null,
  run: null,
  workerUntil: null,
  lastDecision: null,
  accountSummary: null,
  updatedAt: new Date(BASE),
});

type Audit = {
  event: string;
  at: number;
  payload: Record<string, unknown>;
  clientOrderId?: string;
};
type Ledger = {
  control: LiveControlRecord | null;
  orders: LiveOrderRecord[];
  audits: Audit[];
};

/** SQL-free row-lock queue. Every transaction sees a private cloned ledger, and
 * only a successful COMMIT becomes visible. Reads/finds return copies, just like
 * DB result rows; updating an order does not mutate a previously selected row.
 * afterCommit runs before the caller resumes, so Halt can queue ahead of dispatch.
 */
function memoryStore() {
  let ledger: Ledger = { control: null, orders: [], audits: [] };
  let tail: Promise<void> = Promise.resolve();
  let afterCommit: ((events: Audit[]) => void) | undefined;
  let failCommit: ((events: Audit[]) => boolean) | undefined;
  let failRead = false;
  let commits = 0;
  const store: LiveStore = {
    async read(id, _dayStart) {
      if (failRead) throw new Error("fixture storage read failure");
      return clone({
        control: ledger.control?.userId === id ? ledger.control : null,
        orders: ledger.orders.filter(order => order.userId === id),
      });
    },
    locked<T>(
      id: number,
      init: boolean,
      run: (tx: LiveOwnerTransaction) => Promise<T>
    ): Promise<T> {
      const task = tail.then(async () => {
        const draft = clone(ledger);
        if (!draft.control && init) draft.control = blankControl();
        if (!draft.control || draft.control.userId !== id)
          throw new Error("Control row absent");
        const events: Audit[] = [];
        const tx: LiveOwnerTransaction = {
          control: draft.control,
          async relevant(dayStart) {
            return clone(
              draft.orders.filter(
                order =>
                  order.userId === id &&
                  (order.requestedAt >= dayStart ||
                    !isTerminalLiveOrder(order.status) ||
                    order.pendingAction !== null)
              )
            );
          },
          async hasPriorExposure(dayStart) {
            const net = new Map<string, number>();
            for (const order of draft.orders.filter(
              row => row.userId === id && row.requestedAt < dayStart
            )) {
              net.set(
                order.instrumentToken,
                (net.get(order.instrumentToken) ?? 0) +
                  (order.side === "buy"
                    ? order.filledQuantity
                    : -order.filledQuantity)
              );
            }
            return [...net.values()].some(quantity => quantity !== 0);
          },
          async find(tag) {
            return clone(
              draft.orders.find(
                order => order.userId === id && order.clientOrderId === tag
              )
            );
          },
          async updateControl(patch) {
            Object.assign(tx.control, clone(patch));
          },
          async insertOrder(order) {
            if (
              order.userId !== id ||
              draft.orders.some(
                row =>
                  row.id === order.id ||
                  row.clientOrderId === order.clientOrderId
              )
            )
              throw new Error("Fixture unique/owner constraint");
            draft.orders.push(clone(order));
          },
          async updateOrder(orderId, patch) {
            const row = draft.orders.find(
              order => order.userId === id && order.id === orderId
            );
            if (!row) throw new Error("Fixture order absent");
            Object.assign(row, clone(patch));
          },
          async audit(event, at, payload, clientOrderId) {
            const entry = clone({ event, at, payload, clientOrderId });
            draft.audits.push(entry);
            events.push(entry);
          },
        };
        const result = await run(tx);
        if (failCommit?.(clone(events)))
          throw new Error("fixture uncertain COMMIT");
        ledger = clone(draft);
        commits++;
        afterCommit?.(clone(events));
        return result;
      });
      tail = task.then(
        () => undefined,
        () => undefined
      );
      return task;
    },
  };
  return {
    store,
    inspect: () => clone(ledger),
    commits: () => commits,
    seed(control: LiveControlRecord | null, orders: LiveOrderRecord[] = []) {
      ledger = clone({ control, orders, audits: [] });
    },
    onCommit(hook?: (events: Audit[]) => void) {
      afterCommit = hook;
    },
    failCommitWhen(predicate?: (events: Audit[]) => boolean) {
      failCommit = predicate;
    },
    failReads(value = true) {
      failRead = value;
    },
    idle: () => tail,
  };
}

// All prices below are fictional fixture prices, never supplied to production.
function qualifiedDesk(at: number): ReturnType<typeof buildDesk> {
  const closeAt = Math.floor((at - 1000) / 60_000) * 60_000 - 60_000;
  const signal = {
    strategy: "breakout" as const,
    status: "enter" as const,
    rule: "fixture breakout",
    reason: "Fixture completed-bar entry",
    asOf: closeAt,
  };
  return {
    symbol: "RELIANCE",
    state: "live",
    source: "fixture",
    detail: "qualified fixture",
    session: "regular",
    serverAt: at,
    quotes: [],
    bars: [],
    signals: {
      breakout: signal,
      trend: { ...signal, strategy: "trend", status: "wait" },
      reversion: { ...signal, strategy: "reversion", status: "wait" },
    },
    eligibility: {
      contiguousCandles: 30,
      completedCandles: 30,
      signalValidUntil: closeAt + 120_000,
    },
    evidence: {
      version: "nse-evidence/1",
      symbol: "RELIANCE",
      currency: "INR",
      venue: "NSE",
      state: "live",
      source: "fixture",
      detail: "qualified fixture",
      validUntil: at + 4000,
      price: 100,
      cumulativeVolume: 1000,
      trade: {
        lastTradeAt: at - 1000,
        packetAt: at - 500,
        receiptAt: at - 400,
        providerToReceiptMs: 100,
        tradeToReceiptMs: 600,
      },
      features: {
        sampleBars: 30,
        closeAt,
        confirmedAt: closeAt + 100,
        close: 100,
        ema9: 100,
        ema21: 99,
        rsi14: 60,
        atr14: 1,
        atrBps: 100,
        latestVolume: 100,
        relativeVolume20: 1,
        meanRangeBps10: 100,
      },
      book: {
        levels: [{ bid: 99.95, ask: 100, bidQty: 100, askQty: 100 }],
        midpoint: 99.975,
        spreadBps: 5.001,
        imbalancePct: 0,
        bidShares: 100,
        askShares: 100,
      },
      signals: null,
      qualifiedInputs: 6,
      applicableInputs: 6,
      calibratedProbability: null,
    },
  };
}
function emptySnapshot(at: number): BrokerSnapshot {
  return {
    startedAt: at - 100,
    observedAt: at,
    availableCashPaise: 1_000_000,
    orders: [],
    trades: [],
    positions: [],
    holdings: [],
    brokerKillSwitch: false,
    sellAuthorized: true,
  };
}
function remoteFor(
  order: LiveOrderRecord,
  patch: Partial<BrokerOrder> = {}
): BrokerOrder {
  return {
    orderId: order.brokerOrderId ?? "broker-fixture-1",
    tag: order.clientOrderId,
    instrumentToken: order.instrumentToken,
    side: order.side,
    product: "D",
    orderType: "LIMIT",
    validity: "DAY",
    pricePaise: Math.round(Number(order.price) * 100),
    quantity: order.quantity,
    filledQuantity: 0,
    pendingQuantity: order.quantity,
    averagePricePaise: null,
    status: "open",
    isAmo: false,
    ...patch,
  };
}
function seededOrder(patch: Partial<LiveOrderRecord> = {}): LiveOrderRecord {
  return {
    id: "fixture-order",
    userId: user.id,
    clientOrderId: "NSELfixture-tag",
    brokerOrderId: "broker-fixture-1",
    accountFingerprint: ACCOUNT,
    symbol: "RELIANCE",
    instrumentToken: TOKEN,
    side: "buy",
    quantity: 5,
    product: "D",
    orderType: "LIMIT",
    price: "100.00",
    status: "open",
    filledQuantity: 0,
    averagePrice: null,
    lastError: null,
    requestedAt: BASE,
    updatedAt: BASE,
    pendingAction: null,
    fillReceipts: [],
    ...patch,
  };
}

function harness() {
  const journal = memoryStore();
  let config = configuration();
  let allowed = true;
  let adjustDesk: (
    desk: ReturnType<typeof buildDesk>,
    at: number
  ) => void = () => undefined;
  let adjustSnapshot: (snapshot: BrokerSnapshot) => void = () => undefined;
  const snapshot = vi.fn<BrokerClient["snapshot"]>(async () => {
    const result = emptySnapshot(Date.now());
    adjustSnapshot(result);
    return clone(result);
  });
  const instrument = vi.fn<BrokerClient["instrument"]>(async () => ({
    tickPaise: 5,
    freezeQuantity: 100,
  }));
  const place = vi.fn<BrokerClient["place"]>(async () => ({
    orderId: "broker-fixture-1",
    latencyMs: 12,
  }));
  const cancel = vi.fn<BrokerClient["cancel"]>(async orderId => ({
    orderId,
    latencyMs: 10,
  }));
  const reduce = vi.fn<BrokerClient["reduce"]>(async input => ({
    orderId: input.orderId,
    latencyMs: 11,
  }));
  const broker: BrokerClient = { snapshot, instrument, place, cancel, reduce };
  const brokerFactory = vi.fn(
    (_config: NonNullable<LiveConfig["broker"]>): BrokerClient => broker
  );
  const desk = vi.fn<typeof buildDesk>(
    (symbol, privateAccess, at = Date.now()) => {
      expect(symbol).toBe("RELIANCE");
      expect(privateAccess).toBe(true);
      const result = qualifiedDesk(at);
      adjustDesk(result, at);
      return result;
    }
  );
  const refreshDisclosures = vi.fn(async () => undefined);
  const execution = createLiveExecution({
    store: journal.store,
    config: () => clone(config),
    broker: brokerFactory,
    ownerAllowed: candidate =>
      Boolean(allowed && candidate?.id === user.id && !candidate.isCron),
    desk,
    disclosures: () => {
      throw new Error("Market-only fixture must not access filings");
    },
    refreshDisclosures,
    now: Date.now,
  });
  return {
    execution,
    journal,
    snapshot,
    instrument,
    place,
    cancel,
    reduce,
    brokerFactory,
    desk,
    refreshDisclosures,
    configure(patch: Partial<LiveConfig>) {
      config = { ...config, ...clone(patch) };
    },
    allow(value: boolean) {
      allowed = value;
    },
    market(hook: typeof adjustDesk) {
      adjustDesk = hook;
    },
    book(hook: typeof adjustSnapshot) {
      adjustSnapshot = hook;
    },
    async start(input = approval()) {
      const result = await execution.start(user, input);
      await vi.advanceTimersByTimeAsync(0);
      return result;
    },
    async poll(ms = 5000) {
      await vi.advanceTimersByTimeAsync(ms);
      await journal.idle();
    },
    // Move wall clock without running old callbacks: models a suspended worker.
    async jumpTo(at: number) {
      vi.setSystemTime(at - 5000);
      await vi.advanceTimersByTimeAsync(5000);
      await journal.idle();
    },
    async qualify() {
      await this.jumpTo(BASE + 125_000);
    },
    status: () => execution.status(user),
    ledger: () => journal.inspect(),
    noWrites() {
      expect(place).not.toHaveBeenCalled();
      expect(cancel).not.toHaveBeenCalled();
      expect(reduce).not.toHaveBeenCalled();
    },
    noBroker() {
      expect(brokerFactory).not.toHaveBeenCalled();
      expect(snapshot).not.toHaveBeenCalled();
      expect(instrument).not.toHaveBeenCalled();
      this.noWrites();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("No network in live execution tests");
    })
  );
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("live execution explicit owner authorization and inert boot", () => {
  it("construction/status/Halt never arms, schedules, or calls the broker", async () => {
    const h = harness();
    expect(await h.status()).toMatchObject({
      running: false,
      killSwitch: true,
      revision: 0,
      orders: [],
    });
    expect(await h.execution.halt(user)).toMatchObject({
      running: false,
      killSwitch: true,
      revision: 1,
    });
    await h.poll(60_000);
    h.noBroker();
    expect(h.ledger().control?.armed).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a persisted previous worker is not resumed or dispatched on restart", async () => {
    const original = harness();
    await original.start();
    const persisted = original.ledger();
    await original.execution.halt(user);
    const restarted = harness();
    restarted.journal.seed(persisted.control, persisted.orders);
    await restarted.status();
    await restarted.poll(30_000);
    expect(await restarted.status()).toMatchObject({
      running: false,
      killSwitch: true,
      lastError: expect.stringMatching(/worker|active/i),
    });
    restarted.noBroker();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("only explicit Start arms and checks rules, but pre-start bars/packets cannot place", async () => {
    const h = harness();
    const started = await h.start();
    expect(started).toMatchObject({
      running: true,
      killSwitch: false,
      revision: 1,
    });
    expect(h.instrument).toHaveBeenCalledTimes(1);
    expect(h.instrument).toHaveBeenCalledWith(TOKEN);
    expect(h.snapshot).toHaveBeenCalledTimes(2);
    expect(h.ledger().control?.run?.startedAt).toBe(BASE);
    expect(
      h.ledger().audits.some(a => a.event === "owner_approved_live_run")
    ).toBe(true);
    expect(await h.status()).toMatchObject({ decision: { action: "wait" } });
    h.noWrites();
    expect(h.refreshDisclosures).not.toHaveBeenCalled();
  });

  it.each([
    "disabled",
    "bad-confirmation",
    "guarded-without-filings",
    "foreign-owner",
    "cron-owner",
    "unsafe-id",
  ])("rejects %s before any broker call", async scenario => {
    const h = harness();
    let input = approval();
    let caller = user;
    if (scenario === "disabled")
      h.configure({
        enabled: false,
        writeBlock: "Disabled fixture",
        startBlock: "Disabled fixture",
      });
    if (scenario === "bad-confirmation")
      input = {
        ...input,
        confirmation: "wrong" as StartLiveAgent["confirmation"],
      };
    if (scenario === "guarded-without-filings") input.inputMode = "guarded";
    if (scenario === "foreign-owner") caller = { ...user, id: 2 };
    if (scenario === "cron-owner") caller = { ...user, isCron: true };
    if (scenario === "unsafe-id") {
      h.allow(true);
      caller = { ...user, id: 0 };
    }
    await expect(h.execution.start(caller, input)).rejects.toThrow();
    h.noBroker();
    expect(h.ledger().control).toBeNull();
  });

  it("stale revision rolls back start and never creates a timer or reservation", async () => {
    const h = harness();
    await h.execution.halt(user);
    await expect(h.execution.start(user, approval(0))).rejects.toThrow(
      /changed/i
    );
    expect(h.ledger().control).toMatchObject({ armed: 0, revision: 1 });
    expect(h.ledger().orders).toEqual([]);
    h.noWrites();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("account migration is fenced and private status hides another account's ledger", async () => {
    const h = harness();
    h.journal.seed({ ...blankControl(), accountFingerprint: "other-account" }, [
      seededOrder({ accountFingerprint: "other-account" }),
    ]);
    expect(await h.status()).toMatchObject({
      account: null,
      orders: [],
      run: null,
    });
    await expect(h.execution.start(user, approval())).rejects.toThrow(
      /different broker account/
    );
    h.noWrites();
  });

  it("unmatched prior-day confirmed fills cannot be adopted from an empty daily broker book", async () => {
    const h = harness();
    const older = seededOrder({
      status: "complete",
      quantity: 2,
      filledQuantity: 2,
      averagePrice: "100",
      requestedAt: BASE - 86_400_000,
      updatedAt: BASE - 86_400_000,
      fillReceipts: [
        { tradeId: "older-receipt", quantity: 2, pricePaise: 10_000 },
      ],
    });
    h.journal.seed({ ...blankControl(), accountFingerprint: ACCOUNT }, [older]);
    expect(await h.execution.reconcile(user)).toMatchObject({
      running: false,
      account: {
        automationBlock: expect.stringMatching(
          /unmatched fills.*earlier session/i
        ),
      },
    });
    await expect(h.execution.start(user, approval())).rejects.toThrow(
      /unmatched fills.*earlier session/i
    );
    h.noWrites();
    expect(h.ledger().orders[0]).toEqual(older);
  });

  it("fully offset prior-day receipts are not treated as an overnight position", async () => {
    const h = harness();
    const older = seededOrder({
      status: "complete",
      quantity: 2,
      filledQuantity: 2,
      averagePrice: "100",
      requestedAt: BASE - 86_400_000,
      updatedAt: BASE - 86_400_000,
      fillReceipts: [{ tradeId: "older-buy", quantity: 2, pricePaise: 10_000 }],
    });
    const exit = {
      ...older,
      id: "older-exit",
      clientOrderId: "older-exit-tag",
      brokerOrderId: "older-exit-broker",
      side: "sell" as const,
      fillReceipts: [
        { tradeId: "older-sell", quantity: 2, pricePaise: 10_000 },
      ],
    };
    h.journal.seed({ ...blankControl(), accountFingerprint: ACCOUNT }, [
      older,
      exit,
    ]);
    expect(await h.execution.reconcile(user)).toMatchObject({
      account: { automationBlock: null },
    });
    expect(await h.start()).toMatchObject({ running: true });
    h.noWrites();
  });
});

describe("worker lease, wall clock and qualified post-start evidence", () => {
  it.each(["lease", "deadline", "cutoff", "config", "owner"])(
    "halts on %s without a new broker request",
    async reason => {
      const h = harness();
      await h.start();
      const reads = h.snapshot.mock.calls.length;
      if (reason === "config") h.configure({ configKey: "changed" });
      if (reason === "owner") h.allow(false);
      const at =
        reason === "deadline"
          ? BASE + 600_000
          : reason === "cutoff"
            ? Date.parse("2026-12-02T15:10:00+05:30")
            : reason === "lease"
              ? BASE + 22_000
              : BASE + 5000;
      await h.jumpTo(at);
      expect(h.ledger().control).toMatchObject({
        armed: 0,
        killSwitch: 1,
        workerUntil: null,
      });
      expect(h.snapshot).toHaveBeenCalledTimes(reads);
      h.noWrites();
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it.each(["09:14:59", "15:00:00", "15:10:00"])(
    "does not start at %s IST",
    async time => {
      const h = harness();
      vi.setSystemTime(Date.parse(`2026-12-02T${time}+05:30`));
      await expect(h.execution.start(user, approval())).rejects.toThrow(
        /window/
      );
      h.noBroker();
    }
  );

  it("requires fresh post-start packets plus a whole completed bar after Start", async () => {
    const h = harness();
    await h.start();
    // Keep the lease alive while the first post-start minute completes.
    await h.poll(60_000);
    h.noWrites();
    await h.poll(60_000);
    h.noWrites();
    await h.poll(5000);
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(h.place.mock.calls[0][0]).toMatchObject({
      side: "buy",
      instrumentToken: TOKEN,
      quantity: 5,
      pricePaise: 10_000,
    });
  });

  it.each([
    "stale-trade",
    "pre-arm-packet",
    "pre-start-bar",
    "future-confirmation",
    "off-tick",
    "missing-book",
  ])("does not substitute fixture evidence for %s", async reason => {
    const h = harness();
    await h.start();
    h.market((desk, at) => {
      if (reason === "stale-trade")
        desk.evidence.trade!.lastTradeAt = at - 5000;
      if (reason === "pre-arm-packet") {
        desk.evidence.trade!.lastTradeAt = BASE - 1000;
        desk.evidence.trade!.packetAt = BASE;
      }
      if (reason === "pre-start-bar") {
        desk.evidence.features!.closeAt = BASE;
        desk.signals.breakout.asOf = BASE;
      }
      if (reason === "future-confirmation")
        desk.evidence.features!.confirmedAt = at + 1;
      if (reason === "off-tick") desk.evidence.book!.levels[0].ask = 100.01;
      if (reason === "missing-book") desk.evidence.book = null;
    });
    await h.poll(125_000);
    h.noWrites();
    expect(h.ledger().orders).toEqual([]);
    expect(await h.status()).toMatchObject({
      running: true,
      decision: { action: "wait" },
    });
  });

  it("a broker check that outlives its snapshot/lease fails closed", async () => {
    const h = harness();
    await h.start();
    h.snapshot.mockImplementationOnce(async () => {
      const result = emptySnapshot(Date.now());
      vi.setSystemTime(Date.now() + 22_000);
      return result;
    });
    await h.poll();
    h.noWrites();
    expect(h.ledger().control).toMatchObject({ armed: 0, killSwitch: 1 });
  });

  it("a ₹100 daily loss budget does not permit entry that exceeds conservative modeled risk", async () => {
    const h = harness();
    await h.start({ ...approval(), dailyLossRupees: 100 });
    await h.poll(125_000);
    h.noWrites();
    expect(h.ledger().orders).toEqual([]);
    expect(await h.status()).toMatchObject({
      running: true,
      decision: { action: "wait" },
    });
  });

  it("a late explicit Start caps its duration at 15:10 IST and does not enter in its final five minutes", async () => {
    const h = harness();
    vi.setSystemTime(Date.parse("2026-12-02T14:59:59+05:30"));
    const started = await h.start({ ...approval(), durationMinutes: 60 });
    expect(started.run?.until).toBe(Date.parse("2026-12-02T15:10:00+05:30"));
    // No entry signal before 15:05; a qualifying enter signal arrives only in
    // the final-five-minute risk-reduction interval, where it must be ignored.
    h.market((desk, at) => {
      desk.signals.breakout.status =
        at < Date.parse("2026-12-02T15:05:00+05:30") ? "wait" : "enter";
    });
    await h.poll(360_000);
    h.noWrites();
    expect(await h.status()).toMatchObject({
      running: true,
      decision: { action: "wait" },
    });
  });
});

describe("durable reservation and locked pre-dispatch fence", () => {
  it("commits the intent before dispatch; a good acknowledgement is neither lifecycle nor fill", async () => {
    const h = harness();
    await h.start();
    h.place.mockImplementation(async input => {
      const committed = h.ledger();
      expect(committed.orders).toHaveLength(1);
      expect(committed.orders[0]).toMatchObject({
        clientOrderId: input.tag,
        brokerOrderId: null,
        filledQuantity: 0,
        fillReceipts: null,
        pendingAction: { kind: "place" },
      });
      expect(
        committed.audits.some(a => a.event === "broker_order_reserved")
      ).toBe(true);
      return { orderId: "broker-fixture-1", latencyMs: 12 };
    });
    await h.poll(125_000);
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(h.ledger().orders[0]).toMatchObject({
      brokerOrderId: "broker-fixture-1",
      filledQuantity: 0,
      averagePrice: null,
      status: "put order req received",
      pendingAction: { kind: "place" },
    });
    expect(await h.status()).toMatchObject({
      orders: [{ actionPending: true, filledQuantity: 0 }],
    });
  });

  it("a reservation COMMIT failure rolls back all intent/audit and never dispatches", async () => {
    const h = harness();
    await h.start();
    h.journal.failCommitWhen(events =>
      events.some(a => a.event === "broker_order_reserved")
    );
    await h.poll(125_000);
    h.noWrites();
    expect(h.ledger().orders).toEqual([]);
    expect(
      h.ledger().audits.some(a => a.event === "broker_order_reserved")
    ).toBe(false);
    expect(h.ledger().control).toMatchObject({ armed: 0, killSwitch: 1 });
  });

  it("queued owner Halt wins the lock between committed reservation and dispatch", async () => {
    const h = harness();
    await h.start();
    let halt: Promise<unknown> | undefined;
    h.journal.onCommit(events => {
      if (!events.some(a => a.event === "broker_order_reserved")) return;
      h.journal.onCommit();
      halt = h.execution.halt(user);
    });
    await h.poll(125_000);
    await halt;
    h.noWrites();
    expect(h.ledger().control).toMatchObject({
      armed: 0,
      killSwitch: 1,
      revision: 2,
    });
    expect(h.ledger().orders[0]).toMatchObject({
      status: "not sent",
      brokerOrderId: null,
      pendingAction: null,
      filledQuantity: 0,
      averagePrice: null,
    });
    const events = h.ledger().audits.map(a => a.event);
    expect(events.indexOf("owner_halt")).toBeGreaterThan(
      events.indexOf("broker_order_reserved")
    );
    expect(events.indexOf("broker_request_not_sent")).toBeGreaterThan(
      events.indexOf("owner_halt")
    );
    expect(await h.execution.reconcile(user)).toMatchObject({
      running: false,
      account: { automationBlock: null },
    });
    // A positively not-sent intent still consumes the account-wide daily attempt.
    await h.start(approval(2));
    await h.poll(125_000);
    h.noWrites();
    expect(h.ledger().orders).toHaveLength(1);
    expect(await h.status()).toMatchObject({
      decision: {
        action: "wait",
        reason: expect.stringMatching(/One buy attempt/),
      },
    });
  });

  it.each([
    "configuration",
    "revision",
    "owner",
    "market-evidence",
    "snapshot-expiry",
    "lease-expiry",
    "wall-cutoff",
  ])(
    "revalidates %s after reservation, before broker dispatch",
    async changed => {
      const h = harness();
      await h.start();
      h.journal.onCommit(events => {
        if (!events.some(a => a.event === "broker_order_reserved")) return;
        h.journal.onCommit();
        if (changed === "configuration")
          h.configure({ configKey: "changed-after-reservation" });
        if (changed === "owner") h.allow(false);
        if (changed === "market-evidence")
          h.market(desk => {
            desk.evidence.book = null;
          });
        if (changed === "snapshot-expiry") vi.setSystemTime(Date.now() + 5000);
        if (changed === "lease-expiry") vi.setSystemTime(Date.now() + 22_000);
        if (changed === "wall-cutoff")
          vi.setSystemTime(Date.parse("2026-12-02T15:10:00+05:30"));
        if (changed === "revision") {
          // Enqueue a concurrent committed revision change ahead of the dispatch fence.
          void h.journal.store.locked(user.id, false, async tx => {
            await tx.updateControl({ revision: tx.control.revision + 1 });
          });
        }
      });
      await h.poll(125_000);
      h.noWrites();
      expect(h.ledger().orders[0]).toMatchObject({
        status: "not sent",
        pendingAction: null,
        brokerOrderId: null,
        filledQuantity: 0,
      });
      expect(
        h.ledger().audits.some(a => a.event === "broker_request_not_sent")
      ).toBe(true);
    }
  );

  it.each(["broker-id", "fill", "pending", "remote-book"])(
    "read-only reconciliation rejects contradictory not-sent %s",
    async contradiction => {
      const h = harness();
      let local = seededOrder({ status: "not sent", brokerOrderId: null });
      if (contradiction === "broker-id")
        local.brokerOrderId = "broker-fixture-1";
      if (contradiction === "fill")
        local = {
          ...local,
          filledQuantity: 1,
          averagePrice: "100",
          fillReceipts: [{ tradeId: "t", quantity: 1, pricePaise: 10_000 }],
        };
      if (contradiction === "pending")
        local.pendingAction = { kind: "place", at: BASE };
      h.journal.seed({ ...blankControl(), accountFingerprint: ACCOUNT }, [
        local,
      ]);
      if (contradiction === "remote-book")
        h.book(result => {
          result.orders = [remoteFor(local)];
        });
      expect(await h.execution.reconcile(user)).toMatchObject({
        running: false,
        account: { automationBlock: expect.stringMatching(/contradict/) },
      });
      h.noWrites();
      expect(h.ledger().orders[0]).toEqual(local);
    }
  );
});

describe("uncertain responses and actual broker receipts, never acknowledgement fills", () => {
  it("an uncertain broker response retains pending intent, halts and never retries", async () => {
    const h = harness();
    await h.start();
    h.place.mockRejectedValueOnce(new Error("fixture transport timeout"));
    await h.poll(125_000);
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(h.ledger().orders[0]).toMatchObject({
      status: "unknown",
      pendingAction: { kind: "place" },
      brokerOrderId: null,
      filledQuantity: 0,
      lastError: expect.stringMatching(/uncertain/),
    });
    expect(await h.status()).toMatchObject({
      running: false,
      killSwitch: true,
    });
    await h.poll(60_000);
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(await h.execution.reconcile(user)).toMatchObject({
      account: { automationBlock: expect.stringMatching(/missing/) },
    });
    await expect(
      h.execution.start(user, approval(h.ledger().control!.revision))
    ).rejects.toThrow(/missing/);
    expect(h.place).toHaveBeenCalledTimes(1);
  });

  it("an acknowledgement-journal COMMIT failure preserves pending intent and halts without retry", async () => {
    const h = harness();
    await h.start();
    h.journal.failCommitWhen(events =>
      events.some(a => a.event === "broker_acknowledged_not_fill")
    );
    await h.poll(125_000);
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(h.ledger().orders[0]).toMatchObject({
      pendingAction: { kind: "place" },
      brokerOrderId: null,
      filledQuantity: 0,
    });
    expect(h.ledger().control).toMatchObject({ armed: 0, killSwitch: 1 });
    await h.poll(60_000);
    expect(h.place).toHaveBeenCalledTimes(1);
  });

  it("a COMMIT failure after initiating dispatch is uncertain even when the broker acknowledges", async () => {
    const h = harness();
    await h.start();
    let failDispatchCommit = false;
    h.place.mockImplementation(async () => {
      failDispatchCommit = true;
      return { orderId: "broker-fixture-1", latencyMs: 1 };
    });
    h.journal.failCommitWhen(events => {
      if (failDispatchCommit && events.length === 0) {
        failDispatchCommit = false;
        return true;
      }
      return false;
    });
    await h.poll(125_000);
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(h.ledger().orders[0]).toMatchObject({
      pendingAction: { kind: "place" },
      filledQuantity: 0,
    });
    expect(await h.status()).toMatchObject({
      running: false,
      killSwitch: true,
    });
    await h.poll(60_000);
    expect(h.place).toHaveBeenCalledTimes(1);
  });

  it("an in-flight broker acknowledgement cannot undo an owner Halt", async () => {
    const h = harness();
    await h.start();
    let halted: Promise<unknown> | undefined;
    h.place.mockImplementation(async () => {
      halted = h.execution.halt(user);
      return { orderId: "broker-fixture-1", latencyMs: 1 };
    });
    await h.poll(125_000);
    await halted;
    expect(await h.status()).toMatchObject({
      running: false,
      killSwitch: true,
    });
    expect(h.ledger().orders[0]).toMatchObject({
      brokerOrderId: "broker-fixture-1",
      pendingAction: { kind: "place" },
      filledQuantity: 0,
    });
    await h.poll(60_000);
    expect(h.place).toHaveBeenCalledTimes(1);
  });

  it("only actual book/trade receipts confirm two filled shares; cancellation preserves them and is not retried", async () => {
    const h = harness();
    await h.start();
    await h.poll(125_000);
    const local = h.ledger().orders[0];
    h.book(result => {
      result.orders = [
        remoteFor(local, {
          filledQuantity: 2,
          pendingQuantity: 3,
          averagePricePaise: 9900,
        }),
      ];
      result.trades = [
        {
          tradeId: "actual-fixture-trade",
          orderId: "broker-fixture-1",
          instrumentToken: TOKEN,
          product: "D",
          side: "buy",
          quantity: 2,
          pricePaise: 9900,
        },
      ];
      result.positions = [
        {
          instrumentToken: TOKEN,
          product: "D",
          quantity: 2,
          dayBuyQuantity: 2,
          daySellQuantity: 0,
          realisedPaise: 0,
          unrealisedPaise: 0,
        },
      ];
    });
    await h.poll();
    expect(h.ledger().orders[0]).toMatchObject({
      status: "open",
      filledQuantity: 2,
      averagePrice: "99",
      pendingAction: null,
      fillReceipts: [
        { tradeId: "actual-fixture-trade", quantity: 2, pricePaise: 9900 },
      ],
    });
    expect(h.cancel).not.toHaveBeenCalled();
    await h.poll(25_000);
    expect(h.cancel).toHaveBeenCalledTimes(1);
    expect(h.cancel).toHaveBeenCalledWith("broker-fixture-1");
    expect(h.ledger().orders[0]).toMatchObject({
      status: "open",
      filledQuantity: 2,
      pendingAction: { kind: "cancel" },
    });
    await h.poll(10_000);
    expect(h.cancel).toHaveBeenCalledTimes(1);
    // A cancel ACK remains pending until the actual terminal book is observed.
    const previousBook = h.snapshot.mock.results;
    expect(previousBook.length).toBeGreaterThan(0);
    h.book(result => {
      result.orders = [
        remoteFor(local, {
          status: "cancelled",
          filledQuantity: 2,
          pendingQuantity: 0,
          averagePricePaise: 9900,
        }),
      ];
      result.trades = [
        {
          tradeId: "actual-fixture-trade",
          orderId: "broker-fixture-1",
          instrumentToken: TOKEN,
          product: "D",
          side: "buy",
          quantity: 2,
          pricePaise: 9900,
        },
      ];
      result.positions = [
        {
          instrumentToken: TOKEN,
          product: "D",
          quantity: 2,
          dayBuyQuantity: 2,
          daySellQuantity: 0,
          realisedPaise: 0,
          unrealisedPaise: 0,
        },
      ];
    });
    await h.poll();
    expect(h.ledger().orders[0]).toMatchObject({
      status: "cancelled",
      filledQuantity: 2,
      quantity: 5,
      averagePrice: "99",
      pendingAction: null,
    });
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(h.cancel).toHaveBeenCalledTimes(1);
    expect(h.reduce).not.toHaveBeenCalled();
  });

  it("book-reported fills without matching trade receipts cannot be adopted", async () => {
    const h = harness();
    await h.start();
    await h.poll(125_000);
    const local = h.ledger().orders[0];
    h.book(result => {
      result.orders = [
        remoteFor(local, {
          filledQuantity: 2,
          pendingQuantity: 3,
          averagePricePaise: 9900,
        }),
      ];
    });
    await h.poll();
    expect(h.ledger().orders[0]).toMatchObject({
      filledQuantity: 0,
      pendingAction: { kind: "place" },
    });
    expect(await h.status()).toMatchObject({
      running: false,
      account: { automationBlock: expect.stringMatching(/receipts/) },
    });
    expect(h.cancel).not.toHaveBeenCalled();
    expect(h.place).toHaveBeenCalledTimes(1);
  });

  it.each(["cancel", "reduce"] as const)(
    "a %s ACK with no observable change for 20 seconds halts with pending retained",
    async kind => {
      const h = harness();
      await h.start();
      await h.poll(125_000);
      const local = h.ledger().orders[0];
      h.book(result => {
        result.orders = [remoteFor(local)];
      });
      await h.poll();
      await h.execution.changeOrder(
        user,
        local.clientOrderId,
        kind,
        kind === "reduce" ? 3 : undefined
      );
      expect(h.ledger().orders[0]).toMatchObject({
        quantity: 5,
        pendingAction: { kind },
      });
      await h.poll(15_000);
      expect(await h.status()).toMatchObject({ running: true });
      await h.poll(5000);
      expect(await h.status()).toMatchObject({
        running: false,
        killSwitch: true,
      });
      expect(h.ledger().orders[0]).toMatchObject({
        quantity: 5,
        pendingAction: { kind },
        filledQuantity: 0,
      });
      await h.poll(60_000);
      expect(kind === "cancel" ? h.cancel : h.reduce).toHaveBeenCalledTimes(1);
      expect(h.place).toHaveBeenCalledTimes(1);
    }
  );

  it("a reduction ACK does not change quantity until the exact modified broker book is observed", async () => {
    const h = harness();
    await h.start();
    await h.poll(125_000);
    const local = h.ledger().orders[0];
    h.book(result => {
      result.orders = [remoteFor(local)];
    });
    await h.poll();
    await h.execution.changeOrder(user, local.clientOrderId, "reduce", 3);
    expect(h.reduce).toHaveBeenCalledTimes(1);
    expect(h.reduce).toHaveBeenCalledWith({
      orderId: "broker-fixture-1",
      quantity: 3,
      pricePaise: 10_000,
    });
    expect(h.ledger().orders[0]).toMatchObject({
      quantity: 5,
      pendingAction: { kind: "reduce", quantity: 3 },
    });
    h.book(result => {
      result.orders = [
        remoteFor(local, {
          status: "modified",
          quantity: 3,
          pendingQuantity: 3,
        }),
      ];
    });
    await h.poll();
    expect(h.ledger().orders[0]).toMatchObject({
      status: "modified",
      quantity: 3,
      pendingAction: null,
      filledQuantity: 0,
    });
    expect(h.reduce).toHaveBeenCalledTimes(1);
    expect(h.cancel).not.toHaveBeenCalled();
  });
});

describe("read-only reconciliation and independently verified owned remainder cancellation", () => {
  it("Reconcile works while routing is disabled but never arms or writes to the broker", async () => {
    const h = harness();
    const local = seededOrder();
    h.journal.seed(blankControl(), [local]);
    h.configure({
      enabled: false,
      startBlock: "Disabled fixture",
      writeBlock: "Disabled fixture",
    });
    h.book(result => {
      result.orders = [remoteFor(local)];
    });
    expect(await h.execution.reconcile(user)).toMatchObject({
      enabled: false,
      running: false,
      killSwitch: true,
      account: { automationBlock: null },
      orders: [{ status: "open", actionPending: false }],
    });
    await h.poll(60_000);
    h.noWrites();
    expect(h.instrument).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await expect(
      h.execution.changeOrder(user, local.clientOrderId, "cancel")
    ).rejects.toThrow(/Disabled/);
    h.noWrites();
  });

  it.each(["open", "modified"] as const)(
    "manual cancel of verified %s remainder survives foreign order plus broker kill switch once",
    async lifecycle => {
      const h = harness();
      const local = seededOrder({ status: lifecycle });
      h.journal.seed({ ...blankControl(), accountFingerprint: ACCOUNT }, [
        local,
      ]);
      h.book(result => {
        result.orders = [
          remoteFor(local, { status: lifecycle }),
          remoteFor(local, { orderId: "manual-foreign", tag: null }),
        ];
        result.brokerKillSwitch = true;
      });
      await expect(
        h.execution.changeOrder(user, local.clientOrderId, "reduce", 3)
      ).rejects.toThrow(/Foreign/);
      expect(h.reduce).not.toHaveBeenCalled();
      expect(
        await h.execution.changeOrder(user, local.clientOrderId, "cancel")
      ).toMatchObject({
        running: false,
        orders: [{ status: lifecycle, filledQuantity: 0, actionPending: true }],
      });
      expect(h.cancel).toHaveBeenCalledTimes(1);
      expect(h.cancel).toHaveBeenCalledWith("broker-fixture-1");
      await expect(
        h.execution.changeOrder(user, local.clientOrderId, "cancel")
      ).rejects.toThrow(/verified/);
      expect(h.cancel).toHaveBeenCalledTimes(1);
      expect(h.place).not.toHaveBeenCalled();
    }
  );

  it.each(["foreign", "broker-kill-switch"])(
    "the worker cancels its verified owned remainder on %s and then halts",
    async blocker => {
      const h = harness();
      await h.start();
      await h.poll(125_000);
      const local = h.ledger().orders[0];
      h.book(result => {
        result.orders = [remoteFor(local)];
        if (blocker === "foreign")
          result.orders.push(
            remoteFor(local, { orderId: "manual-foreign", tag: null })
          );
        if (blocker === "broker-kill-switch") result.brokerKillSwitch = true;
      });
      await h.poll();
      expect(h.cancel).toHaveBeenCalledTimes(1);
      expect(h.cancel).toHaveBeenCalledWith("broker-fixture-1");
      expect(h.ledger().orders[0]).toMatchObject({
        pendingAction: { kind: "cancel" },
        filledQuantity: 0,
      });
      expect(await h.status()).toMatchObject({
        running: false,
        killSwitch: true,
      });
      await h.poll(60_000);
      expect(h.cancel).toHaveBeenCalledTimes(1);
      expect(h.place).toHaveBeenCalledTimes(1);
      expect(h.reduce).not.toHaveBeenCalled();
    }
  );

  it.each(["foreign", "broker-kill-switch"])(
    "%s blocks new placement at Start",
    async blocker => {
      const h = harness();
      h.book(result => {
        if (blocker === "foreign")
          result.orders = [
            remoteFor(seededOrder(), { orderId: "foreign", tag: null }),
          ];
        if (blocker === "broker-kill-switch") result.brokerKillSwitch = true;
      });
      await expect(h.execution.start(user, approval())).rejects.toThrow();
      h.noWrites();
      expect(h.ledger().control?.armed).toBe(0);
      expect(h.ledger().orders).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it.each([
    "unknown",
    "cancel pending",
    "not cancelled",
    "not modified",
    "validation pending",
  ] as const)(
    "ambiguous/refused lifecycle %s never authorizes cancellation or reduction",
    async lifecycle => {
      const h = harness();
      const local = seededOrder();
      h.journal.seed({ ...blankControl(), accountFingerprint: ACCOUNT }, [
        local,
      ]);
      h.book(result => {
        result.orders = [remoteFor(local, { status: lifecycle })];
      });
      await expect(
        h.execution.changeOrder(user, local.clientOrderId, "cancel")
      ).rejects.toThrow(/verified/);
      await expect(
        h.execution.changeOrder(user, local.clientOrderId, "reduce", 3)
      ).rejects.toThrow(/verified/);
      h.noWrites();
    }
  );

  it("mismatched tag or duplicate lifecycle fails closed even for a cancellation", async () => {
    const h = harness();
    const local = seededOrder();
    h.journal.seed({ ...blankControl(), accountFingerprint: ACCOUNT }, [local]);
    h.book(result => {
      result.orders = [
        remoteFor(local),
        remoteFor(local, { orderId: "duplicate" }),
      ];
    });
    await expect(
      h.execution.changeOrder(user, local.clientOrderId, "cancel")
    ).rejects.toThrow(/verified/);
    h.noWrites();
    h.book(result => {
      result.orders = [remoteFor(local, { tag: "foreign-tag" })];
    });
    await expect(
      h.execution.changeOrder(user, local.clientOrderId, "cancel")
    ).rejects.toThrow(/verified/);
    h.noWrites();
  });

  it("15:10 cutoff blocks manual cancellation before a snapshot or mutation", async () => {
    const h = harness();
    h.journal.seed({ ...blankControl(), accountFingerprint: ACCOUNT }, [
      seededOrder(),
    ]);
    vi.setSystemTime(Date.parse("2026-12-02T15:10:00+05:30"));
    await expect(
      h.execution.changeOrder(user, "NSELfixture-tag", "cancel")
    ).rejects.toThrow(/window/);
    h.noBroker();
  });

  it("storage failure produces a fail-closed private status and no broker activity", async () => {
    const h = harness();
    h.journal.failReads();
    expect(await h.status()).toMatchObject({
      storageAvailable: false,
      running: false,
      killSwitch: true,
      blocker: expect.stringMatching(/unavailable/),
      orders: [],
    });
    h.noBroker();
  });
});
