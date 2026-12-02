import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { LiveControlRecord, LiveOrderRecord } from "../../drizzle/schema";
import {
  isCancellableLiveOrder,
  LIVE_AGENT_CAPS,
  LIVE_CONFIRMATION,
  isTerminalLiveOrder,
  type LiveAccountSummary,
  type LiveAgentRun,
  type LiveExecutionStatus,
  type LivePendingAction,
  type StartLiveAgent,
} from "../../shared/liveExecution";
import { INSTRUMENTS, istDate } from "../../shared/lensMarket";
import {
  STRATEGY_RULESET_VERSION,
  STRATEGIES,
} from "../../shared/lensStrategy";
import type { AuthenticatedUser } from "../_core/sdk";
import { buildDesk, hasPrivateFeedAccess } from "./desk";
import { disclosureSource } from "./disclosures";
import {
  liveOrderWindow,
  liveRunDeadline,
  pickLiveAction,
} from "./liveAgentPolicy";
import {
  UpstoxBrokerAdapter,
  type BrokerClient,
  type BrokerSnapshot,
} from "./liveBroker";
import { liveConfig, type LiveConfig } from "./liveConfig";
import { reconcileInventory, reconcileOrders } from "./liveReconciliation";
import {
  liveStore,
  type LiveStore,
  type LiveOwnerTransaction,
} from "./liveStore";

const POLL_MS = 5_000;
const LEASE_MS = 22_000;
const SNAPSHOT_FRESH_MS = 5_000;
const ownerError = "The configured private owner is required.";
const uncertain =
  "Broker response or journal outcome is uncertain. Halted; check the official broker order book and reconcile. Do not resend.";
const unavailable =
  "Live storage is unavailable or the control outcome is uncertain. Check the broker directly before any further action.";
const selectable = INSTRUMENTS.filter(
  item => item.kind === "equity" && item.casEligible
);

const dayStart = (ms: number) => Date.parse(`${istDate(ms)}T00:00:00+05:30`);
const deny = (message: string) =>
  new TRPCError({ code: "PRECONDITION_FAILED", message });
const conflict = (message: string) =>
  new TRPCError({ code: "CONFLICT", message });
const storageError = () =>
  new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: unavailable });

function currentSnapshot(snapshot: BrokerSnapshot, now: number) {
  return (
    Number.isSafeInteger(snapshot.startedAt) &&
    Number.isSafeInteger(snapshot.observedAt) &&
    snapshot.startedAt > 0 &&
    snapshot.startedAt <= snapshot.observedAt &&
    snapshot.observedAt <= now &&
    now - snapshot.startedAt < SNAPSHOT_FRESH_MS &&
    istDate(snapshot.startedAt) === istDate(now)
  );
}

function currentBook(desk: ReturnType<typeof buildDesk>, now: number) {
  const { trade, book } = desk.evidence;
  return (
    desk.state === "live" &&
    Boolean(
      book &&
        trade &&
        trade.lastTradeAt <= trade.packetAt &&
        trade.packetAt <= trade.receiptAt &&
        [trade.lastTradeAt, trade.packetAt, trade.receiptAt].every(
          at =>
            Number.isSafeInteger(at) && at > 0 && at <= now && now - at < 5_000
        )
    )
  );
}

function validStart(input: StartLiveAgent) {
  return (
    input.confirmation === LIVE_CONFIRMATION &&
    STRATEGIES.some(strategy => strategy.id === input.strategy) &&
    (input.inputMode === "guarded" || input.inputMode === "market-only") &&
    Number.isSafeInteger(input.expectedRevision) &&
    input.expectedRevision >= 0 &&
    Number.isSafeInteger(input.durationMinutes) &&
    input.durationMinutes >= LIVE_AGENT_CAPS.minDurationMinutes &&
    input.durationMinutes <= LIVE_AGENT_CAPS.durationMinutes &&
    Number.isSafeInteger(input.maxOrderRupees) &&
    input.maxOrderRupees > 0 &&
    input.maxOrderRupees <= LIVE_AGENT_CAPS.maxOrderRupees &&
    Number.isSafeInteger(input.dailyLossRupees) &&
    input.dailyLossRupees > 0 &&
    input.dailyLossRupees <= LIVE_AGENT_CAPS.dailyLossRupees
  );
}

type Active = {
  id: string;
  key: string;
  timer?: ReturnType<typeof setTimeout>;
};
type Prepared = {
  order: LiveOrderRecord;
  action: LivePendingAction;
  revision: number;
};
type Dependencies = {
  store: LiveStore;
  config: () => LiveConfig;
  broker: (config: NonNullable<LiveConfig["broker"]>) => BrokerClient;
  ownerAllowed: typeof hasPrivateFeedAccess;
  desk: typeof buildDesk;
  disclosures: typeof disclosureSource.snapshot;
  refreshDisclosures: typeof disclosureSource.refresh;
  now: () => number;
};

export function createLiveExecution(deps: Dependencies) {
  const workerId = randomUUID();
  const running = new Map<number, Active>();
  const busy = new Set<number>();

  function owner(user: AuthenticatedUser) {
    if (
      !deps.ownerAllowed(user) ||
      !Number.isSafeInteger(user.id) ||
      user.id <= 0
    )
      throw new TRPCError({ code: "FORBIDDEN", message: ownerError });
    return user.id;
  }

  function stopLocal(id: number) {
    clearTimeout(running.get(id)?.timer);
    running.delete(id);
  }

  function isRunning(row: LiveControlRecord | null, now: number) {
    return Boolean(
      row &&
        row.armed === 1 &&
        row.killSwitch === 0 &&
        row.run &&
        row.workerUntil !== null &&
        row.workerUntil > now &&
        row.run.startedAt <= now &&
        row.run.until > now
    );
  }

  function ownsRun(
    row: LiveControlRecord,
    active: Active,
    key: string,
    now: number
  ) {
    return (
      isRunning(row, now) &&
      row.run?.workerId === workerId &&
      row.run.id === active.id &&
      active.key === key &&
      running.get(row.userId) === active
    );
  }

  function scope(tx: LiveOwnerTransaction, conf: LiveConfig) {
    if (!conf.broker || !conf.accountFingerprint)
      throw deny(
        "Configure the separate broker trading token and expected account ID."
      );
    if (
      tx.control.accountFingerprint &&
      tx.control.accountFingerprint !== conf.accountFingerprint
    )
      throw deny(
        "This workspace is bound to a different broker account. Orders are blocked; review the broker and stored account before migrating."
      );
    return conf.accountFingerprint;
  }

  async function exclusive<T>(id: number, work: () => Promise<T>) {
    if (busy.has(id))
      throw conflict(
        "A broker check or order action is already in progress. Refresh its status before continuing."
      );
    busy.add(id);
    try {
      return await work();
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      throw storageError();
    } finally {
      busy.delete(id);
    }
  }

  async function snapshot(client: BrokerClient) {
    try {
      return await client.snapshot();
    } catch {
      throw deny(
        "Could not verify the Upstox account snapshot. Check credentials, registered IP, broker status and permissions."
      );
    }
  }

  async function lockedSync(
    tx: LiveOwnerTransaction,
    conf: LiveConfig,
    result: BrokerSnapshot,
    now: number
  ) {
    const fingerprint = scope(tx, conf);
    if (
      !currentSnapshot(result, now) ||
      (tx.control.reconciledAt ?? 0) > result.observedAt
    )
      throw deny(
        "Broker snapshot expired or arrived out of order. No order was sent."
      );
    const today = dayStart(now);
    const local = await tx.relevant(today);
    if (
      local.length > 250 ||
      local.some(record => record.accountFingerprint !== fingerprint)
    )
      throw deny(
        "The journal has legacy, unbound, or too many unresolved orders. Review it against the broker before operating."
      );
    const priorExposure = await tx.hasPriorExposure(today);
    const reconciliation = reconcileOrders(local, result, now);
    for (const { id, patch } of reconciliation.updates) {
      await tx.updateOrder(id, patch);
      const record = reconciliation.orders.find(order => order.id === id);
      await tx.audit(
        "broker_order_observed",
        now,
        {
          status: record?.status,
          quantity: record?.quantity,
          confirmedFilledQuantity: record?.filledQuantity,
          actionPending: Boolean(record?.pendingAction),
          brokerOrderId: record?.brokerOrderId,
        },
        record?.clientOrderId
      );
    }
    const account: LiveAccountSummary = {
      availableCashPaise: result.availableCashPaise,
      orderCount: result.orders.length,
      openOrders: result.orders.filter(
        order => !isTerminalLiveOrder(order.status)
      ).length,
      tradeCount: result.trades.length,
      positionCount: result.positions.filter(
        position => position.quantity !== 0
      ).length,
      holdingsCount: result.holdings.length,
      brokerKillSwitch: result.brokerKillSwitch,
      dayPnlPaise: result.positions
        .filter(position => position.instrumentToken.startsWith("NSE_EQ|"))
        .reduce((sum, p) => sum + p.realisedPaise + p.unrealisedPaise, 0),
      automationBlock:
        reconciliation.blocker ??
        (priorExposure
          ? "The journal shows unmatched fills from an earlier session. Review official broker records; this pilot cannot resume across trading days."
          : null) ??
        (result.brokerKillSwitch
          ? "Upstox reports that the NSE equity segment is blocked."
          : !result.sellAuthorized
            ? "Automated delivery sales require Upstox-confirmed POA or DDPI."
            : null),
    };
    await tx.updateControl({
      accountFingerprint: fingerprint,
      accountSummary: account,
      reconciledAt: result.observedAt,
    });
    return { ...reconciliation, account };
  }

  async function status(user: AuthenticatedUser): Promise<LiveExecutionStatus> {
    const id = owner(user);
    let row: LiveControlRecord | null = null;
    let orders: LiveOrderRecord[] = [];
    let storageAvailable = true;
    try {
      ({ control: row, orders } = await deps.store.read(
        id,
        dayStart(deps.now())
      ));
    } catch {
      storageAvailable = false;
    }
    const conf = deps.config();
    const now = deps.now();
    const accountMatches = Boolean(
      conf.accountFingerprint &&
        row?.accountFingerprint === conf.accountFingerprint
    );
    const workerStillLocal =
      row?.run?.workerId !== workerId || running.get(id)?.id === row?.run?.id;
    const live =
      isRunning(row, now) &&
      workerStillLocal &&
      accountMatches &&
      !conf.startBlock;
    const expired = row?.armed === 1 && !live;
    const { workerId: _internalId, ...run } =
      row?.run ?? ({} as NonNullable<LiveControlRecord["run"]>);
    const blocker = !storageAvailable
      ? "Live journal unavailable. Apply the pending migrations on an approved private database first."
      : (conf.startBlock ??
        (row?.accountFingerprint && !accountMatches
          ? "This workspace is bound to a different broker account."
          : null) ??
        (accountMatches ? row?.accountSummary?.automationBlock : null) ??
        (liveRunDeadline(now, LIVE_AGENT_CAPS.minDurationMinutes) === null
          ? "Outside the pilot's NSE start window."
          : null));
    return {
      ownerId: id,
      serverAt: now,
      configured: Boolean(conf.broker),
      enabled: conf.enabled,
      analyticsConfigured: conf.analyticsConfigured,
      filingsEnabled: conf.filingsEnabled,
      brokerAccepted: conf.brokerAccepted,
      storageAvailable,
      running: live,
      killSwitch: !live || row?.killSwitch !== 0,
      revision: row?.revision ?? 0,
      blocker,
      lastError: expired
        ? "The last worker is no longer active. Check for working broker orders before restarting."
        : (row?.lastError ?? null),
      reconciledAt: accountMatches ? (row?.reconciledAt ?? null) : null,
      account: accountMatches ? (row?.accountSummary ?? null) : null,
      run: row?.run && accountMatches ? run : null,
      decision: accountMatches ? (row?.lastDecision ?? null) : null,
      orders: orders
        .filter(
          record =>
            accountMatches &&
            record.accountFingerprint === conf.accountFingerprint
        )
        .map(record => ({
          clientOrderId: record.clientOrderId,
          brokerOrderId: record.brokerOrderId,
          symbol: record.symbol,
          side: record.side,
          quantity: record.quantity,
          price: record.price,
          status: record.status,
          filledQuantity: record.filledQuantity,
          averagePrice: record.averagePrice,
          requestedAt: record.requestedAt,
          lastError: record.lastError,
          actionPending: Boolean(record.pendingAction),
        })),
    };
  }

  async function haltOwned(
    id: number,
    event: string,
    reason: string | null,
    expectedRunId?: string
  ) {
    if (!expectedRunId || running.get(id)?.id === expectedRunId) stopLocal(id);
    await deps.store.locked(id, !expectedRunId, async tx => {
      const row = tx.control;
      if (
        expectedRunId &&
        (row.run?.id !== expectedRunId ||
          row.run.workerId !== workerId ||
          row.armed !== 1)
      )
        return;
      await tx.updateControl({
        armed: 0,
        killSwitch: 1,
        workerUntil: null,
        revision: row.revision + 1,
        lastError: reason ?? row.lastError,
      });
      await tx.audit(event, deps.now(), { runId: row.run?.id ?? null, reason });
    });
  }

  async function halt(user: AuthenticatedUser) {
    const id = owner(user);
    try {
      await haltOwned(id, "owner_halt", null);
    } catch {
      throw storageError();
    }
    return status(user);
  }

  async function reconcile(user: AuthenticatedUser) {
    const id = owner(user);
    return exclusive(id, async () => {
      const conf = deps.config();
      if (!conf.broker)
        throw deny(
          "Configure the separate broker trading token and expected account ID first."
        );
      const result = await snapshot(deps.broker(conf.broker));
      const active = running.get(id);
      const blocker = await deps.store.locked(id, true, async tx => {
        const now = deps.now();
        if (conf.configKey !== deps.config().configKey)
          throw deny("Broker configuration changed during reconciliation.");
        if (
          isRunning(tx.control, now) &&
          (!active || tx.control.run?.id !== active.id)
        )
          throw conflict(
            "Use the active worker's status, or halt it before running a manual broker check."
          );
        const synced = await lockedSync(tx, conf, result, now);
        const message = synced.account.automationBlock;
        if (message && tx.control.armed === 1) {
          await tx.updateControl({
            armed: 0,
            killSwitch: 1,
            workerUntil: null,
            revision: tx.control.revision + 1,
            lastError: message,
          });
        } else if (!message) await tx.updateControl({ lastError: null });
        await tx.audit("owner_broker_check", now, {
          orderCount: result.orders.length,
          tradeCount: result.trades.length,
          blocked: Boolean(message),
        });
        return message;
      });
      if (blocker) stopLocal(id);
      return status(user);
    });
  }

  function queue(user: AuthenticatedUser, active: Active, delay: number) {
    if (running.get(user.id) !== active) return;
    active.timer = setTimeout(() => {
      void cycle(user, active);
    }, delay);
    active.timer.unref?.();
  }

  async function start(user: AuthenticatedUser, input: StartLiveAgent) {
    const id = owner(user);
    if (!validStart(input))
      throw deny(
        "Choose a supported strategy, duration and risk budget, then type the real-money confirmation."
      );
    const instrument = selectable.find(item => item.symbol === input.symbol);
    if (!instrument) throw deny("Choose an allowlisted NSE cash equity.");
    return exclusive(id, async () => {
      const conf = deps.config();
      if (conf.startBlock || !conf.broker)
        throw deny(conf.startBlock ?? "Broker configuration is missing.");
      if (input.inputMode === "guarded" && !conf.filingsEnabled)
        throw deny(
          "Guarded mode requires permission to use company filings for live entry decisions. No fallback is applied."
        );
      const before = deps.now();
      if (liveRunDeadline(before, input.durationMinutes) === null)
        throw deny("The NSE start window is closed.");
      if (!currentBook(deps.desk(instrument.symbol, true, before), before))
        throw deny(
          "Wait for a qualified real-time NSE trade and order book before starting."
        );
      const client = deps.broker(conf.broker);
      const [result, details] = await Promise.all([
        snapshot(client),
        client.instrument(instrument.key).catch(() => {
          throw deny(
            "Could not verify the selected NSE instrument's current trading rules."
          );
        }),
      ]);
      const outcome = await deps.store.locked(id, true, async tx => {
        const now = deps.now();
        if (
          deps.config().configKey !== conf.configKey ||
          !deps.ownerAllowed(user)
        )
          throw deny("Owner or runtime configuration changed before start.");
        if (
          tx.control.revision !== input.expectedRevision ||
          isRunning(tx.control, now)
        )
          throw conflict(
            "Live controls changed. Refresh the desk before starting another run."
          );
        const until = liveRunDeadline(now, input.durationMinutes);
        if (
          until === null ||
          !currentBook(deps.desk(instrument.symbol, true, now), now)
        )
          throw deny(
            "The live NSE window or market evidence expired before start."
          );
        const synced = await lockedSync(tx, conf, result, now);
        const inventory = reconcileInventory(
          synced.orders,
          result,
          instrument.symbol,
          instrument.key,
          now
        );
        const problem =
          synced.account.automationBlock ??
          inventory.blocker ??
          (inventory.openOrder
            ? "Resolve the working broker order before starting another run."
            : null) ??
          (inventory.quantity > 0 && tx.control.run?.strategy !== input.strategy
            ? "Choose the strategy that opened today's remaining agent position."
            : null);
        if (problem) {
          await tx.updateControl({ lastError: problem });
          return { problem } as const;
        }
        const run = {
          id: randomUUID(),
          workerId,
          startedAt: now,
          until,
          symbol: instrument.symbol,
          instrumentToken: instrument.key,
          strategy: input.strategy,
          inputMode: input.inputMode,
          maxOrderRupees: input.maxOrderRupees,
          dailyLossRupees: input.dailyLossRupees,
          tickPaise: details.tickPaise,
          freezeQuantity: details.freezeQuantity,
        };
        await tx.updateControl({
          armed: 1,
          killSwitch: 0,
          run,
          lastDecision: null,
          lastError: null,
          revision: tx.control.revision + 1,
          workerUntil: now + LEASE_MS,
        });
        await tx.audit("owner_approved_live_run", now, {
          runId: run.id,
          symbol: run.symbol,
          strategy: run.strategy,
          ruleset: STRATEGY_RULESET_VERSION,
          inputMode: run.inputMode,
          until,
          maxOrderRupees: run.maxOrderRupees,
          dailyLossRupees: run.dailyLossRupees,
        });
        return { run } as const;
      });
      if ("problem" in outcome && outcome.problem) throw deny(outcome.problem);
      if (!outcome.run) throw storageError();
      stopLocal(id);
      const active: Active = { id: outcome.run.id, key: conf.configKey };
      running.set(id, active);
      queue(user, active, 0);
      return status(user);
    });
  }

  async function applyBrokerAction(
    user: AuthenticatedUser,
    conf: LiveConfig,
    client: BrokerClient,
    result: BrokerSnapshot,
    prepared: Prepared,
    permit: (tx: LiveOwnerTransaction, now: number) => boolean
  ) {
    const { order, action } = prepared;
    type Outcome = { orderId: string; latencyMs: number | null } | null;
    const slot: { ack?: Promise<Outcome> } = {};
    const matching = (record?: LiveOrderRecord) =>
      record?.pendingAction?.kind === action.kind &&
      record.pendingAction.at === action.at &&
      record.pendingAction.quantity === action.quantity;
    let fenceFailed = false;
    try {
      // The intent was committed before this fence. A halt that acquired the row lock first blocks
      // dispatch. Initiate at most one request under the lock; release before waiting on the network.
      await deps.store.locked(user.id, false, async tx => {
        const current = await tx.find(order.clientOrderId);
        const now = deps.now();
        if (!current || !matching(current)) return;
        const stillAllowed =
          deps.ownerAllowed(user) &&
          deps.config().configKey === conf.configKey &&
          !conf.writeBlock &&
          tx.control.revision === prepared.revision &&
          liveOrderWindow(now) &&
          currentSnapshot(result, now) &&
          permit(tx, now);
        if (!stillAllowed) {
          await tx.updateOrder(order.id, {
            pendingAction: null,
            updatedAt: now,
            ...(action.kind === "place" ? { status: "not sent" as const } : {}),
            lastError:
              "Authorization, time or evidence changed before dispatch.",
          });
          await tx.audit(
            "broker_request_not_sent",
            now,
            { kind: action.kind },
            order.clientOrderId
          );
          return;
        }
        const request =
          action.kind === "place"
            ? client.place({
                instrumentToken: order.instrumentToken,
                side: order.side,
                quantity: order.quantity,
                pricePaise: Math.round(Number(order.price) * 100),
                tag: order.clientOrderId,
              })
            : action.kind === "cancel"
              ? client.cancel(order.brokerOrderId!)
              : client.reduce({
                  orderId: order.brokerOrderId!,
                  quantity: action.quantity!,
                  pricePaise: Math.round(Number(order.price) * 100),
                });
        slot.ack = request.then(
          ack =>
            order.brokerOrderId && order.brokerOrderId !== ack.orderId
              ? null
              : ack,
          () => null
        );
      });
    } catch {
      // Even if DB COMMIT failed, a dispatched request can still reach Upstox. Never retry.
      if (!slot.ack) throw storageError();
      fenceFailed = true;
    }
    if (!slot.ack) return false;
    const ack = await slot.ack;
    try {
      await deps.store.locked(user.id, false, async tx => {
        const current = await tx.find(order.clientOrderId);
        if (!current || !matching(current)) return;
        const now = deps.now();
        if (!ack) {
          stopLocal(user.id);
          await tx.updateOrder(order.id, {
            status: "unknown",
            lastError: uncertain,
            updatedAt: now,
          });
          await tx.updateControl({
            armed: 0,
            killSwitch: 1,
            revision: tx.control.revision + 1,
            workerUntil: null,
            lastError: uncertain,
          });
          await tx.audit(
            "broker_action_uncertain",
            now,
            { kind: action.kind },
            order.clientOrderId
          );
        } else {
          await tx.updateOrder(order.id, {
            brokerOrderId: current.brokerOrderId ?? ack.orderId,
            updatedAt: now,
          });
          await tx.audit(
            "broker_acknowledged_not_fill",
            now,
            {
              kind: action.kind,
              brokerOrderId: ack.orderId,
              brokerProcessingMs: ack.latencyMs,
            },
            order.clientOrderId
          );
        }
      });
    } catch {
      stopLocal(user.id);
      try {
        await haltOwned(user.id, "broker_journal_write_failed", unavailable);
      } catch {
        /* The existing lease expires; the committed pending record blocks retrial. */
      }
      throw storageError();
    }
    if (!ack)
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: uncertain,
      });
    if (fenceFailed) {
      await haltOwned(user.id, "broker_fence_outcome_uncertain", unavailable);
      throw storageError();
    }
    return true;
  }

  async function cycle(user: AuthenticatedUser, active: Active) {
    const id = user.id;
    if (running.get(id) !== active) return;
    if (busy.has(id)) {
      queue(user, active, 1_000);
      return;
    }
    try {
      await exclusive(id, async () => {
        const conf = deps.config();
        if (
          !deps.ownerAllowed(user) ||
          running.get(id) !== active ||
          active.key !== conf.configKey ||
          conf.startBlock ||
          !conf.broker
        )
          throw deny(
            "Owner or live-agent configuration changed. The run stopped."
          );
        const before = deps.now();
        const { control } = await deps.store.read(id, dayStart(before));
        if (
          !control ||
          !ownsRun(control, active, conf.configKey, before) ||
          !control.run ||
          !liveOrderWindow(before)
        )
          throw deny(
            "The live run expired, was halted, or the worker missed its heartbeat."
          );
        if (control.run.inputMode === "guarded")
          void Promise.resolve(deps.refreshDisclosures()).catch(
            () => undefined
          );
        const client = deps.broker(conf.broker);
        const result = await snapshot(client);
        const outcome = await deps.store.locked(id, false, async tx => {
          const now = deps.now();
          const row = tx.control;
          if (
            !ownsRun(row, active, conf.configKey, now) ||
            !row.run ||
            !liveOrderWindow(now)
          )
            throw deny("Run no longer owns the live lease.");
          const run = row.run;
          const synced = await lockedSync(tx, conf, result, now);
          const inventory = reconcileInventory(
            synced.orders,
            result,
            run.symbol,
            run.instrumentToken,
            now
          );
          const blocker = synced.account.automationBlock ?? inventory.blocker;
          const decide = (at: number) =>
            pickLiveAction({
              run,
              now: at,
              snapshot: result,
              inventory,
              desk: deps.desk(run.symbol, true, at),
              disclosures:
                run.inputMode === "guarded" ? deps.disclosures(at) : undefined,
              cancelForSafety: Boolean(blocker),
            });
          const candidate = decide(now);
          const canCancel =
            candidate.action === "cancel" &&
            synced.cancellableIds.has(candidate.clientOrderId);
          const decision =
            (blocker && !canCancel) ||
            (candidate.action === "cancel" && !canCancel)
              ? ({
                  action: "wait",
                  reason:
                    blocker ??
                    "The broker order could not be independently verified for cancellation.",
                } as const)
              : candidate;
          const previousDecision = row.lastDecision;
          await tx.updateControl({
            lastDecision: {
              action: decision.action,
              reason: decision.reason,
              at: now,
              symbol: run.symbol,
            },
            workerUntil: now + LEASE_MS,
          });
          if (
            previousDecision?.reason !== decision.reason ||
            previousDecision.action !== decision.action
          )
            await tx.audit("live_decision", now, {
              runId: run.id,
              symbol: run.symbol,
              action: decision.action,
              reason: decision.reason,
            });
          if (decision.action === "wait") return blocker ? { blocker } : {};
          const revision = row.revision;
          if (decision.action === "cancel") {
            const order = synced.orders.find(
              item => item.clientOrderId === decision.clientOrderId
            );
            if (
              !order ||
              !order.brokerOrderId ||
              order.pendingAction ||
              !isCancellableLiveOrder(order.status)
            )
              return blocker ? { blocker } : {};
            const action: LivePendingAction = { kind: "cancel", at: now };
            await tx.updateOrder(order.id, {
              pendingAction: action,
              updatedAt: now,
            });
            await tx.audit(
              "broker_cancel_reserved",
              now,
              { runId: run.id, brokerOrderId: order.brokerOrderId },
              order.clientOrderId
            );
            return {
              prepared: { order, action, revision },
              stopAfterAction: blocker,
              verify: (at: number) => {
                const candidate = decide(at);
                return (
                  candidate.action === "cancel" &&
                  candidate.clientOrderId === order.clientOrderId
                );
              },
            };
          }
          const key =
            decision.action === "buy"
              ? `${dayStart(now)}:entry`
              : `${Math.floor(now / 60_000)}:exit:${run.instrumentToken}`;
          const tag = `NSEL${createHash("sha256").update(`${conf.accountFingerprint}:${key}`).digest("hex").slice(0, 32)}`;
          if (await tx.find(tag)) return {};
          const action: LivePendingAction = { kind: "place", at: now };
          const order: LiveOrderRecord = {
            id: randomUUID(),
            userId: id,
            clientOrderId: tag,
            brokerOrderId: null,
            symbol: run.symbol,
            instrumentToken: run.instrumentToken,
            side: decision.action,
            quantity: decision.quantity,
            product: "D",
            orderType: "LIMIT",
            price: (decision.pricePaise / 100).toFixed(2),
            status: "put order req received",
            filledQuantity: 0,
            averagePrice: null,
            lastError: null,
            requestedAt: now,
            updatedAt: now,
            accountFingerprint: conf.accountFingerprint,
            pendingAction: action,
            fillReceipts: null,
          };
          await tx.insertOrder(order);
          const { evidence } = deps.desk(run.symbol, true, now);
          await tx.audit(
            "broker_order_reserved",
            now,
            {
              runId: run.id,
              side: order.side,
              symbol: order.symbol,
              quantity: order.quantity,
              pricePaise: decision.pricePaise,
              candleAt: evidence.features?.closeAt ?? null,
              packetAt: evidence.trade?.packetAt ?? null,
              reason: decision.reason,
            },
            order.clientOrderId
          );
          return {
            prepared: { order, action, revision },
            verify: (at: number) => {
              const candidate = decide(at);
              return (
                candidate.action === decision.action &&
                candidate.quantity === decision.quantity &&
                candidate.pricePaise === decision.pricePaise
              );
            },
          };
        });
        if (outcome.blocker) throw deny(outcome.blocker);
        if (outcome.prepared && outcome.verify) {
          const verify = outcome.verify;
          await applyBrokerAction(
            user,
            conf,
            client,
            result,
            outcome.prepared,
            (tx, now) =>
              ownsRun(tx.control, active, conf.configKey, now) &&
              liveOrderWindow(now) &&
              verify(now)
          );
        }
        if (outcome.stopAfterAction) throw deny(outcome.stopAfterAction);
      });
    } catch (error) {
      const reason = error instanceof TRPCError ? error.message : unavailable;
      try {
        await haltOwned(id, "worker_halted", reason, active.id);
      } catch {
        if (running.get(id) === active) stopLocal(id);
      }
    }
    queue(user, active, POLL_MS);
  }

  async function changeOrder(
    user: AuthenticatedUser,
    clientOrderId: string,
    kind: "cancel" | "reduce",
    quantity?: number
  ) {
    const id = owner(user);
    return exclusive(id, async () => {
      const conf = deps.config();
      if (conf.writeBlock || !conf.broker)
        throw deny(conf.writeBlock ?? "Broker configuration is missing.");
      if (!liveOrderWindow(deps.now()))
        throw deny(
          "Outside the pilot's broker action window. Use the official Upstox app for a working order."
        );
      const client = deps.broker(conf.broker);
      const result = await snapshot(client);
      const active = running.get(id);
      const outcome = await deps.store.locked(id, false, async tx => {
        const now = deps.now();
        if (conf.configKey !== deps.config().configKey)
          throw deny("Broker configuration changed during the order check.");
        if (
          isRunning(tx.control, now) &&
          (!active || tx.control.run?.id !== active.id)
        )
          throw conflict(
            "Halt the other worker before changing an order from this session."
          );
        const synced = await lockedSync(tx, conf, result, now);
        const order = synced.orders.find(
          record => record.clientOrderId === clientOrderId
        );
        if (
          !order ||
          !order.brokerOrderId ||
          !synced.cancellableIds.has(clientOrderId)
        )
          return {
            problem:
              "Only a freshly verified working agent order with no unresolved action can be changed.",
          } as const;
        if (kind === "reduce" && synced.account.automationBlock)
          return { problem: synced.account.automationBlock } as const;
        if (kind === "reduce") {
          const inventory = reconcileInventory(
            synced.orders,
            result,
            order.symbol,
            order.instrumentToken,
            now
          );
          if (inventory.blocker) return { problem: inventory.blocker } as const;
        }
        if (
          kind === "reduce" &&
          (!active ||
            !ownsRun(tx.control, active, conf.configKey, now) ||
            !liveOrderWindow(now) ||
            result.brokerKillSwitch ||
            !Number.isSafeInteger(quantity) ||
            quantity! <= order.filledQuantity ||
            quantity! >= order.quantity)
        )
          return {
            problem:
              "Only reducing an active order above its already filled quantity, at the same price, is allowed.",
          } as const;
        const action: LivePendingAction = {
          kind,
          at: now,
          ...(kind === "reduce" ? { quantity } : {}),
        };
        await tx.updateOrder(order.id, {
          pendingAction: action,
          updatedAt: now,
        });
        await tx.audit(
          "owner_broker_action_reserved",
          now,
          { kind, quantity, brokerOrderId: order.brokerOrderId },
          order.clientOrderId
        );
        return {
          prepared: { order, action, revision: tx.control.revision },
        } as const;
      });
      if ("problem" in outcome && outcome.problem) throw deny(outcome.problem);
      if (!outcome.prepared) throw storageError();
      const dispatched = await applyBrokerAction(
        user,
        conf,
        client,
        result,
        outcome.prepared,
        (tx, now) =>
          kind === "cancel" ||
          Boolean(
            active &&
              ownsRun(tx.control, active, conf.configKey, now) &&
              liveOrderWindow(now)
          )
      );
      if (!dispatched)
        throw deny(
          "The broker request was not sent because authorization or the action window changed. Check the current order in Upstox."
        );
      return status(user);
    });
  }

  return { status, start, halt, reconcile, changeOrder };
}

export const liveExecution = createLiveExecution({
  store: liveStore,
  config: liveConfig,
  broker: config => new UpstoxBrokerAdapter(config),
  desk: buildDesk,
  ownerAllowed: hasPrivateFeedAccess,
  disclosures: disclosureSource.snapshot,
  refreshDisclosures: disclosureSource.refresh,
  now: Date.now,
});
