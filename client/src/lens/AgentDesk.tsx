import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Activity,
  ArrowUpRight,
  Check,
  Clock3,
  Eye,
  FileCheck2,
  GitBranch,
  LockKeyhole,
  OctagonX,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import {
  isCancellableLiveOrder,
  LIVE_AGENT_CAPS,
  LIVE_CONFIRMATION,
  LIVE_CANCEL_CONFIRMATION,
  type LiveExecutionStatus,
} from "@shared/liveExecution";
import { AGENT_UNIVERSE } from "@shared/lensAgent";
import { STRATEGIES, type StrategyId } from "@shared/lensStrategy";
import DecisionPreview from "./DecisionPreview";
import type { PreviewMarket } from "./decisionPreviewModel";
import { clockTime, dayTime, money } from "./format";
import { useReceiptAge } from "./receiptClock";
import "./agent.css";

const RECEIPT_TTL_MS = 8_000;
const CANCEL_CONFIRMATION = LIVE_CANCEL_CONFIRMATION;
const stamp = (at: number | null | undefined) =>
  at != null && Number.isFinite(at)
    ? `${dayTime.format(at)} IST`
    : "Not checked";
const cash = (paise: number | null | undefined) =>
  money(paise == null ? null : paise / 100);

export default function AgentDesk({
  ownerId,
  signedIn,
  signIn,
  openSetup,
  now,
  selectedSymbol = "RELIANCE",
  previewMarket,
  selectPreviewSymbol,
}: {
  ownerId?: number;
  signedIn: boolean;
  signIn: () => void;
  openSetup: () => void;
  now: number;
  selectedSymbol?: string;
  previewMarket: PreviewMarket;
  selectPreviewSymbol: (symbol: string) => void;
}) {
  // Home remounts this view when workspace access changes. A cached receipt
  // from an earlier mount is never authorization for an account or a Start.
  const allowed = signedIn && ownerId !== undefined;
  const [mountedAt] = useState(Date.now);
  const mounted = useRef(true);
  const ownerRef = useRef(ownerId);
  ownerRef.current = ownerId;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const statusQuery = trpc.lens.liveStatus.useQuery(undefined, {
    enabled: allowed,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 3_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const utils = trpc.useUtils();
  const reconcile = trpc.lens.liveReconcile.useMutation({ retry: false });
  const start = trpc.lens.liveStart.useMutation({ retry: false });
  const halt = trpc.lens.liveHalt.useMutation({ retry: false });
  const cancel = trpc.lens.liveCancel.useMutation({ retry: false });
  const [symbol, setSymbol] = useState(() =>
    AGENT_UNIVERSE.some(item => item.symbol === selectedSymbol)
      ? selectedSymbol
      : "RELIANCE"
  );
  const [strategy, setStrategy] = useState<StrategyId>("trend");
  // No silent downgrade: missing filings leave Guarded blocked until the owner
  // deliberately selects Market-only for a new run.
  const [inputMode, setInputMode] = useState<"guarded" | "market-only">(
    "guarded"
  );
  const [maxOrder, setMaxOrder] = useState("1000");
  const [dailyLoss, setDailyLoss] = useState("350");
  const [duration, setDuration] = useState("15");
  const [confirmation, setConfirmation] = useState("");
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelConfirmation, setCancelConfirmation] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [operationPending, setOperationPending] = useState(false);
  const requestBusy = useRef(false);
  const haltBusy = useRef(false);
  const operation = useRef(0);
  const accessLost = [
    statusQuery.error,
    start.error,
    halt.error,
    cancel.error,
    reconcile.error,
  ].some(
    error =>
      error?.data?.code === "UNAUTHORIZED" || error?.data?.code === "FORBIDDEN"
  );
  const receipt: LiveExecutionStatus | undefined =
    allowed &&
    !accessLost &&
    statusQuery.data?.ownerId === ownerId &&
    !statusQuery.isPlaceholderData &&
    statusQuery.dataUpdatedAt >= mountedAt &&
    Number.isFinite(statusQuery.data.serverAt) &&
    statusQuery.data.serverAt > 0
      ? statusQuery.data
      : undefined;
  const receiptAge = useReceiptAge(statusQuery.dataUpdatedAt, now);
  const fresh = Boolean(
    receipt && !statusQuery.isError && receiptAge < RECEIPT_TTL_MS
  );
  const current = fresh ? receipt : undefined;
  const account = current?.account;
  const run = current?.run;
  const serverNow = current
    ? Math.max(now, current.serverAt + receiptAge)
    : now;
  const running = Boolean(current?.running);
  const busy =
    operationPending ||
    start.isPending ||
    reconcile.isPending ||
    cancel.isPending ||
    halt.isPending;
  const limitsValid =
    Number.isInteger(Number(maxOrder)) &&
    Number(maxOrder) > 0 &&
    Number(maxOrder) <= LIVE_AGENT_CAPS.maxOrderRupees &&
    Number.isInteger(Number(dailyLoss)) &&
    Number(dailyLoss) > 0 &&
    Number(dailyLoss) <= LIVE_AGENT_CAPS.dailyLossRupees &&
    Number.isInteger(Number(duration)) &&
    Number(duration) >= LIVE_AGENT_CAPS.minDurationMinutes &&
    Number(duration) <= LIVE_AGENT_CAPS.durationMinutes;
  const checks = [
    {
      label: "Private owner scope",
      ok: allowed && !accessLost,
      detail:
        "Only the configured owner can see account receipts or authorize orders.",
    },
    {
      label: "Fresh server connection",
      ok: fresh,
      detail:
        "A current, owner-matched receipt is required. Cached state is not permission.",
    },
    {
      label: "Broker credentials",
      ok: Boolean(current?.configured),
      detail:
        "Real order credentials must be configured securely on the server.",
    },
    {
      label: "Live execution enabled",
      ok: Boolean(current?.enabled),
      detail: "The server must explicitly enable real-money execution.",
    },
    {
      label: "Broker access accepted",
      ok: Boolean(current?.brokerAccepted),
      detail: "Broker authorization and required terms must be accepted.",
    },
    {
      label: "Durable order storage",
      ok: Boolean(current?.storageAvailable),
      detail: "Order requests and broker receipts must be durably recorded.",
    },
    {
      label: "Analytics credential configured",
      ok: Boolean(current?.analyticsConfigured),
      detail:
        "The read-only Analytics token is separate. Start rechecks for a fresh trade and book.",
    },
    {
      label: "Broker account reconciled",
      ok: Boolean(account && current?.reconciledAt != null),
      detail:
        "Check funds, orders, trades, positions and holdings before starting.",
    },
    {
      label: "Safety interlocks clear",
      ok: Boolean(
        current &&
          account &&
          !account.brokerKillSwitch &&
          !account.automationBlock
      ),
      detail:
        account?.automationBlock ??
        "Broker kill switch and broker safety restrictions must be clear. A confirmed Start releases the app-local halt for this bounded run.",
    },
    {
      label:
        inputMode === "guarded"
          ? "Licensed filings guard"
          : "Explicit market-only policy",
      ok: inputMode === "market-only" || Boolean(current?.filingsEnabled),
      detail:
        inputMode === "guarded"
          ? "Licensed, configured filings are required. No automatic fallback."
          : "Owner selected a new run without the issuer-filings entry veto.",
    },
  ];
  const ready =
    checks.every(check => check.ok) &&
    !current?.blocker &&
    !running &&
    !uncertain &&
    !busy;
  const canStart = ready && limitsValid && confirmation === LIVE_CONFIRMATION;
  const policyLocked =
    !allowed || accessLost || !fresh || running || uncertain || busy;
  // A lost connection must not disable the owner's emergency halt attempt.
  const canHalt = allowed && !accessLost && !halt.isPending;
  const health =
    !allowed || accessLost
      ? "Owner locked"
      : uncertain
        ? "Outcome uncertain"
        : !fresh
          ? statusQuery.isError
            ? "Connection unavailable"
            : receipt
              ? "Receipt expired"
              : "Checking status"
          : running
            ? "Agent running"
            : current?.blocker
              ? "Start blocked"
              : ready
                ? "Ready for consent"
                : "Setup required";

  async function control(
    kind: "start" | "halt" | "reconcile" | "cancel",
    event?: FormEvent
  ) {
    event?.preventDefault();
    if (!allowed || accessLost) return;
    if (kind === "halt" ? haltBusy.current : requestBusy.current) return;
    if (kind === "start" && !canStart) return;
    if (kind === "reconcile" && (!current?.configured || busy || uncertain))
      return;
    const order = current?.orders.find(item => item.clientOrderId === cancelId);
    if (
      kind === "cancel" &&
      (!fresh ||
        busy ||
        uncertain ||
        !order?.brokerOrderId ||
        !isCancellableLiveOrder(order.status) ||
        order.actionPending ||
        cancelConfirmation !== CANCEL_CONFIRMATION)
    )
      return;
    const owner = ownerId;
    const ticket = ++operation.current;
    if (kind === "halt") haltBusy.current = true;
    else requestBusy.current = true;
    setOperationPending(true);
    if (kind !== "reconcile") setUncertain(true);
    setNotice(
      kind === "halt"
        ? "Halt requested. Do not assume automation stopped until the server confirms. Existing broker orders and positions are unchanged."
        : kind === "start"
          ? "Start requested. Do not submit again; waiting for the authoritative server receipt."
          : kind === "cancel"
            ? "Cancellation requested. The broker may fill all or part of this order before it confirms cancellation."
            : "Checking the real broker account. This does not start the agent or submit an order."
    );
    setConfirmation("");
    try {
      await utils.lens.liveStatus.cancel();
      let acknowledged: LiveExecutionStatus | undefined;
      if (kind === "start")
        acknowledged = await start.mutateAsync({
          symbol,
          strategy,
          inputMode,
          maxOrderRupees: Number(maxOrder),
          dailyLossRupees: Number(dailyLoss),
          durationMinutes: Number(duration),
          expectedRevision: current!.revision,
          confirmation: LIVE_CONFIRMATION,
        });
      else if (kind === "halt") acknowledged = await halt.mutateAsync();
      else if (kind === "reconcile") await reconcile.mutateAsync();
      else
        acknowledged = await cancel.mutateAsync({
          clientOrderId: cancelId!,
          confirmation: CANCEL_CONFIRMATION,
        });
      if (
        !mounted.current ||
        ownerRef.current !== owner ||
        operation.current !== ticket
      )
        return;
      if (acknowledged && acknowledged.ownerId !== owner)
        throw new Error("Owner mismatch");
      const result = await statusQuery.refetch();
      if (
        !mounted.current ||
        ownerRef.current !== owner ||
        operation.current !== ticket
      )
        return;
      if (
        result.isError ||
        result.data?.ownerId !== owner ||
        !result.data.storageAvailable
      )
        throw new Error("Receipt not confirmed");
      if (
        acknowledged &&
        (result.data.revision < acknowledged.revision ||
          result.data.serverAt < acknowledged.serverAt)
      )
        throw new Error("Receipt predates acknowledgement");
      if (kind === "halt" && (result.data.running || !result.data.killSwitch))
        throw new Error("Halt not confirmed");
      setUncertain(false);
      setCancelId(null);
      setCancelConfirmation("");
      setNotice(
        kind === "halt"
          ? "Server confirms automation is halted. Open or partially filled broker orders may remain. Halt does not cancel orders or exit positions."
          : kind === "start"
            ? "Start acknowledged; current server state is shown below. A rule can wait rather than trade."
            : kind === "cancel"
              ? "Request acknowledged. Inspect the latest broker status; acknowledgment is not a confirmed cancellation or a reversal of fills."
              : "Broker check completed. Review readiness and receipts; no run was started."
      );
    } catch (error) {
      if (
        !mounted.current ||
        ownerRef.current !== owner ||
        operation.current !== ticket
      )
        return;
      const code = (error as { data?: { code?: string } } | null)?.data?.code;
      const rejected =
        (kind === "start" || kind === "cancel") &&
        code &&
        [
          "BAD_REQUEST",
          "CONFLICT",
          "PRECONDITION_FAILED",
          "FORBIDDEN",
          "UNAUTHORIZED",
        ].includes(code);
      if (kind === "reconcile" || rejected) {
        setUncertain(false);
        setNotice(
          kind === "reconcile"
            ? "Broker check could not be confirmed. No Start was requested. Inspect configuration and retry the check."
            : kind === "cancel"
              ? "Cancellation was not confirmed. Check the official broker order book; do not send a second request for an unresolved order."
              : "Start was rejected by the server. Review current readiness and type a new confirmation only after resolving the blocker."
        );
        void statusQuery.refetch();
      } else {
        setUncertain(true);
        setNotice(
          kind === "halt"
            ? "HALT OUTCOME UNCERTAIN. The agent may still be running. Retry Halt. Use the broker app directly to inspect/cancel open orders and manage positions in an emergency."
            : kind === "cancel"
              ? "CANCELLATION OUTCOME UNCERTAIN. Do not assume the order is cancelled. Inspect it in the broker app; fills may already exist. Halt automation before continuing."
              : "START OUTCOME UNCERTAIN. The agent may have started. Start is locked. Use Halt to establish a confirmed stopped state, and inspect the broker app for orders and fills."
        );
      }
    } finally {
      if (kind === "halt") haltBusy.current = false;
      else requestBusy.current = false;
      if (mounted.current && operation.current === ticket)
        setOperationPending(false);
    }
  }

  return (
    <div className="live-desk">
      <section className="live-hero" aria-labelledby="live-heading">
        <div className="live-hero-copy">
          <div className="live-kicker">
            <span className="live-mark">
              <GitBranch size={17} />
            </span>{" "}
            OWNER CONTROL ROOM{" "}
            <span className="live-money-badge">REAL MONEY</span>
          </div>
          <h2 id="live-heading">
            Real orders.
            <br />
            <span>Deliberate control.</span>
          </h2>
          <p>
            A bounded, rule-driven NSE cash agent designed for an approved real
            broker connection. Preview the checks before authorizing a run.
            Verify actual orders against broker receipts.
          </p>
          <div className="live-hero-links">
            <a href="#decision-preview">
              <Eye size={13} /> Decision Preview <ArrowUpRight size={12} />
            </a>
            <Link href={`/market?symbol=${symbol}`}>
              <Activity size={13} /> Market terminal <ArrowUpRight size={12} />
            </Link>
            <Link href={`/intelligence?symbol=${symbol}`}>
              <FileCheck2 size={13} /> Inspect evidence{" "}
              <ArrowUpRight size={12} />
            </Link>
          </div>
        </div>
        <div className="live-control-status">
          <div
            className={`live-health ${running ? "running" : ""}`}
            role="status"
          >
            <i />
            {health}
          </div>
          <span className="live-status-label">AUTHORITATIVE SERVER STATE</span>
          <strong>
            {running && run
              ? run.symbol
              : current
                ? "No active claim"
                : "Run not verified"}
          </strong>
          <p>
            {running && run
              ? `${STRATEGIES.find(item => item.id === run.strategy)?.name} · ${run.inputMode}`
              : "A missing receipt never means the agent is stopped."}
          </p>
          <div className="live-status-stamp">
            <Clock3 size={13} />{" "}
            {current
              ? `${clockTime.format(current.serverAt)} IST · receipt`
              : "Waiting for owner-matched receipt"}
          </div>
          {!allowed || accessLost ? (
            <button
              className="lens-btn primary"
              type="button"
              onClick={signedIn ? openSetup : signIn}
            >
              <LockKeyhole size={15} />
              {signedIn ? "Owner setup" : "Sign in as owner"}
              <ArrowUpRight size={14} />
            </button>
          ) : (
            <button
              className="live-halt"
              type="button"
              disabled={!canHalt}
              onClick={() => void control("halt")}
            >
              <OctagonX size={17} />
              {halt.isPending ? "Requesting halt…" : "Halt automation"}
            </button>
          )}
          <small>Does not cancel orders or exit positions.</small>
        </div>
        <div className="live-hero-bottom">
          <ShieldAlert size={15} />
          <p>
            <strong>Real capital is at risk.</strong> Orders can stay open or
            partially filled. Closing this tab or signing out is not a halt.
          </p>
          <span>NSE / CASH / INR</span>
        </div>
      </section>

      {allowed && notice && (
        <div
          className={`live-notice ${uncertain ? "warning" : ""}`}
          role="status"
          aria-live="polite"
        >
          <ShieldAlert size={17} />
          <p>{notice}</p>
        </div>
      )}
      <DecisionPreview
        access={
          !signedIn ? "signed-out" : allowed && !accessLost ? "owner" : "locked"
        }
        market={previewMarket}
        selectSymbol={selectPreviewSymbol}
      />
      <div className="live-layout">
        <section
          className="lens-card live-readiness"
          aria-labelledby="readiness-heading"
        >
          <div className="live-panel-heading">
            <div>
              <span className="eyebrow">01 / ADMISSION CHECKS</span>
              <h3 id="readiness-heading">Ready is not a trade signal.</h3>
            </div>
            <ShieldCheck size={19} />
          </div>
          <p className="live-panel-description">
            Every gate must pass before Start appears. Server-side market, risk
            and execution checks remain authoritative.
          </p>
          <ul className="live-checks">
            {checks.map(check => (
              <li key={check.label} className={check.ok ? "passed" : "missing"}>
                <span className="live-check-icon">
                  {check.ok ? <Check size={13} /> : <span />}
                </span>
                <div>
                  <strong>{check.label}</strong>
                  <p>{check.detail}</p>
                </div>
                <small>{check.ok ? "Passed" : "Required"}</small>
              </li>
            ))}
          </ul>
          {current?.blocker && (
            <div className="live-blocker">
              <span>SERVER BLOCKER</span>
              <p>{current.blocker}</p>
            </div>
          )}
          {current?.lastError && (
            <div className="live-blocker">
              <span>LAST SERVER ERROR</span>
              <p>{current.lastError}</p>
            </div>
          )}
          <div className="live-check-actions">
            <button
              className="lens-btn"
              type="button"
              disabled={!allowed || accessLost || statusQuery.isFetching}
              onClick={() => void statusQuery.refetch()}
            >
              <RefreshCw
                size={14}
                className={statusQuery.isFetching ? "spin" : ""}
              />
              Refresh status
            </button>
            <button
              className="lens-btn primary"
              type="button"
              disabled={!current?.configured || busy || uncertain}
              onClick={() => void control("reconcile")}
            >
              <Wallet size={14} />
              {reconcile.isPending ? "Checking…" : "Check broker account"}
            </button>
          </div>
          <p className="live-small">
            Check only. Available with configured credentials even when live
            execution is disabled. No order is submitted. Account figures are
            snapshots as of reconciliation, not real-time values.
          </p>
        </section>

        <section className="lens-card live-plan" aria-labelledby="plan-heading">
          <div className="live-panel-heading">
            <div>
              <span className="eyebrow">02 / AUTHORIZE ONE RUN</span>
              <h3 id="plan-heading">One symbol. Defined limits.</h3>
            </div>
            <GitBranch size={19} />
          </div>
          <form onSubmit={event => void control("start", event)}>
            <fieldset disabled={policyLocked} className="live-fields">
              <label htmlFor="live-symbol">
                NSE cash equity
                <select
                  id="live-symbol"
                  className="lens-select"
                  value={symbol}
                  onChange={event => {
                    setSymbol(event.target.value);
                    setConfirmation("");
                  }}
                >
                  {AGENT_UNIVERSE.map(item => (
                    <option key={item.symbol} value={item.symbol}>
                      {item.symbol} · {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label htmlFor="live-strategy">
                Rule-based playbook
                <select
                  id="live-strategy"
                  className="lens-select"
                  value={strategy}
                  onChange={event => {
                    setStrategy(event.target.value as StrategyId);
                    setConfirmation("");
                  }}
                >
                  {STRATEGIES.map(item => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {item.caption}
                    </option>
                  ))}
                </select>
              </label>
              <p className="live-rule-detail">
                {STRATEGIES.find(item => item.id === strategy)?.description}
              </p>
              <div
                className="live-mode"
                role="group"
                aria-label="Run input policy"
              >
                <label className={inputMode === "guarded" ? "selected" : ""}>
                  <input
                    type="radio"
                    name="live-mode"
                    checked={inputMode === "guarded"}
                    onChange={() => {
                      setInputMode("guarded");
                      setConfirmation("");
                    }}
                  />
                  <span>
                    <strong>Guarded</strong>
                    <small>Market + licensed filings veto</small>
                  </span>
                  <ShieldCheck size={16} />
                </label>
                <label
                  className={inputMode === "market-only" ? "selected" : ""}
                >
                  <input
                    type="radio"
                    name="live-mode"
                    checked={inputMode === "market-only"}
                    onChange={() => {
                      setInputMode("market-only");
                      setConfirmation("");
                    }}
                  />
                  <span>
                    <strong>Market-only</strong>
                    <small>Explicitly omit the filings guard</small>
                  </span>
                  <Activity size={16} />
                </label>
              </div>
              <p className="live-small">
                {inputMode === "guarded"
                  ? "Missing filings block guarded entries. This policy never silently changes to market-only."
                  : "You explicitly selected market-only. New entries do not receive an issuer-filings veto. This choice applies only to the next run."}
              </p>
              <div className="live-limit-fields">
                <label htmlFor="live-order-limit">
                  Max order · ₹
                  <input
                    id="live-order-limit"
                    type="number"
                    min="1"
                    max={LIVE_AGENT_CAPS.maxOrderRupees}
                    step="1"
                    value={maxOrder}
                    onChange={event => {
                      setMaxOrder(event.target.value);
                      setConfirmation("");
                    }}
                  />
                </label>
                <label htmlFor="live-loss-limit">
                  Daily loss limit · ₹
                  <input
                    id="live-loss-limit"
                    type="number"
                    min="1"
                    max={LIVE_AGENT_CAPS.dailyLossRupees}
                    step="1"
                    value={dailyLoss}
                    onChange={event => {
                      setDailyLoss(event.target.value);
                      setConfirmation("");
                    }}
                  />
                </label>
                <label htmlFor="live-duration">
                  Duration · min
                  <input
                    id="live-duration"
                    type="number"
                    min={LIVE_AGENT_CAPS.minDurationMinutes}
                    max={LIVE_AGENT_CAPS.durationMinutes}
                    step="1"
                    value={duration}
                    onChange={event => {
                      setDuration(event.target.value);
                      setConfirmation("");
                    }}
                  />
                </label>
              </div>
              <p className="live-small">
                Hard caps: {money(LIVE_AGENT_CAPS.maxOrderRupees)} / order ·{" "}
                {money(LIVE_AGENT_CAPS.dailyLossRupees)} daily loss ·{" "}
                {LIVE_AGENT_CAPS.maxQuantity} shares ·{" "}
                {LIVE_AGENT_CAPS.durationMinutes} minutes. These are interlocks,
                not guaranteed loss protection. Lower budgets can prevent all
                entries after reserved costs.
              </p>
            </fieldset>
            {running && run && (
              <div className="live-run-receipt">
                <span>SERVER-REPORTED RUN</span>
                <strong>
                  {run.symbol} · {run.inputMode}
                </strong>
                <p>
                  Started {stamp(run.startedAt)}
                  <br />
                  Deadline {stamp(run.until)}
                  {serverNow >= run.until ? " · elapsed; verify halt" : ""}
                </p>
                <p>
                  Max order {money(run.maxOrderRupees)} · daily loss{" "}
                  {money(run.dailyLossRupees)}
                </p>
              </div>
            )}
            {ready ? (
              <div className="live-consent">
                <label htmlFor="live-confirmation">
                  Type <code>{LIVE_CONFIRMATION}</code> to authorize this run.
                </label>
                <input
                  id="live-confirmation"
                  autoComplete="off"
                  spellCheck={false}
                  value={confirmation}
                  onChange={event => setConfirmation(event.target.value)}
                  placeholder="Explicit owner confirmation"
                  maxLength={60}
                />
                <button
                  className="live-start"
                  type="submit"
                  disabled={!canStart}
                >
                  <Play size={15} />
                  Start real-money agent
                  <ArrowUpRight size={14} />
                </button>
                {!limitsValid && (
                  <p className="live-small negative">
                    Enter positive limits within the hard caps and a
                    whole-minute duration of at least 10 minutes.
                  </p>
                )}
              </div>
            ) : (
              <div className="live-start-locked">
                <LockKeyhole size={16} />
                <p>
                  {running
                    ? "Run settings are locked while automation is active. Halt before authorizing a new run."
                    : uncertain
                      ? "Resolve the uncertain operation with a confirmed Halt before a new Start."
                      : busy
                        ? "Waiting for this control request and its server receipt."
                        : "Start is withheld until owner scope and every readiness check pass."}
                </p>
              </div>
            )}
          </form>
        </section>
      </div>

      <section className="live-account" aria-labelledby="account-heading">
        <div className="live-account-intro">
          <Wallet size={19} />
          <h3 id="account-heading">Real broker account</h3>
          <p>
            {current?.reconciledAt
              ? `Snapshot as of ${stamp(current.reconciledAt)}`
              : "No confirmed account snapshot"}
          </p>
        </div>
        <div>
          <span>Available cash</span>
          <strong>{cash(account?.availableCashPaise)}</strong>
          <small>As reconciled · not a live balance</small>
        </div>
        <div>
          <span>Day P&amp;L</span>
          <strong>{cash(account?.dayPnlPaise)}</strong>
          <small>As reconciled · no performance promise</small>
        </div>
        <div>
          <span>Open orders / total</span>
          <strong>
            {account ? `${account.openOrders} / ${account.orderCount}` : "—"}
          </strong>
          <small>Snapshot count · verify broker app</small>
        </div>
        <div>
          <span>Positions / holdings / trades</span>
          <strong>
            {account
              ? `${account.positionCount} / ${account.holdingsCount} / ${account.tradeCount}`
              : "—"}
          </strong>
          <small>Snapshot counts · private IDs withheld</small>
        </div>
      </section>

      <div className="live-observation-grid">
        <section
          className="lens-card live-decision"
          id="live-decision-receipt"
          aria-labelledby="decision-heading"
        >
          <div className="live-panel-heading">
            <div>
              <span className="eyebrow">03 / DECISION RECEIPT</span>
              <h3 id="decision-heading">Why the agent acted. Or waited.</h3>
            </div>
            <Activity size={19} />
          </div>
          {current?.decision ? (
            <>
              <div className="live-decision-title">
                <strong>{current.decision.symbol}</strong>
                <span className={`live-action ${current.decision.action}`}>
                  {current.decision.action}
                </span>
              </div>
              <p>{current.decision.reason}</p>
              <small>
                {stamp(current.decision.at)} · historical decision, not an
                executable quote
              </small>
            </>
          ) : (
            <div className="live-empty">
              <GitBranch size={22} />
              <strong>No verified decision receipt</strong>
              <p>
                {!fresh
                  ? "Waiting for a fresh owner-matched server response. Retained decisions are withheld."
                  : "No live decision has been recorded. A wait is valid; a trade is never required."}
              </p>
            </div>
          )}
        </section>
        <section className="lens-card live-emergency">
          <span className="eyebrow">EMERGENCY / DIRECT BROKER CONTROL</span>
          <h3>Halt is not an exit.</h3>
          <p>
            Halt stops this agent’s automation. It does not cancel resting
            orders, reverse fills, or liquidate positions. Partial fills create
            real exposure.
          </p>
          <p>
            If a request is uncertain or this server is unavailable, use the
            broker app directly to inspect orders, cancel eligible orders, and
            manage positions. Verify each outcome with the broker.
          </p>
          <a
            href="https://pro.upstox.com/"
            target="_blank"
            rel="noreferrer"
            className="lens-btn"
          >
            <ArrowUpRight size={14} />
            Open broker app
          </a>
        </section>
      </div>

      <section
        className="lens-card live-orders"
        id="live-broker-receipts"
        aria-labelledby="orders-heading"
      >
        <div className="live-panel-heading">
          <div>
            <span className="eyebrow">04 / BROKER ORDER RECEIPTS</span>
            <h3 id="orders-heading">Requested is not filled.</h3>
          </div>
          <span className="live-order-count">
            {current ? current.orders.length : "—"} recorded
          </span>
        </div>
        <p className="live-panel-description">
          Only owner-scoped real order records. Broker status and filled
          quantity are separate from the request. No simulated fills,
          placeholder prices or invented account data.
        </p>
        {current?.orders.length ? (
          <div className="table-scroll">
            <table className="lens-table">
              <caption className="sr-only">
                Real agent order requests and latest broker receipts
              </caption>
              <thead>
                <tr>
                  <th>Symbol / request</th>
                  <th>Side / quantity</th>
                  <th>Limit price · ₹</th>
                  <th>Broker status</th>
                  <th>Filled / average · ₹</th>
                  <th>Broker order receipt</th>
                  <th>Control</th>
                </tr>
              </thead>
              <tbody>
                {current.orders.map(order => (
                  <tr key={order.clientOrderId}>
                    <td>
                      <strong>{order.symbol}</strong>
                      <small>{stamp(order.requestedAt)}</small>
                      <small className="live-receipt-id">
                        {order.clientOrderId}
                      </small>
                    </td>
                    <td>
                      <span className={`live-action ${order.side}`}>
                        {order.side}
                      </span>
                      <small>{order.quantity} shares requested</small>
                    </td>
                    <td className="mono">{order.price}</td>
                    <td>
                      <span className="live-order-status">{order.status}</span>
                      {order.actionPending && (
                        <small>Action pending · verify broker</small>
                      )}
                      {order.lastError && (
                        <small className="negative">{order.lastError}</small>
                      )}
                    </td>
                    <td className="mono">
                      {order.filledQuantity} / {order.quantity}
                      <small>
                        {order.averagePrice ?? "No confirmed fill price"}
                      </small>
                    </td>
                    <td className="live-receipt-id">
                      {order.brokerOrderId ?? "No broker order ID confirmed"}
                    </td>
                    <td>
                      {order.brokerOrderId &&
                      isCancellableLiveOrder(order.status) &&
                      !order.actionPending ? (
                        <button
                          className="lens-btn"
                          type="button"
                          disabled={busy || uncertain}
                          onClick={() => {
                            setCancelId(order.clientOrderId);
                            setCancelConfirmation("");
                          }}
                        >
                          Review cancel
                        </button>
                      ) : (
                        <small>Inspect broker</small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="live-empty">
            <FileCheck2 size={24} />
            <strong>
              {fresh
                ? "No real agent order receipts yet"
                : "Broker receipts unavailable"}
            </strong>
            <p>
              {fresh
                ? "Authorize a ready run to begin observation. Orders appear only when a real request is recorded; fills require broker confirmation."
                : "Sign in as the owner and establish a fresh connection. Cached or another owner’s order records are never shown."}
            </p>
          </div>
        )}
        {cancelId &&
          current?.orders.some(order => order.clientOrderId === cancelId) && (
            <form
              className="live-cancel-review"
              onSubmit={event => void control("cancel", event)}
            >
              <h4>
                Cancel real broker order ·{" "}
                {
                  current.orders.find(order => order.clientOrderId === cancelId)
                    ?.symbol
                }
              </h4>
              <p>
                Cancellation may race with a fill. Existing filled shares and
                positions are not reversed.
              </p>
              <label htmlFor="live-cancel-confirmation">
                Type <code>{CANCEL_CONFIRMATION}</code>
              </label>
              <input
                id="live-cancel-confirmation"
                autoComplete="off"
                spellCheck={false}
                value={cancelConfirmation}
                onChange={event => setCancelConfirmation(event.target.value)}
                maxLength={60}
              />
              <div>
                <button
                  type="submit"
                  className="lens-btn"
                  disabled={
                    !fresh ||
                    busy ||
                    uncertain ||
                    cancelConfirmation !== CANCEL_CONFIRMATION
                  }
                >
                  Request broker cancellation
                </button>
                <button
                  type="button"
                  className="lens-btn"
                  disabled={cancel.isPending}
                  onClick={() => {
                    setCancelId(null);
                    setCancelConfirmation("");
                  }}
                >
                  Keep order
                </button>
              </div>
            </form>
          )}
      </section>
      <footer className="live-disclaimer">
        <ShieldAlert size={16} />
        <p>
          Real-money execution. Fixed rules and risk limits do not guarantee a
          fill, continuous operation, a maximum realized loss, or profit. Run
          only with capital you can afford to lose. Confirm emergency actions in
          the broker app.
        </p>
        <span>OWNER AUTHORIZED / BROKER VERIFIED</span>
      </footer>
    </div>
  );
}
