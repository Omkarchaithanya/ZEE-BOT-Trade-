import { useEffect, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Clock3,
  GitBranch,
  History,
  LoaderCircle,
  LockKeyhole,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import {
  AGENT_LIMITS,
  AGENT_UNIVERSE,
  agentMarketWindow,
  isAgentSessionCurrent,
  type AgentDecision,
} from "@shared/lensAgent";
import { PROFIT_TARGET_BPS } from "@shared/lensEvidence";
import { STRATEGIES, type StrategyId } from "@shared/lensStrategy";
import type { AgentInputMode } from "@shared/lensDisclosures";
import {
  AgentDecisionPolicy,
  DisclosureReceipt,
  inputModeLabel,
} from "./AgentDecisionPolicy";
import { AttemptAudit, ExecutionReview } from "./ExecutionReview";
import LiveExecutionPanel from "./LiveExecutionPanel";
import { clockTime, dayTime, money, percent } from "./format";
import { useReceiptAge } from "./receiptClock";
import "./agent.css";

const RECEIPT_TTL = 7_500;
const actionLabel = {
  abstain: "Abstain",
  hold: "Hold",
  intent: "Proposed only",
  buy: "Paper buy",
  sell: "Paper sell",
  blocked: "Blocked",
};
const strategyIcon = {
  trend: GitBranch,
  breakout: ArrowUpRight,
  reversion: ArrowDownLeft,
};
const stamp = (at: number | null | undefined) =>
  at == null ? "Not recorded" : `${dayTime.format(at)} IST`;

function Decision({
  decision,
  symbol,
  name,
}: {
  decision?: AgentDecision;
  symbol: string;
  name: string;
}) {
  return (
    <article
      className={`agent-decision ${decision ? `action-${decision.action}` : ""}`}
    >
      <div className="agent-decision-top">
        <div>
          <strong>{symbol}</strong>
          <span>{name}</span>
        </div>
        <span
          className={`agent-action ${decision ? decision.action : "unobserved"}`}
        >
          {decision ? actionLabel[decision.action] : "Unobserved"}
        </span>
      </div>
      {decision &&
        (decision.action === "blocked" ||
          decision.action === "abstain" ||
          (decision.action === "hold" && decision.risk)) && (
          <div className="agent-first-blocker">
            <span>
              FIRST BLOCKER / {decision.stage ?? "LEGACY · STAGE NOT RECORDED"}
            </span>
            <strong>{decision.reason}</strong>
            {decision.risk && <p>{decision.risk}</p>}
          </div>
        )}
      <p>
        {decision?.reason ??
          "No recorded decision. Waiting for an armed session and usable evidence."}
      </p>
      {decision && (
        <details className="agent-evidence">
          <summary>
            Inspect recorded evidence <ChevronRight size={12} />
          </summary>
          <dl>
            <div>
              <dt>Decision stage</dt>
              <dd>{decision.stage ?? "Legacy record · stage not recorded"}</dd>
            </div>
            <div>
              <dt>Rule</dt>
              <dd>{decision.rule}</dd>
            </div>
            <div>
              <dt>Strategy</dt>
              <dd>{STRATEGIES.find(s => s.id === decision.strategy)?.name}</dd>
            </div>
            <div>
              <dt>Completed bar</dt>
              <dd>{stamp(decision.barAt)}</dd>
            </div>
            <div>
              <dt>First qualifying confirmation</dt>
              <dd>{stamp(decision.barConfirmedAt)}</dd>
            </div>
            <div>
              <dt>Last trade · provider reported</dt>
              <dd>{stamp(decision.quoteAt)}</dd>
            </div>
            <div>
              <dt>Provider packet</dt>
              <dd>{stamp(decision.providerAt)}</dd>
            </div>
            <div>
              <dt>Quote received by server</dt>
              <dd>{stamp(decision.quoteReceivedAt)}</dd>
            </div>
            <div>
              <dt>Evidence deadline</dt>
              <dd>{stamp(decision.evidenceUntil)}</dd>
            </div>
            <div>
              <dt>Spread at decision</dt>
              <dd>
                {decision.spreadBps == null
                  ? "—"
                  : `${decision.spreadBps.toFixed(1)} bps`}
              </dd>
            </div>
            <div>
              <dt>Mean range at decision</dt>
              <dd>
                {decision.meanRangeBps == null
                  ? "—"
                  : `${decision.meanRangeBps.toFixed(1)} bps`}
              </dd>
            </div>
            {decision.risk && (
              <div>
                <dt>Risk check</dt>
                <dd>{decision.risk}</dd>
              </div>
            )}
            {decision.fillPrice !== null && (
              <div>
                <dt>Historical paper fill</dt>
                <dd>
                  {decision.quantity} shares · {money(decision.fillPrice)}
                </dd>
              </div>
            )}
          </dl>
          <p>
            Historical evidence only. Not a current quote or an executable
            price.
          </p>
        </details>
      )}
      <DisclosureReceipt receipt={decision?.disclosureGuard} symbol={symbol} />
      <footer>
        <Clock3 size={11} />
        {decision ? stamp(decision.at) : "No observation yet"}
      </footer>
    </article>
  );
}

export default function AgentDesk({
  ownerId,
  signedIn,
  signIn,
  openSetup,
  now,
}: {
  ownerId?: number;
  signedIn: boolean;
  signIn: () => void;
  openSetup: () => void;
  now: number;
}) {
  const allowed = signedIn && ownerId !== undefined;
  const mountedAt = useRef(Date.now());
  const ownerRef = useRef(ownerId);
  ownerRef.current = ownerId;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const statusQuery = trpc.lens.agentStatus.useQuery(undefined, {
    enabled: allowed,
    retry: false,
    refetchInterval: AGENT_LIMITS.scanMs,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const start = trpc.lens.agentStart.useMutation();
  const pause = trpc.lens.agentPause.useMutation();
  const [strategy, setStrategy] = useState<StrategyId>("trend");
  const [inputMode, setInputMode] = useState<AgentInputMode>("guarded");
  const [notice, setNotice] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<"start" | "pause" | null>(
    null
  );
  const [ackRevision, setAckRevision] = useState<number | null>(null);
  const operation = useRef(0);
  const startBusy = useRef(false);
  const [visibleAttempts, setVisibleAttempts] = useState(8);
  const accessLost =
    statusQuery.error?.data?.code === "UNAUTHORIZED" ||
    statusQuery.error?.data?.code === "FORBIDDEN";
  // Never surface a different owner's cache, or a receipt from a previous mount.
  const current =
    allowed &&
    !accessLost &&
    statusQuery.data?.ownerId === ownerId &&
    !statusQuery.isPlaceholderData &&
    statusQuery.dataUpdatedAt >= mountedAt.current
      ? statusQuery.data
      : undefined;
  const receiptAge = useReceiptAge(statusQuery.dataUpdatedAt, now);
  const estimatedNow = current
    ? Math.max(now, current.serverAt + receiptAge)
    : now;
  const receiptFresh = Boolean(
    current && !statusQuery.isError && receiptAge < RECEIPT_TTL
  );
  const run = current?.session;
  const nextStrategy = current?.lockedStrategy ?? strategy;
  const runCurrent = Boolean(
    receiptFresh &&
      run &&
      (current?.status === "scanning" || current?.status === "waiting") &&
      isAgentSessionCurrent(run, estimatedNow)
  );
  const reportedActive = Boolean(
    run || current?.status === "scanning" || current?.status === "waiting"
  );
  const marketOpen = Boolean(
    receiptFresh && current?.marketWindow && agentMarketWindow(estimatedNow)
  );
  const uncertain = unconfirmed !== null;
  // A stale receipt is not permission to change policy. A confirmed closed or
  // expired run can configure its next Start without re-arming the old session.
  const policyLocked =
    !allowed ||
    accessLost ||
    !receiptFresh ||
    runCurrent ||
    (marketOpen &&
      (current?.status === "scanning" || current?.status === "waiting")) ||
    uncertain ||
    start.isPending ||
    pause.isPending;
  const readyForStart = Boolean(
    receiptFresh &&
      current?.tokenConfigured &&
      marketOpen &&
      !uncertain &&
      !start.isPending &&
      !pause.isPending &&
      !runCurrent &&
      current.status !== "scanning" &&
      current.status !== "waiting"
  );
  // An old receipt is not grounds to disable the stop control.
  const canPause =
    allowed &&
    !accessLost &&
    !pause.isPending &&
    (reportedActive ||
      uncertain ||
      start.isPending ||
      statusQuery.isError ||
      !receiptFresh);
  const paper = current?.paper;
  const positions =
    paper?.positions.map(position => {
      const valid =
        receiptFresh &&
        marketOpen &&
        position.markValidUntil !== null &&
        estimatedNow < position.markValidUntil;
      return valid ? position : { ...position, mark: null, unrealized: null };
    }) ?? [];
  const fullyMarked = Boolean(
    receiptFresh && paper && positions.every(p => p.mark !== null)
  );
  const strategyName = STRATEGIES.find(
    s => s.id === (run?.strategy ?? nextStrategy)
  )?.name;

  useEffect(() => {
    if (
      current &&
      receiptFresh &&
      ackRevision !== null &&
      current.revision >= ackRevision
    ) {
      setUnconfirmed(null);
      setAckRevision(null);
      setNotice(
        current.session
          ? "Server state confirmed. Pause explicitly to stop the agent."
          : "Server state confirmed. No armed agent session is reported."
      );
    }
  }, [current, receiptFresh, ackRevision]);

  async function control(kind: "start" | "pause") {
    if (
      !allowed ||
      (kind === "start" && (!readyForStart || startBusy.current)) ||
      (kind === "pause" && pause.isPending)
    )
      return;
    const owner = ownerId;
    const ticket = ++operation.current;
    if (kind === "start") startBusy.current = true;
    setUnconfirmed(kind);
    setAckRevision(null);
    setNotice(
      kind === "start"
        ? "Start requested. Waiting for an authoritative server receipt; do not submit another Start."
        : "Pause requested. Fills are not confirmed paused until the server acknowledges it."
    );
    try {
      const result =
        kind === "start"
          ? await start.mutateAsync({
              strategy: nextStrategy,
              expectedRevision: current!.revision,
              inputMode,
            })
          : await pause.mutateAsync();
      if (
        !mounted.current ||
        ownerRef.current !== owner ||
        ticket !== operation.current
      )
        return;
      if (result.ownerId !== owner) throw new Error("Owner mismatch");
      setAckRevision(result.revision);
      setNotice(
        `${kind === "start" ? "Start" : "Pause"} acknowledged. Refreshing authoritative session state…`
      );
      await statusQuery.refetch();
    } catch (error) {
      if (
        !mounted.current ||
        ownerRef.current !== owner ||
        ticket !== operation.current
      )
        return;
      const code = (error as { data?: { code?: string } } | null)?.data?.code;
      if (
        kind === "start" &&
        code &&
        [
          "CONFLICT",
          "PRECONDITION_FAILED",
          "BAD_REQUEST",
          "FORBIDDEN",
          "UNAUTHORIZED",
        ].includes(code)
      ) {
        await statusQuery.refetch();
        if (
          !mounted.current ||
          ownerRef.current !== owner ||
          ticket !== operation.current
        )
          return;
        setUnconfirmed(null);
        setNotice(
          error instanceof Error
            ? error.message
            : "Start was rejected. Review the current desk status."
        );
        return;
      }
      setNotice(
        kind === "start"
          ? "Start outcome is uncertain. The server may have armed the agent. Start stays locked; use Pause to establish a safe state."
          : "Pause outcome is uncertain. Do not assume the agent stopped. Retry Pause and check the server receipt."
      );
    } finally {
      if (kind === "start") startBusy.current = false;
    }
  }

  const state =
    !allowed || accessLost
      ? "locked"
      : uncertain
        ? "uncertain"
        : !current
          ? statusQuery.isError
            ? "unavailable"
            : "loading"
          : !receiptFresh
            ? "stale"
            : !current.tokenConfigured
              ? "setup"
              : run && !runCurrent
                ? "expired"
                : !marketOpen
                  ? "closed"
                  : current.status;
  const titles: Record<string, string> = {
    locked: "Your rules. Your private desk.",
    loading: "Checking the control room.",
    unavailable: "Connection needs attention.",
    stale: "Fresh confirmation required.",
    uncertain: "Confirm before continuing.",
    setup: "Built to watch. Waiting to connect.",
    ready: "Arming is not an entry signal.",
    scanning: "Watching with a defined plan.",
    waiting: "Armed. No forced trades.",
    paused: "Paused, not forgotten.",
    expired: "Session ended. Re-arm deliberately.",
    closed: "The cash window is closed.",
  };
  const labels: Record<string, string> = {
    locked: "Owner access",
    loading: "Checking status",
    unavailable: "Status unavailable",
    stale: "Receipt expired",
    uncertain: "Outcome unconfirmed",
    setup: "Feed not configured",
    ready: "Idle · admission only",
    scanning: "Scanning",
    waiting: "Armed · waiting",
    paused: "Paused",
    expired: "Session expired",
    closed: "Outside cash window",
  };
  const explanation =
    !allowed || accessLost
      ? signedIn
        ? "This agent is visible only to the configured owner. No account or market records are exposed here."
        : "Sign in to configure a rule-driven paper agent. Real-money orders are never sent."
      : !current
        ? "Retrieving the owner-only server state. Controls and valuations remain guarded until a fresh receipt arrives."
        : !receiptFresh
          ? "The last receipt is not current. Active-state claims and marked valuations are hidden; Pause remains available."
          : state === "setup"
            ? "Add the read-only feed token when you’re ready. Until then, no signal, quote or fill is invented."
            : state === "expired"
              ? "A heartbeat gap, restart or session deadline needs a deliberate new Start. No automatic re-arming."
              : state === "closed"
                ? "New runs require the NSE cash window. The agent does not carry an armed session past 15:15 IST."
                : current.detail;

  return (
    <div className="agent-desk">
      <section className="agent-hero" aria-labelledby="agent-heading">
        <div className="agent-hero-copy">
          <div className="agent-kicker">
            <span className="agent-mark">
              <GitBranch size={15} />
            </span>{" "}
            AGENT DESK <span className="agent-paper-badge">PAPER ONLY</span>
          </div>
          <h2 id="agent-heading">{titles[state]}</h2>
          <p>{explanation}</p>
          <div className="agent-hero-tags">
            <span>
              <ShieldCheck size={12} /> No broker orders
            </span>
            <span>8 NSE cash equities</span>
            <span>Fixed rules, not predictions</span>
            <Link href="/shadow">
              Capture and compare in Shadow Desk <ArrowUpRight size={12} />
            </Link>
          </div>
        </div>
        <div className="agent-console">
          <div className="agent-console-top">
            <span className={`agent-status state-${state}`}>
              <i />
              {labels[state]}
            </span>
            {allowed && (
              <button
                className="agent-refresh"
                aria-label="Refresh authoritative agent status"
                type="button"
                disabled={statusQuery.isFetching}
                onClick={() => void statusQuery.refetch()}
              >
                <RefreshCw
                  size={14}
                  className={statusQuery.isFetching ? "spin" : ""}
                />
              </button>
            )}
          </div>
          <div className="agent-session-reading">
            <strong>
              {runCurrent && run ? clockTime.format(run.expiresAt) : "90 min"}
            </strong>
            <span>
              {runCurrent
                ? "IST · session deadline"
                : "maximum per armed session"}
            </span>
          </div>
          <p className="agent-session-rule">
            <Clock3 size={13} /> 15:15 IST cash cutoff · whichever comes first
          </p>
          <div className="agent-controls">
            {!allowed || accessLost ? (
              <button
                className="agent-start"
                type="button"
                onClick={signedIn ? openSetup : signIn}
              >
                <LockKeyhole size={15} />
                {signedIn ? "Owner setup" : "Sign in to unlock"}
                <ArrowRight size={15} />
              </button>
            ) : state === "setup" ? (
              <button type="button" className="agent-start" onClick={openSetup}>
                <Radio size={15} />
                Connect read-only feed
                <ArrowRight size={15} />
              </button>
            ) : (
              <button
                className="agent-start"
                type="button"
                disabled={!readyForStart}
                onClick={() => void control("start")}
              >
                {start.isPending ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <Play size={15} />
                )}
                {start.isPending
                  ? "Requesting…"
                  : `Start paper · ${inputModeLabel(inputMode)}`}
              </button>
            )}
            <button
              className="agent-pause"
              type="button"
              disabled={!canPause}
              onClick={() => void control("pause")}
            >
              {pause.isPending ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <Pause size={15} />
              )}
              {pause.isPending ? "Pausing…" : "Pause"}
            </button>
          </div>
          <span className="agent-console-foot">
            {runCurrent
              ? `${strategyName} · heartbeat ${clockTime.format(run!.heartbeatAt)} IST`
              : "A fresh server receipt is required to Start."}
          </span>
        </div>
      </section>

      {allowed && notice && (
        <div
          className={`agent-notice ${uncertain ? "warning" : ""}`}
          role="status"
          aria-live="polite"
        >
          <ShieldCheck size={16} />
          <p>{notice}</p>
        </div>
      )}
      <AgentDecisionPolicy
        inputMode={inputMode}
        onModeChange={setInputMode}
        disabled={policyLocked}
        session={receiptFresh ? run : undefined}
        sessionCurrent={runCurrent}
        receiptFresh={receiptFresh}
        disclosures={receiptFresh ? current?.disclosures : undefined}
        marketEvidence={receiptFresh ? current?.marketEvidence : undefined}
        strategyName={
          STRATEGIES.find(
            s => s.id === (runCurrent ? run?.strategy : nextStrategy)
          )?.name
        }
        latestDecision={
          receiptFresh
            ? current?.decisions.slice().sort((a, b) => b.at - a.at)[0]
            : undefined
        }
        now={estimatedNow}
      />
      <div className="agent-runtime-note">
        <Clock3 size={14} />
        <p>
          Server active only while the Preview runtime is awake.{" "}
          <strong>Closing this tab or signing out is not a Pause.</strong>{" "}
          Re-arm after a restart or heartbeat gap. Pause stops the agent; it
          does not liquidate positions.
        </p>
      </div>

      <section
        className="agent-strategies"
        aria-labelledby="agent-strategy-heading"
      >
        <div className="agent-section-heading">
          <div>
            <span className="agent-section-index">01 / THE PLAYBOOK</span>
            <h2 id="agent-strategy-heading">
              One strategy. Explicit boundaries.
            </h2>
          </div>
          <span className="agent-quiet-label">
            LONG ONLY <i /> LLP DISABLED · UNDEFINED
          </span>
        </div>
        <div
          className="agent-strategy-grid"
          role="group"
          aria-label="Choose the next agent strategy"
        >
          {STRATEGIES.map((s, i) => {
            const Icon = strategyIcon[s.id];
            const selected =
              (runCurrent ? run?.strategy : nextStrategy) === s.id;
            return (
              <button
                key={s.id}
                type="button"
                className={`agent-strategy ${selected ? "selected" : ""}`}
                aria-pressed={selected}
                disabled={
                  !allowed ||
                  accessLost ||
                  policyLocked ||
                  uncertain ||
                  start.isPending ||
                  pause.isPending ||
                  Boolean(
                    current?.lockedStrategy && current.lockedStrategy !== s.id
                  )
                }
                onClick={() => setStrategy(s.id)}
              >
                <span className="agent-strategy-top">
                  <Icon size={19} />
                  <span>
                    0{i + 1} / {s.caption}
                  </span>
                  <span className="agent-radio">
                    {selected && <Check size={11} />}
                  </span>
                </span>
                <strong>{s.name}</strong>
                <p>{s.description}</p>
              </button>
            );
          })}
        </div>
        {current?.lockedStrategy ? (
          <p className="agent-strategy-note">
            Open positions keep their original strategy. Switch playbooks after
            the account is flat.
          </p>
        ) : run && current ? (
          <p className="agent-strategy-note">
            Reported session: {strategyName}. Your selected playbook applies
            only to the next Start.
          </p>
        ) : null}
      </section>

      {allowed && !accessLost && (
        <>
          <section
            className="agent-account"
            aria-labelledby="agent-account-heading"
          >
            <div className="agent-account-intro">
              <Wallet size={18} />
              <div>
                <h2 id="agent-account-heading">Virtual account</h2>
                <p>Independent agent ledger</p>
              </div>
            </div>
            <div>
              <span>Recorded cash</span>
              <strong>{money(paper?.cash)}</strong>
            </div>
            <div>
              <span>Marked equity</span>
              <strong>{money(fullyMarked ? paper?.equity : null)}</strong>
              <small>
                {fullyMarked
                  ? positions.length
                    ? "Marked from fresh bids"
                    : "Cash only; no open positions"
                  : "Current marks unavailable"}
              </small>
            </div>
            <div>
              <span>Realized P&L · est. net</span>
              <strong>{money(paper?.realized)}</strong>
              <small>Recorded ledger, not a forecast</small>
            </div>
            <div>
              <span>Unrealized P&L</span>
              <strong>{money(fullyMarked ? paper?.unrealized : null)}</strong>
              <small>
                {receiptFresh && paper?.dayLocked
                  ? "Daily buy lock active"
                  : `Observed daily loss ${percent(fullyMarked ? paper?.dayLossPct : null)}`}
              </small>
            </div>
          </section>
          <LiveExecutionPanel enabled={allowed && !accessLost} />
          <section aria-labelledby="agent-decisions-heading">
            <div className="agent-section-heading">
              <div>
                <span className="agent-section-index">
                  02 / OBSERVATION DECK
                </span>
                <h2 id="agent-decisions-heading">
                  The last recorded decision, symbol by symbol.
                </h2>
              </div>
              <span className="agent-quiet-label">
                HISTORICAL OBSERVATIONS · NOT QUOTES
              </span>
            </div>
            <div className="agent-decision-grid">
              {AGENT_UNIVERSE.map(instrument => (
                <Decision
                  key={instrument.symbol}
                  symbol={instrument.symbol}
                  name={instrument.name}
                  decision={
                    current?.decisions
                      .filter(d => d.symbol === instrument.symbol)
                      .sort((a, b) => b.at - a.at)[0]
                  }
                />
              ))}
            </div>
          </section>
          <ExecutionReview review={current?.executionReview} />
          <div className="agent-bottom-grid">
            <section
              className="lens-card agent-positions"
              aria-labelledby="agent-positions-heading"
            >
              <div className="agent-panel-heading">
                <Wallet size={17} />
                <div>
                  <h2 id="agent-positions-heading">Open paper positions</h2>
                  <p>
                    −2% stop / +{PROFIT_TARGET_BPS / 100}% target references are
                    evaluated from qualified bids on awake scans. There are no
                    resting orders.
                  </p>
                </div>
                <span className="agent-count">
                  {current ? positions.length : "—"}
                </span>
              </div>
              {positions.length ? (
                <div className="table-scroll">
                  <table className="lens-table">
                    <caption className="sr-only">
                      Virtual holdings, historical average cost and expiring
                      fresh bid marks
                    </caption>
                    <thead>
                      <tr>
                        <th>Symbol / shares</th>
                        <th className="num">Historical basis</th>
                        <th className="num">Reference stop / target</th>
                        <th className="num">Fresh bid mark</th>
                        <th className="num">Unrealized</th>
                      </tr>
                    </thead>
                    <tbody>
                      {positions.map(p => (
                        <tr key={p.symbol}>
                          <td>
                            {p.symbol}
                            <small>{p.quantity} shares</small>
                          </td>
                          <td className="num">
                            {money(p.avgPrice)}
                            <small>Incl. entry fees</small>
                          </td>
                          <td className="num">
                            {money(p.referenceStop)} /{" "}
                            {money(p.referenceTakeProfit)}
                            <small>From fee-inclusive entry cost</small>
                          </td>
                          <td className="num">
                            {money(p.mark)}
                            <small>
                              {p.mark !== null
                                ? `Until ${clockTime.format(p.markValidUntil!)} IST`
                                : "No valid mark"}
                            </small>
                          </td>
                          <td className="num">{money(p.unrealized)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="agent-empty">
                  {current
                    ? "No open virtual positions. A valid no-trade decision leaves cash untouched."
                    : "Waiting for an owner-matched ledger receipt."}
                </p>
              )}
              <div className="agent-panel-foot">
                Manual tickets use a separate virtual account.
                <Link href="/paper">
                  Manual Paper Desk <ArrowUpRight size={12} />
                </Link>
              </div>
            </section>
            <section
              className="lens-card agent-journal"
              aria-labelledby="agent-journal-heading"
            >
              <div className="agent-panel-heading">
                <History size={17} />
                <div>
                  <h2 id="agent-journal-heading">Recent agent attempts</h2>
                  <p>Recorded outcomes, not a performance claim</p>
                </div>
              </div>
              <div className="agent-attempt-counts">
                <span>
                  <b>{current?.counts.buys ?? "—"}</b> paper buys
                </span>
                <span>
                  <b>{current?.counts.sells ?? "—"}</b> paper sells
                </span>
                <span>
                  <b>{current?.counts.blocked ?? "—"}</b> blocked
                </span>
              </div>
              {current?.journal.length ? (
                <ol className="agent-attempts">
                  {current.journal.slice(0, visibleAttempts).map((event, i) => (
                    <li key={`${event.symbol}-${event.at}-${i}`}>
                      <span className={`agent-attempt-dot ${event.action}`} />
                      <div>
                        <div className="agent-attempt-title">
                          <strong>{event.symbol}</strong>
                          <span className={`agent-action ${event.action}`}>
                            {actionLabel[event.action]}
                          </span>
                          <time dateTime={new Date(event.at).toISOString()}>
                            {clockTime.format(event.at)} IST
                          </time>
                        </div>
                        {(event.action === "blocked" ||
                          event.action === "abstain") && (
                          <span className="agent-journal-blocker">
                            First blocker ·{" "}
                            {event.stage ?? "legacy stage not recorded"}
                          </span>
                        )}
                        <p>{event.reason}</p>
                        {event.risk && (
                          <small>Risk review · {event.risk}</small>
                        )}
                        {event.quoteReceivedAt != null && (
                          <small>
                            Quote received by server ·{" "}
                            {stamp(event.quoteReceivedAt)}
                          </small>
                        )}
                        {event.stage === "filings" && !event.execution && (
                          <small>
                            Entry veto before simulation · not an
                            execution-model rejection or delay sample.
                          </small>
                        )}
                        {event.fillPrice !== null && (
                          <small>
                            Historical simulated fill · {event.quantity} shares
                            at {money(event.fillPrice)} · fee {money(event.fee)}
                          </small>
                        )}
                        {event.execution || !event.stage ? (
                          <AttemptAudit decision={event} />
                        ) : event.stage !== "filings" ? (
                          <small>
                            No simulation attempted · no execution audit.
                          </small>
                        ) : null}
                        <DisclosureReceipt
                          receipt={event.disclosureGuard}
                          symbol={event.symbol}
                        />
                        <span className="agent-attempt-date">
                          {stamp(event.at)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="agent-empty">
                  {current
                    ? "No agent attempts recorded. The agent may wait or abstain; a fill is never required."
                    : "Attempts unavailable until server status is confirmed."}
                </p>
              )}
              {current && current.journal.length > visibleAttempts && (
                <button
                  className="lens-btn"
                  type="button"
                  onClick={() => setVisibleAttempts(n => n + 8)}
                >
                  Show older attempts <ChevronRight size={13} />
                </button>
              )}
            </section>
          </div>
        </>
      )}
      <footer className="agent-disclaimer">
        <ShieldCheck size={15} />
        <p>
          Paper simulation only. Fixed rules and observed risk gates do not
          guarantee fills, continuous protection or profits. No real-money
          orders, short positions or derivatives. Recorded fill prices are
          historical; fresh marks can expire independently.
        </p>
        <span>NSE / CASH / INR</span>
      </footer>
    </div>
  );
}
