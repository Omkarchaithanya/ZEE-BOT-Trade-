import React, { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { LockKeyhole, Pause, Play, RefreshCw, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { AGENT_UNIVERSE } from "@shared/lensAgent";
import {
  paperAnalystLabel,
  type PaperAnalystReceipt,
} from "@shared/lensAnalyst";
import {
  STRATEGIES,
  STRATEGY_RULESET_VERSION_V2,
  type StrategyId,
} from "@shared/lensStrategy";
import type { AgentInputMode } from "@shared/lensDisclosures";
import { dayTime, money } from "./format";
import { useReceiptAge } from "./receiptClock";
import {
  acceptsPaperReceipt,
  paperDecisionReason,
  paperHasActivity,
  paperMarksCurrent,
  paperSessionState,
  type PaperReceipt,
} from "./paperDeskModel";
import "./paper.css";

const stamp = (at: number) => `${dayTime.format(at)} IST`;
type Props = {
  ownerId?: number;
  signedIn: boolean;
  signIn: () => void;
  openSetup: () => void;
  now: number;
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
        inventory or hypothetical returns. No sample balances, quotes or
        performance are shown.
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
  ...props
}: Props & { ownerId: number }) {
  const [mountedAt] = useState(Date.now);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const query = trpc.lens.agentStatus.useQuery(undefined, {
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 3_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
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
  return (
    <div className="paper-desk">
      <section
        className="lens-card paper-controls"
        aria-labelledby="paper-control-heading"
      >
        <div className="paper-heading">
          <div>
            <span className="eyebrow">HYPOTHETICAL · NSE CASH ONLY</span>
            <h2 id="paper-control-heading">Observe. Explain. Simulate.</h2>
            <p>
              One owner-started paper session. No manual tickets or broker
              routing.
            </p>
          </div>
          <span className="lens-chip" role="status">
            {current ? state : "State unverified"}
          </span>
        </div>
        <p>
          {current?.detail ??
            "Waiting for a fresh owner-matched server receipt. Retained decisions and balances are withheld."}
        </p>
        <p className="paper-note mono">
          {STRATEGY_RULESET_VERSION_V2} · 1m decisions with closed 5m context
          for trend/breakout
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
            Frozen session: {current.session.strategy} ·{" "}
            {current.session.ruleset ?? "Legacy rules"} ·{" "}
            {current.session.inputMode ?? "Legacy policy not recorded"} ·
            deadline {stamp(current.session.expiresAt)} · heartbeat{" "}
            {stamp(current.session.heartbeatAt)}
          </p>
        )}
        {state === "expired" && current?.session && (
          <p className="paper-note">
            The expired lease is retained for review. Use Pause paper to clear
            it before choosing a new policy and explicitly starting again.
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
            <Play size={14} />
            Start hypothetical session
          </button>
          <button
            type="button"
            className="lens-btn"
            disabled={pause.isPending || pending}
            onClick={() => void control("pause")}
          >
            <Pause size={14} />
            Pause paper
          </button>
          <button
            type="button"
            className="lens-btn"
            disabled={query.isFetching || pending}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={14} />
            Refresh status
          </button>
        </div>
        <p className="paper-note">
          A restart, expired heartbeat or deadline requires a new explicit
          Start. Scanning ends by 15:15 IST. Closing this tab is not Pause;
          pausing does not sell virtual holdings.
        </p>
        {notice && (
          <p className="paper-notice" role="status" aria-live="polite">
            {notice}
          </p>
        )}
      </section>
      <PaperEvidence receipt={current} now={serverNow} />
      <aside className="paper-boundary">
        <ShieldCheck size={18} />
        <div>
          <strong>Hypothetical only · live routing is separate</strong>
          <p>
            This desk cannot submit, modify or cancel broker orders. No
            performance or protection is promised.
          </p>
          <Link href="/agent">Open the unchanged live control room</Link> ·{" "}
          <Link href="/shadow">Review hypothetical shadow evidence</Link>
        </div>
      </aside>
    </div>
  );
}

function PaperModelReview({
  review,
  detail = false,
}: {
  review: PaperAnalystReceipt;
  detail?: boolean;
}) {
  const proposal = review.proposal;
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
      {proposal && detail && (
        <small>
          {proposal.reason}
          {proposal.citations.length
            ? ` · Packet fields: ${proposal.citations.join(", ")}`
            : ""}
        </small>
      )}
    </div>
  );
}

export function PaperEvidence({
  receipt,
  now,
}: {
  receipt?: PaperReceipt;
  now: number;
}) {
  const activity = receipt && paperHasActivity(receipt);
  const marksCurrent = receipt && paperMarksCurrent(receipt, now);
  const decisions = receipt?.decisions ?? [];
  const [visibleRows, setVisibleRows] = useState(32);
  return (
    <>
      <section
        className="lens-card paper-section"
        aria-labelledby="paper-scanner-heading"
      >
        <div className="paper-heading">
          <h2 id="paper-scanner-heading">
            Eight-equity scanner · Hypothetical
          </h2>
          <small>
            {receipt
              ? `Receipt as of ${stamp(receipt.serverAt)}`
              : "No verified receipt"}
          </small>
        </div>
        <p className="paper-note">
          Last server decisions, not current executable quotes. Every skip
          retains its first blocker.
        </p>
        <div className="table-scroll">
          <table className="lens-table">
            <caption className="sr-only">
              Hypothetical NSE equity scanner with per-symbol blockers
            </caption>
            <thead>
              <tr>
                <th>Equity</th>
                <th>Rule / action</th>
                <th>Model · proposal only</th>
                <th>Regime / closed 5m</th>
                <th>Blocker or rationale</th>
                <th>Decision as-of · IST</th>
              </tr>
            </thead>
            <tbody>
              {AGENT_UNIVERSE.map(item => {
                const decision = decisions.find(
                  row => row.symbol === item.symbol
                );
                return (
                  <tr key={item.symbol}>
                    <td>
                      <strong>{item.symbol}</strong>
                      <small>{item.name}</small>
                    </td>
                    <td>
                      {decision
                        ? `${decision.strategy} · ${decision.ruleStatus ?? "legacy rule"}`
                        : "Awaiting scan"}
                      {decision && <small>Action: {decision.action}</small>}
                    </td>
                    <td>
                      {decision?.analyst ? (
                        <PaperModelReview review={decision.analyst} />
                      ) : (
                        "No recorded review"
                      )}
                    </td>
                    <td>
                      {decision?.regime ?? "—"}
                      {decision?.fiveMinuteContext && (
                        <small>{decision.fiveMinuteContext}</small>
                      )}
                    </td>
                    <td>
                      {paperDecisionReason(decision)}
                      {decision?.stage && <small>Gate: {decision.stage}</small>}
                    </td>
                    <td className="mono">
                      {decision ? stamp(decision.at) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <section
        className="lens-card paper-section"
        aria-labelledby="paper-inventory-heading"
      >
        <h2 id="paper-inventory-heading">
          Virtual inventory & fee-adjusted P&amp;L · Hypothetical
        </h2>
        {receipt && activity ? (
          <>
            <p className="paper-note">
              Accounting receipt as of {stamp(receipt.paper.valuedAt)}. Entry
              fees are included in cost basis; realized P&amp;L includes modeled
              entry and exit fees. Open P&amp;L uses the current bid less
              estimated slippage and exit charges; it is not an executable
              return.
            </p>
            <dl className="paper-metrics">
              <div>
                <dt>Hypothetical virtual cash</dt>
                <dd>{money(receipt.paper.cash)}</dd>
              </div>
              <div>
                <dt>Hypothetical realized · net fees</dt>
                <dd>{money(receipt.paper.realized)}</dd>
              </div>
              <div>
                <dt>Hypothetical unrealized · modeled net</dt>
                <dd>
                  {marksCurrent
                    ? money(receipt.paper.unrealized)
                    : "Mark withheld"}
                </dd>
              </div>
              <div>
                <dt>Hypothetical marked equity</dt>
                <dd>
                  {marksCurrent ? money(receipt.paper.equity) : "Mark withheld"}
                </dd>
              </div>
            </dl>
            {receipt.paper.positions.length ? (
              <div className="table-scroll">
                <table className="lens-table">
                  <caption className="sr-only">
                    Hypothetical virtual inventory
                  </caption>
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Hypothetical shares</th>
                      <th>Hypothetical cost / share · fees included</th>
                      <th>Hypothetical bid mark</th>
                      <th>Hypothetical unrealized</th>
                    </tr>
                  </thead>
                  <tbody>
                    {receipt.paper.positions.map(position => {
                      const valid =
                        receipt.marketWindow &&
                        position.markValidUntil !== null &&
                        now < position.markValidUntil;
                      return (
                        <tr key={position.symbol}>
                          <td>{position.symbol}</td>
                          <td>{position.quantity}</td>
                          <td>{money(position.avgPrice)}</td>
                          <td>
                            {valid
                              ? money(position.mark)
                              : "Withheld · stale or missing"}
                          </td>
                          <td>
                            {valid ? money(position.unrealized) : "Withheld"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No open virtual inventory. Past results are hypothetical.</p>
            )}
          </>
        ) : (
          <p className="paper-empty">
            No hypothetical fills recorded. Virtual cash, balances and returns
            remain blank until the desk has actual paper activity.
          </p>
        )}
      </section>
      <section
        className="lens-card paper-section"
        aria-labelledby="paper-tape-heading"
      >
        <h2 id="paper-tape-heading">Decision tape · Hypothetical</h2>
        <p className="paper-note">
          Historical server decisions, newest first. A wait, hold or blocked
          entry is not a fill.
        </p>
        {receipt?.journal.length ? (
          <ol className="paper-tape">
            {[...receipt.journal]
              .sort((a, b) => b.at - a.at)
              .slice(0, visibleRows)
              .map((row, index) => (
                <li key={`${row.at}-${row.symbol}-${index}`}>
                  <div>
                    <time className="mono">{stamp(row.at)}</time>
                    <strong>{row.symbol}</strong>
                    <span className={`paper-action is-${row.action}`}>
                      {row.action === "buy" || row.action === "sell"
                        ? `Hypothetical ${row.action}`
                        : row.action}
                    </span>
                    <span>
                      {row.strategy}
                      {row.ruleStatus
                        ? ` · rule: ${row.ruleStatus}`
                        : ""} · {row.stage ?? "rule"}
                    </span>
                  </div>
                  <p>{paperDecisionReason(row)}</p>
                  {row.analyst && (
                    <PaperModelReview review={row.analyst} detail />
                  )}
                  {(row.action === "buy" || row.action === "sell") && (
                    <small>
                      Hypothetical {row.quantity ?? "—"} shares · recorded fill{" "}
                      {money(row.fillPrice)} · modeled fee {money(row.fee)}
                    </small>
                  )}
                </li>
              ))}
          </ol>
        ) : (
          <p className="paper-empty">
            No verified decision tape. Waiting is valid; no examples or returns
            are generated.
          </p>
        )}
        {receipt && receipt.journal.length > visibleRows && (
          <button
            type="button"
            className="lens-btn"
            onClick={() => setVisibleRows(n => n + 64)}
          >
            Show earlier decisions
          </button>
        )}
      </section>
    </>
  );
}
