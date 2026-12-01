import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  paperAccounts,
  paperEvents,
  type PaperLedgerState,
} from "../../drizzle/schema";
import type { Quote } from "../../shared/lensMarket";

const fake = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("../db", () => ({ getDb: fake.database }));
import { createPaperFixture, getPaperTicket, submitPaper } from "./paper";

const now = Date.parse("2026-12-01T06:00:00Z");
const owner = 123;
const first = {
  symbol: "RELIANCE",
  side: "buy" as const,
  quantity: 1,
  requestId: "cee96e43-2c4e-45f5-a7ea-c2d6cc917d70",
};
const quote: Quote = {
  symbol: "RELIANCE",
  state: "live",
  price: 100,
  previousClose: 90,
  exchangeAt: now - 1,
  providerAt: now - 1,
  receivedAt: now,
  volume: 300,
  depth: [{ bid: 99.9, ask: 100, bidQty: 50, askQty: 50 }],
  spreadBps: 10.01,
};

// In-memory fluent fixture tests the service's write decisions, not database locking.
function isolatedLedger() {
  let state = createPaperFixture(now);
  let prior: typeof paperEvents.$inferSelect | undefined;
  const saveState = vi.fn(async (next: PaperLedgerState) => {
    state = next;
  });
  const insertEvent = vi.fn(async (event: typeof paperEvents.$inferSelect) => {
    prior = event;
  });
  const select = () => ({
    from: (table: unknown) => ({
      where: () =>
        table === paperAccounts
          ? { for: async () => [{ state }] }
          : { limit: async () => (prior ? [prior] : []) },
    }),
  });
  const tx = {
    select,
    insert: (table: unknown) =>
      table === paperAccounts
        ? { values: () => ({ onDuplicateKeyUpdate: async () => undefined }) }
        : { values: insertEvent },
    update: () => ({
      set: ({ state: next }: { state: PaperLedgerState }) => ({
        where: () => saveState(next),
      }),
    }),
  };
  fake.database.mockResolvedValue({
    transaction: async (run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
    select,
  });
  return { saveState, insertEvent };
}

beforeEach(() => fake.database.mockReset());

describe("paper ticket resolution", () => {
  it("returns the existing fill without querying a newer quote or writing a second event", async () => {
    const { saveState, insertEvent } = isolatedLedger();
    const latest = vi.fn(() => quote);
    const outcome = await submitPaper(owner, first, latest, now);
    expect(outcome.outcome).toBe("filled");
    expect(await getPaperTicket(owner, first.requestId)).toEqual(outcome);
    expect(await submitPaper(owner, first, latest, now + 10)).toEqual(outcome);
    expect(
      await submitPaper(owner, first, latest, now + 20, "close-unresolved")
    ).toEqual(outcome);
    await expect(
      submitPaper(owner, { ...first, quantity: 2 }, latest, now)
    ).rejects.toThrow(/different order/);
    expect(latest).toHaveBeenCalledTimes(1);
    expect(saveState).toHaveBeenCalledTimes(1);
    expect(insertEvent).toHaveBeenCalledTimes(1);
  });

  it("closes a missing ticket without market access and preserves the block for any replay", async () => {
    const { saveState, insertEvent } = isolatedLedger();
    const latest = vi.fn(() => quote);
    expect(await getPaperTicket(owner, first.requestId)).toBeNull();
    const closed = await submitPaper(
      owner,
      first,
      latest,
      now,
      "close-unresolved"
    );
    expect(closed).toMatchObject({
      requestId: first.requestId,
      outcome: "blocked",
      price: null,
      fee: null,
    });
    expect(await submitPaper(owner, first, latest, now + 10)).toEqual(closed);
    expect(latest).not.toHaveBeenCalled();
    expect(saveState).not.toHaveBeenCalled();
    expect(insertEvent).toHaveBeenCalledTimes(1);
  });
});
