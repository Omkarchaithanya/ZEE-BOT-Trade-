import React, { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import {
  ArrowUpRight,
  LockKeyhole,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  AGENT_UNIVERSE,
  agentMarketWindow,
  type AgentDecision,
} from "@shared/lensAgent";
import {
  paperAnalystLabel,
  paperAnalystNote,
  type PaperAnalystReceipt,
} from "@shared/lensAnalyst";
import {
  STRATEGIES,
  STRATEGY_RULESET_VERSION_V2,
  type StrategyId,
} from "@shared/lensStrategy";
import type { AgentInputMode } from "@shared/lensDisclosures";
import type { PaperRuleStates } from "@shared/lensPaperCockpit";
import { dayTime, decimal, stateName } from "./format";
import { PaperChart } from "./PaperChart";
import { PaperAgentBook, PaperAgentJournal } from "./PaperAgentBook";
import { useReceiptAge } from "./receiptClock";
import {
  acceptsPaperReceipt,
  paperBookJournal,
  paperBookReadingsCurrent,
  paperDecisionReason,
  paperEntrySymbol,
  paperFillEquity,
  paperHasActivity,
  paperModeledMoney,
  paperSavedFill,
  paperSessionState,
  type PaperReceipt,
} from "./paperDeskModel";
import "./paper.css";

const stamp = (at: number) => `${dayTime.format(at)} IST`;
const defaultSymbol = AGENT_UNIVERSE[0].symbol;
type Props = {
  ownerId?: number;
  signedIn: boolean;
  signIn: () => void;
  openSetup: () => void;
  now: number;
  selectedSymbol?: string;
  selectSymbol?: (symbol: string) => void;
};

export default function PaperDesk(props: Props) {
  // Do not mount private queries, mutations or retained results without owner access.
  return props.signedIn && props.ownerId !== undefined ? (
    <OwnerPaperDesk key={props.ownerId} {...props} ownerId={props.ownerId} />
  ) : (
    <PaperAccess {...props} />
  );
}

export function PaperAccess({
  signedIn,
  signIn,
  openSetup,
}: Pick<Props, "signedIn" | "signIn" | "openSetup">) {
  return (
    <section className="lens-card access-card">
      <LockKeyhole size={24} />
      <h2>Private hypothetical Paper Desk</h2>
      <p>
        Only the configured owner can inspect scanner receipts, virtual
        inventory and saved paper actions. Quotes and virtual balances stay
        hidden without owner access.
      </p>
      <button
        type="button"
        className="lens-btn primary"
        onClick={signedIn ? openSetup : signIn}
      >
        {signedIn ? "Verify owner access" : "Sign in as owner"}
      </button>
    </section>
  );
}

function OwnerPaperDesk({
  ownerId,
  now,
  selectedSymbol,
  selectSymbol,
  ...props
}: Props & { ownerId: number }) {
  const [localSymbol, setLocalSymbol] = useState(defaultSymbol);
  const requested = selectedSymbol ?? localSymbol;
  const symbol = AGENT_UNIVERSE.some(item => item.symbol === requested)
    ? requested
    : defaultSymbol;
  const [entrySelection, setEntrySelection] = useState<string | null>(null);
  const entrySymbol = paperEntrySymbol(symbol, entrySelection);
  const select = selectSymbol ?? setLocalSymbol;
  const [mountedAt] = useState(Date.now);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const query = trpc.lens.agentStatus.useQuery(
    { chartSymbol: symbol },
    {
      retry: false,
      staleTime: 0,
      gcTime: 0,
      refetchInterval: 3_000,
      refetchOnMount: "always",
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    }
  );
  const start = trpc.lens.agentStart.useMutation({ retry: false });
  const pause = trpc.lens.agentPause.useMutation({ retry: false });
  const utils = trpc.useUtils();
  const age = useReceiptAge(query.dataUpdatedAt, now);
  const [strategy, setStrategy] = useState<StrategyId>("trend");
  const [inputMode, setInputMode] = useState<AgentInputMode>("guarded");
  const [notice, setNotice] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const revisionFloor = useRef(0);
  const accessLost = [query.error, start.error, pause.error].some(
    error =>
      error?.data?.code === "FORBIDDEN" || error?.data?.code === "UNAUTHORIZED"
  );
  const current =
    acceptsPaperReceipt(
      query.data,
      ownerId,
      query.dataUpdatedAt,
      mountedAt,
      age,
      query.isError || query.isPlaceholderData || accessLost
    ) && query.data!.revision >= revisionFloor.current
      ? query.data
      : undefined;
  const serverNow = current ? Math.max(now, current.serverAt + age) : now;
  const state = current ? paperSessionState(current, serverNow) : undefined;
  const running = state === "scanning" || state === "in position";
  const canStart = Boolean(
    current &&
      current.tokenConfigured &&
      current.marketWindow &&
      agentMarketWindow(serverNow) &&
      !running &&
      !current.session &&
      !pending &&
      !uncertain
  );

  async function control(kind: "start" | "pause") {
    if (busy.current || accessLost || (kind === "start" && !canStart)) return;
    busy.current = true;
    setPending(true);
    setUncertain(true);
    setNotice(
      `${kind === "start" ? "Start" : "Pause"} requested. Waiting for an owner-matched server confirmation.`
    );
    try {
      await utils.lens.agentStatus.cancel();
      const ack =
        kind === "start"
          ? await start.mutateAsync({
              strategy,
              inputMode,
              entrySymbol,
              expectedRevision: current!.revision,
            })
          : await pause.mutateAsync();
      if (!mounted.current) return;
      if (ack.ownerId !== ownerId) throw new Error("Owner mismatch");
      revisionFloor.current = Math.max(revisionFloor.current, ack.revision);
      const result = await query.refetch();
      if (!mounted.current) return;
      if (
        result.isError ||
        result.data?.ownerId !== ownerId ||
        result.data.revision < ack.revision ||
        (kind === "pause" && (result.data.session || !result.data.paper.paused))
      )
        throw new Error("Unconfirmed receipt");
      setUncertain(false);
      setNotice(
        kind === "pause"
          ? "Server confirms paper automation is paused. Virtual holdings are not liquidated. No broker order was sent."
          : "Server acknowledged the hypothetical session. Review the current state and blockers; a fill is never required."
      );
    } catch {
      if (mounted.current)
        setNotice(
          kind === "pause"
            ? "Pause is unconfirmed. Paper automation may still be running. Refresh or retry Pause; no liquidation is implied."
            : "Start is unconfirmed. Do not start again blindly. Use Pause to establish a confirmed stopped state."
        );
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }

  if (accessLost) return <PaperAccess {...props} />;
  const interrupted =
    state === "expired" && current?.detail.startsWith("Interrupted:");
  const pauseDisabled = pause.isPending || pending;
  const pausePaper = () => void control("pause");
  return (
    <div className="paper-desk">
      <PaperStatusStrip receipt={current} symbol={symbol} now={serverNow} />
      <div
        className="paper-operator"
        role="group"
        aria-label="Paper session quick controls"
      >
        <div>
          <span className="eyebrow">HYPOTHETICAL · OWNER DESK</span>
          <strong
            className={
              interrupted
                ? "paper-down"
                : running
                  ? "paper-qualified"
                  : undefined
            }
          >
            {interrupted ? "Interrupted" : (state ?? "State unverified")}
          </strong>
        </div>
        <div className="paper-quick-actions">
          <a
            className="lens-btn paper-setup-jump"
            href="#paper-session-controls"
          >
            Session settings <ArrowUpRight size={13} />
          </a>
          <button
            type="button"
            className="lens-btn paper-halt"
            disabled={pauseDisabled}
            onClick={pausePaper}
            title="Pause paper only; does not sell virtual holdings or contact the broker"
          >
            <Square size={13} aria-hidden="true" /> Halt paper
          </button>
        </div>
      </div>
      {notice && (
        <p className="paper-notice" role="status">
          {notice}
        </p>
      )}
      <PaperEvidence
        receipt={current}
        now={serverNow}
        selectedSymbol={symbol}
        selectSymbol={select}
        pausePaper={pausePaper}
        pauseDisabled={pauseDisabled}
      />
      <section
        id="paper-session-controls"
        className="lens-card paper-controls"
        aria-labelledby="paper-control-heading"
      >
        <div className="paper-heading">
          <div>
            <span className="eyebrow">SESSION POLICY · NSE CASH</span>
            <h2 id="paper-control-heading">Start a hypothetical session</h2>
          </div>
          <span className="lens-chip">
            {current?.session ? "Policy frozen" : "Owner controlled"}
          </span>
        </div>
        <p>
          {current?.detail ??
            "Waiting for a fresh owner-matched server receipt. Retained decisions and balances are withheld."}
        </p>
        {current && (
          <p className="paper-note">
            {current.analystConfigured
              ? "Model configured · proposes only. Deterministic rules and risk still decide; exits never wait for the model."
              : "Model unavailable · if review was required at Start, new paper buys stay blocked without it."}
          </p>
        )}
        <fieldset
          className="paper-settings"
          disabled={
            !current ||
            running ||
            Boolean(current.session) ||
            pending ||
            uncertain
          }
        >
          <legend>Next session policy · frozen on Start</legend>
          <PaperEntryEquityControl
            inspectedSymbol={symbol}
            selection={entrySelection}
            onSelect={setEntrySelection}
          />
          <label>
            Strategy
            <select
              className="lens-select"
              value={strategy}
              onChange={event => setStrategy(event.target.value as StrategyId)}
            >
              {STRATEGIES.map(item => (
                <option
                  key={item.id}
                  value={item.id}
                  disabled={Boolean(
                    current?.lockedStrategy &&
                      current.lockedStrategy !== item.id
                  )}
                >
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Input policy
            <select
              className="lens-select"
              value={inputMode}
              onChange={event =>
                setInputMode(event.target.value as AgentInputMode)
              }
            >
              <option value="guarded">Filing guard (default)</option>
              <option value="market-only">
                Market-only (explicit opt-out)
              </option>
            </select>
          </label>
        </fieldset>
        <p className="paper-note">
          {inputMode === "guarded"
            ? "Missing or vetoed filings block new buys. Never silently falls back to market-only."
            : "Explicit market-only selection: the next session omits the issuer-filings entry veto."}{" "}
          Risk-reducing sells are not blocked by the filing guard.
        </p>
        {current?.session && (
          <p className="paper-note">
            Frozen session: entry equity{" "}
            {current.bookSession?.id === current.session.id
              ? (current.bookSession.entrySymbol ?? "Legacy · not recorded")
              : "Not recorded"}{" "}
            · {current.session.strategy} ·{" "}
            {current.session.ruleset ?? "Legacy rules"} ·{" "}
            {current.session.inputMode ?? "Legacy policy not recorded"} ·
            deadline{" "}
            <span className="mono">{stamp(current.session.expiresAt)}</span> ·
            heartbeat{" "}
            <span className="mono">{stamp(current.session.heartbeatAt)}</span>
          </p>
        )}
        <p className="paper-note">
          Next Start entry equity: <strong>{entrySymbol}</strong>. The scanner
          still audits all eight. Inspecting another chart never changes a
          frozen session or its new-entry equity.
        </p>
        {state === "expired" && current?.session && (
          <p className="paper-note">
            The inactive lease is retained for review. Use Pause paper to clear
            it before explicitly starting again.
          </p>
        )}
        {current?.lockedStrategy && (
          <p className="paper-note">
            Inventory locks the rule to {current.lockedStrategy}. Select that
            strategy before starting.
          </p>
        )}
        <div className="paper-actions">
          <button
            type="button"
            className="lens-btn primary"
            disabled={
              !canStart ||
              Boolean(
                current?.lockedStrategy && current.lockedStrategy !== strategy
              )
            }
            onClick={() => void control("start")}
          >
            <Play size={14} /> Start hypothetical session
          </button>
          <button
            type="button"
            className="lens-btn"
            disabled={query.isFetching || pending}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={14} /> Refresh status
          </button>
        </div>
        <p className="paper-note">
          Scanning ends by 15:15 IST. Restart or expiry requires a new explicit
          Start. Closing this tab does not pause; pausing does not sell virtual
          holdings.
        </p>
      </section>
      <aside className="paper-boundary">
        <ShieldCheck size={18} />
        <div>
          <strong>Hypothetical only · Live routing off</strong>
          <p>This desk cannot submit, modify or cancel broker orders.</p>
          <Link href="/agent">Open the separate Live Agent</Link> ·{" "}
          <Link href="/shadow">Review hypothetical Shadow evidence</Link>
        </div>
      </aside>
    </div>
  );
}

export function PaperEntryEquityControl({
  inspectedSymbol,
  selection,
  onSelect,
}: {
  inspectedSymbol: string;
  selection: string | null;
  onSelect: (symbol: string | null) => void;
}) {
  return (
    <label>
      Entry equity · next Start only
      <select
        className="lens-select"
        value={selection ?? ""}
        onChange={event => onSelect(event.target.value || null)}
      >
        <option value="">
          Use inspected equity ({inspectedSymbol}) · default
        </option>
        {AGENT_UNIVERSE.map(item => (
          <option key={item.symbol} value={item.symbol}>
            {item.symbol} · owner selected
          </option>
        ))}
      </select>
    </label>
  );
}

export function PaperStatusStrip({
  receipt,
  symbol,
  now,
}: {
  receipt?: PaperReceipt;
  symbol: string;
  now: number;
}) {
  const chart = receipt?.chart?.symbol === symbol ? receipt.chart : undefined;
  const age = chart?.evidenceAt == null ? null : now - chart.evidenceAt;
  const qualified =
    receipt?.marketWindow &&
    agentMarketWindow(now) &&
    chart?.state === "live" &&
    chart.validUntil !== null &&
    now < chart.validUntil &&
    age !== null &&
    age >= 0;
  const feed = !receipt
    ? undefined
    : !receipt.tokenConfigured
      ? "unconfigured"
      : !receipt.marketWindow || !agentMarketWindow(now)
        ? "closed"
        : chart?.state === "live" && !qualified
          ? "stale"
          : chart?.state;
  const feedTone = qualified
    ? "paper-qualified"
    : feed === "stale" || feed === "disconnected" || feed === "restricted"
      ? "paper-down"
      : "paper-caution";
  return (
    <dl
      className="paper-status-strip"
      aria-label="Paper evidence and routing status"
    >
      <div>
        <dt>Feed</dt>
        <dd className={feedTone}>{feed ? stateName[feed] : "Unverified"}</dd>
      </div>
      <div>
        <dt>Evidence age</dt>
        <dd className="mono">
          {qualified ? `${Math.floor(age! / 1000)}s` : "—"}
        </dd>
      </div>
      <div>
        <dt>Analyst</dt>
        <dd
          className={
            receipt?.analystConfigured === true
              ? "paper-qualified"
              : "paper-caution"
          }
        >
          {receipt?.analystConfigured === true
            ? "On · proposes only"
            : receipt?.analystConfigured === false
              ? "Off · unavailable"
              : "Unverified"}
        </dd>
      </div>
      <div>
        <dt>Rules</dt>
        <dd className="mono">{STRATEGY_RULESET_VERSION_V2}</dd>
      </div>
      <div className="paper-routing">
        <ShieldCheck size={14} aria-hidden="true" />
        <dt className="sr-only">Broker</dt>
        <dd>Live routing off</dd>
      </div>
    </dl>
  );
}

function PaperModelReview({
  review,
  detail = false,
  barAt = null,
}: {
  review: PaperAnalystReceipt;
  detail?: boolean;
  barAt?: number | null;
}) {
  const proposal = review.proposal;
  const note = detail ? paperAnalystNote(review, barAt) : null;
  return (
    <div className={`paper-model is-${review.status}`}>
      <small className="paper-model-label">{paperAnalystLabel(review)}</small>
      {review.completedAt !== null && detail && (
        <small className="mono">
          Evidence close {stamp(review.completedAt)}
          {review.reviewedRuleStatus
            ? ` · rule was ${review.reviewedRuleStatus}`
            : ""}
        </small>
      )}
      {proposal && (
        <small>
          Proposal: {proposal.stance} ·{" "}
          {proposal.preferredRule === "none"
            ? "no preferred rule"
            : proposal.preferredRule}
          {proposal.abstain && " · abstain"}
        </small>
      )}
      {note && proposal && (
        <small>
          Saved analyst note: {note}
          {proposal.citations.length
            ? ` · Packet fields: ${proposal.citations.join(", ")}`
            : ""}
        </small>
      )}
    </div>
  );
}

function RuleBadge({
  states,
  strategy,
}: {
  states?: PaperRuleStates;
  strategy: StrategyId;
}) {
  const state = states?.[strategy];
  return (
    <span
      className={`paper-rule${state ? ` is-${state}` : ""}`}
      title={state ?? "Not recorded"}
    >
      {state ?? "—"}
    </span>
  );
}

function PaperScanner({
  receipt,
  selectedSymbol,
  select,
  now,
}: {
  receipt?: PaperReceipt;
  selectedSymbol: string;
  select: (symbol: string) => void;
  now: number;
}) {
  const decisions = receipt?.decisions ?? [];
  return (
    <section
      className="lens-card paper-section paper-scanner"
      aria-labelledby="paper-scanner-heading"
    >
      <div className="paper-heading">
        <div>
          <span className="eyebrow">SIGNAL MATRIX</span>
          <h2 id="paper-scanner-heading">Eight-equity scanner</h2>
        </div>
        <small className="mono">
          {receipt ? `As of ${stamp(receipt.serverAt)}` : "No verified receipt"}
        </small>
      </div>
      <p className="paper-note">
        Select an equity to inspect its chart and Agent book. Decisions are
        recorded observations, not executable quotes.
      </p>
      <div
        className="table-scroll"
        tabIndex={0}
        aria-label="Scroll the hypothetical scanner table"
      >
        <table className="lens-table">
          <caption className="sr-only">
            Hypothetical NSE scanner: three deterministic entry rule states,
            model, blocker and spread
          </caption>
          <thead>
            <tr>
              <th scope="col">Equity</th>
              <th scope="col">Regime</th>
              <th scope="col">Trend</th>
              <th scope="col">Breakout</th>
              <th scope="col">Reversion</th>
              <th scope="col">Model</th>
              <th scope="col">Blocker / reason</th>
              <th scope="col">Spread</th>
            </tr>
          </thead>
          <tbody>
            {AGENT_UNIVERSE.map(item => {
              const row = decisions.find(
                decision => decision.symbol === item.symbol
              );
              const currentSpread =
                paperBookReadingsCurrent(receipt, row, item.symbol, now) &&
                row?.playbook?.spreadBps != null &&
                Number.isFinite(row.playbook.spreadBps);
              const selected = selectedSymbol === item.symbol;
              return (
                <tr
                  key={item.symbol}
                  className={selected ? "paper-selected-row" : undefined}
                  onClick={() => select(item.symbol)}
                >
                  <th scope="row">
                    <button
                      type="button"
                      className="table-symbol paper-symbol"
                      aria-pressed={selected}
                      onClick={event => {
                        event.stopPropagation();
                        select(item.symbol);
                      }}
                    >
                      {item.symbol}
                    </button>
                  </th>
                  <td>
                    {row?.regime ?? "—"}
                    {row?.fiveMinuteContext && (
                      <small>5m {row.fiveMinuteContext}</small>
                    )}
                  </td>
                  {STRATEGIES.map(({ id }) => (
                    <td key={id}>
                      <RuleBadge states={row?.ruleStates} strategy={id} />
                    </td>
                  ))}
                  <td>
                    {row?.analyst ? (
                      <PaperModelReview review={row.analyst} />
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    {paperDecisionReason(row)}
                    {row?.stage && <small>Gate: {row.stage}</small>}
                  </td>
                  <td className="mono">
                    {currentSpread
                      ? `${decimal.format(row!.playbook!.spreadBps!)} bps`
                      : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PaperTape({
  receipt,
  pausePaper,
  pauseDisabled,
}: {
  receipt?: PaperReceipt;
  pausePaper?: () => void;
  pauseDisabled?: boolean;
}) {
  const [visibleRows, setVisibleRows] = useState(24);
  const journal = receipt?.bookSession
    ? paperBookJournal(receipt)
    : (receipt?.journal ?? []);
  return (
    <section
      className="lens-card paper-section paper-tape-panel"
      aria-labelledby="paper-tape-heading"
    >
      <div className="paper-heading">
        <div>
          <span className="eyebrow">ORDER-FREE AUDIT</span>
          <h2 id="paper-tape-heading">Decision tape · Hypothetical</h2>
        </div>
        {pausePaper && (
          <button
            type="button"
            className="lens-btn paper-mobile-pause"
            onClick={pausePaper}
            disabled={pauseDisabled}
          >
            <Pause size={13} /> Pause paper
          </button>
        )}
      </div>
      <p className="paper-note">
        Newest first in IST. The three rule verdicts describe entry eligibility;
        the action records what happened.
      </p>
      {journal.length ? (
        <ol
          className="paper-tape"
          tabIndex={0}
          aria-label="Scroll recorded paper decisions"
        >
          {[...journal]
            .sort((a, b) => b.at - a.at)
            .slice(0, visibleRows)
            .map((row, index) => (
              <li key={`${row.at}-${row.symbol}-${index}`}>
                <div>
                  <time
                    className="mono"
                    dateTime={new Date(row.at).toISOString()}
                  >
                    {stamp(row.at)}
                  </time>
                  <strong>{row.symbol}</strong>
                  <span className={`paper-action is-${row.action}`}>
                    Action:{" "}
                    {row.action === "buy" || row.action === "sell"
                      ? `Hypothetical ${row.action}`
                      : row.action}
                  </span>
                </div>
                <div
                  className="paper-tape-rules"
                  aria-label="Deterministic entry verdicts"
                >
                  {STRATEGIES.map(({ id }) => (
                    <span key={id}>
                      {id} <RuleBadge states={row.ruleStates} strategy={id} />
                    </span>
                  ))}
                </div>
                <small>
                  Selected {row.strategy}
                  {row.ruleStatus ? ` · rule: ${row.ruleStatus}` : ""} ·{" "}
                  {row.stage ?? "rule"}
                </small>
                <p>{paperDecisionReason(row)}</p>
                {row.analyst && (
                  <PaperModelReview
                    review={row.analyst}
                    detail
                    barAt={row.barAt}
                  />
                )}
                {paperSavedFill(row) && (
                  <small className="mono">
                    Hypothetical {row.quantity} shares · recorded fill{" "}
                    {paperModeledMoney(row.fillPrice)} · modeled fee{" "}
                    {paperModeledMoney(row.fee)}
                  </small>
                )}
              </li>
            ))}
        </ol>
      ) : (
        <p className="paper-empty">
          No verified decision tape. Waiting is valid; no example fills are
          generated.
        </p>
      )}
      {journal.length > visibleRows && (
        <button
          type="button"
          className="lens-btn"
          onClick={() => setVisibleRows(n => n + 64)}
        >
          Show earlier decisions
        </button>
      )}
    </section>
  );
}

function PaperEquityTrace({ journal }: { journal: readonly AgentDecision[] }) {
  const hasFill = journal.some(paperSavedFill);
  const points = paperFillEquity(journal);
  if (!hasFill)
    return <p className="paper-empty">No hypothetical fills yet.</p>;
  if (!points.length)
    return (
      <p className="paper-empty">
        No fee-adjusted equity samples were saved with these fills. Missing or
        legacy values are not reconstructed.
      </p>
    );
  const latest = points.at(-1)!;
  const first = points[0];
  const width = 440,
    height = 102,
    pad = 10;
  const lo = Math.min(...points.map(point => point.equity));
  const hi = Math.max(...points.map(point => point.equity));
  const x = (sequence: number) =>
    points.length === 1
      ? width / 2
      : pad +
        (width - 2 * pad) *
          ((sequence - first.sequence) / (latest.sequence - first.sequence));
  const y = (equity: number) =>
    hi === lo
      ? height / 2
      : height - pad - (height - 2 * pad) * ((equity - lo) / (hi - lo));
  return (
    <figure
      className="paper-equity"
      aria-label="Recorded hypothetical equity after paper fills"
    >
      <div className="paper-heading">
        <strong>Hypothetical equity after fills</strong>
        <span className="mono">{paperModeledMoney(latest.equity)}</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Fee-adjusted paper equity sampled at saved fills, not a continuous mark"
      >
        {[pad, height / 2, height - pad].map(level => (
          <line
            key={level}
            x1={pad}
            x2={width - pad}
            y1={level}
            y2={level}
            className="paper-equity-grid"
          />
        ))}
        {points.map((point, index) => {
          const prior = points[index - 1];
          return (
            <g key={point.sequence} data-paper-equity-sequence={point.sequence}>
              {prior && prior.sequence + 1 === point.sequence && (
                <line
                  x1={x(prior.sequence)}
                  x2={x(point.sequence)}
                  y1={y(prior.equity)}
                  y2={y(point.equity)}
                  className="paper-equity-line"
                />
              )}
              <circle
                cx={x(point.sequence)}
                cy={y(point.equity)}
                r="2.8"
                className="paper-equity-point"
              >
                <title>{`${stamp(point.at)} · ${paperModeledMoney(point.equity)} equity`}</title>
              </circle>
            </g>
          );
        })}
      </svg>
      <figcaption className="paper-note">
        Latest saved sample at <span className="mono">{stamp(latest.at)}</span>.
        The horizontal axis follows fill sequence; gaps are not filled.
      </figcaption>
    </figure>
  );
}

function countdown(expiresAt: number, now: number) {
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return [
    Math.floor(seconds / 3600),
    Math.floor((seconds % 3600) / 60),
    seconds % 60,
  ]
    .map(value => String(value).padStart(2, "0"))
    .join(":");
}

function PaperAccount({
  receipt,
  now,
  pausePaper,
  pauseDisabled,
}: {
  receipt?: PaperReceipt;
  now: number;
  pausePaper?: () => void;
  pauseDisabled?: boolean;
}) {
  const activity = receipt && paperHasActivity(receipt);
  const state = receipt && paperSessionState(receipt, now);
  const deadline =
    state === "scanning" || state === "in position"
      ? receipt?.session?.expiresAt
      : undefined;
  return (
    <section
      className="lens-card paper-section paper-account"
      aria-labelledby="paper-inventory-heading"
    >
      <div className="paper-heading">
        <div>
          <span className="eyebrow">VIRTUAL LEDGER</span>
          <h2 id="paper-inventory-heading">Virtual inventory · Hypothetical</h2>
        </div>
        <div className="paper-quick-actions">
          <div className="paper-countdown">
            <small>Session remaining</small>
            <span className="mono">
              {deadline !== undefined ? countdown(deadline, now) : "—"}
            </span>
          </div>
          {pausePaper && (
            <button
              type="button"
              className="lens-btn"
              onClick={pausePaper}
              disabled={pauseDisabled}
            >
              <Pause size={14} /> Pause paper
            </button>
          )}
        </div>
      </div>
      <div className="paper-account-body">
        <div>
          {receipt && activity ? (
            <>
              <p className="paper-note">
                Accounting as of{" "}
                <span className="mono">{stamp(receipt.paper.valuedAt)}</span>.
                Entry fees enter modeled cost basis. Virtual holdings are not
                broker holdings; Pause does not liquidate them.
              </p>
              <dl className="paper-metrics">
                <div>
                  <dt>Hypothetical virtual cash</dt>
                  <dd>{paperModeledMoney(receipt.paper.cash)}</dd>
                </div>
              </dl>
              {receipt.paper.positions.length ? (
                <div
                  className="table-scroll"
                  tabIndex={0}
                  aria-label="Scroll virtual inventory"
                >
                  <table className="lens-table">
                    <caption className="sr-only">
                      Hypothetical virtual inventory
                    </caption>
                    <thead>
                      <tr>
                        <th>Equity</th>
                        <th>Hyp. shares</th>
                        <th>Hyp. cost / share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {receipt.paper.positions.map(position => (
                        <tr key={position.symbol}>
                          <th scope="row">{position.symbol}</th>
                          <td className="mono">{position.quantity}</td>
                          <td className="mono">
                            {paperModeledMoney(position.avgPrice)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p>No open virtual inventory.</p>
              )}
            </>
          ) : (
            <p className="paper-empty">
              No hypothetical fills recorded. Virtual holdings and balances are
              withheld until there is paper activity.
            </p>
          )}
        </div>
        <PaperEquityTrace journal={receipt?.journal ?? []} />
      </div>
    </section>
  );
}

export function PaperEvidence({
  receipt,
  now,
  selectedSymbol = defaultSymbol,
  selectSymbol,
  pausePaper,
  pauseDisabled,
}: {
  receipt?: PaperReceipt;
  now: number;
  selectedSymbol?: string;
  selectSymbol?: (symbol: string) => void;
  pausePaper?: () => void;
  pauseDisabled?: boolean;
}) {
  const [activeSymbol, setActiveSymbol] = useState(selectedSymbol);
  const symbol = selectSymbol ? selectedSymbol : activeSymbol;
  const select = selectSymbol ?? setActiveSymbol;
  return (
    <div className="paper-cockpit">
      <div className="paper-tape-lane">
        <PaperTape
          receipt={receipt}
          pausePaper={pausePaper}
          pauseDisabled={pauseDisabled}
        />
        <PaperAgentJournal receipt={receipt} />
      </div>
      <div className="paper-chart-region">
        <PaperChart
          symbol={symbol}
          chart={receipt?.marketWindow ? receipt.chart : undefined}
          journal={receipt?.journal ?? []}
          now={now}
          select={select}
        />
      </div>
      <PaperScanner
        receipt={receipt}
        selectedSymbol={symbol}
        select={select}
        now={now}
      />
      <PaperAgentBook receipt={receipt} symbol={symbol} now={now} />
      <PaperAccount
        receipt={receipt}
        now={now}
        pausePaper={pausePaper}
        pauseDisabled={pauseDisabled}
      />
    </div>
  );
}
