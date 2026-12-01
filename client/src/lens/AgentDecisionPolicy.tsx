import { Link } from "wouter";
import { ArrowRight, ChevronRight, ShieldCheck } from "lucide-react";
import {
  DISCLOSURE_LIMITS,
  DISCLOSURE_SOURCE,
  DISCLOSURE_STATUS_LABEL,
  isDisclosureCurrent,
  type AgentInputMode,
  type DisclosureGuardReceipt,
  type DisclosureSummary,
} from "@shared/lensDisclosures";
import type { AgentDecision, AgentSession } from "@shared/lensAgent";
import { dayTime } from "./format";

export const inputModeLabel = (mode?: AgentInputMode) =>
  mode === "guarded"
    ? "With filing guard"
    : mode === "market-only"
      ? "Market only"
      : "Legacy · no new buys under this version";

const stamp = (at: number | null | undefined) =>
  at == null ? "Not recorded" : `${dayTime.format(at)} IST`;

const guardLabels: Record<DisclosureGuardReceipt["status"], string> = {
  "market-only": "Not used · market-only run",
  "source-not-current": "New entry locked · source not current",
  "recent-filing": "New entry locked · recent issuer filing",
  "no-recent-filing-in-response":
    "No recent filing in this response · not a buy signal",
};

export function DisclosureReceipt({
  receipt,
  symbol,
}: {
  receipt?: DisclosureGuardReceipt;
  symbol: string;
}) {
  if (!receipt) return null;
  return (
    <details className="agent-evidence agent-guard-receipt">
      <summary>
        Recorded filing gate <ChevronRight size={12} />
      </summary>
      <dl>
        <div>
          <dt>Gate verdict</dt>
          <dd>{guardLabels[receipt.status]}</dd>
        </div>
        <div>
          <dt>Issuer source</dt>
          <dd>
            {receipt.status === "market-only" ? "Not used" : DISCLOSURE_SOURCE}
          </dd>
        </div>
        <div>
          <dt>Guard version</dt>
          <dd>{receipt.version}</dd>
        </div>
        <div>
          <dt>Evaluated at</dt>
          <dd>{stamp(receipt.evaluatedAt)}</dd>
        </div>
        <div>
          <dt>Source state at decision</dt>
          <dd>
            {receipt.sourceStatus
              ? DISCLOSURE_STATUS_LABEL[receipt.sourceStatus]
              : "Optional issuer data not used in this run"}
          </dd>
        </div>
        <div>
          <dt>Source receipt / fetched at</dt>
          <dd>{stamp(receipt.fetchedAt)}</dd>
        </div>
        <div>
          <dt>Response valid until</dt>
          <dd>{stamp(receipt.validUntil)}</dd>
        </div>
        <div>
          <dt>Filing publication</dt>
          <dd>{stamp(receipt.publishedAt)}</dd>
        </div>
        <div>
          <dt>Revision first observed by server</dt>
          <dd>{stamp(receipt.revisionFirstSeenAt)}</dd>
        </div>
        <div>
          <dt>Publication-based hold expiry</dt>
          <dd>{stamp(receipt.holdUntil)}</dd>
        </div>
        <div>
          <dt>Observed filing / revision fingerprint</dt>
          <dd>
            {receipt.filingId ?? "None recorded"} /{" "}
            {receipt.revisionId ?? "None recorded"}
          </dd>
        </div>
      </dl>
      <p>
        Historical receipt, not current issuer context. A fetch or newly
        observed revision is not a new publication. Sells are never gated by
        filings.
      </p>
      <Link
        href={`/intelligence?symbol=${encodeURIComponent(symbol)}#issuer-disclosures`}
      >
        Inspect {symbol} issuer disclosures <ArrowRight size={12} />
      </Link>
    </details>
  );
}

export function AgentDecisionPolicy({
  inputMode,
  onModeChange,
  disabled,
  session,
  sessionCurrent,
  receiptFresh,
  disclosures,
  marketEvidence,
  strategyName,
  latestDecision,
  now,
}: {
  inputMode: AgentInputMode;
  onModeChange: (mode: AgentInputMode) => void;
  disabled: boolean;
  session?: AgentSession | null;
  sessionCurrent: boolean;
  receiptFresh: boolean;
  disclosures?: DisclosureSummary;
  marketEvidence?: {
    state: "unconfigured" | "closed" | "awaiting" | "qualified";
    validUntil: number | null;
    count: number;
  };
  strategyName?: string;
  latestDecision?: AgentDecision;
  now: number;
}) {
  const source = receiptFresh ? disclosures : undefined;
  const sourceCurrent = Boolean(source && isDisclosureCurrent(source, now));
  const sourceLabel = !source
    ? "Current issuer status hidden"
    : source.status === "available" && !sourceCurrent
      ? "Response expired"
      : DISCLOSURE_STATUS_LABEL[source.status];
  const market = receiptFresh ? marketEvidence : undefined;
  const marketQualified = Boolean(
    market?.state === "qualified" &&
      market.count > 0 &&
      market.validUntil !== null &&
      now < market.validUntil
  );
  const marketLabel = !market
    ? "Not eligible · fresh receipt required"
    : market.state === "closed"
      ? "Not eligible · cash window closed"
      : market.state === "unconfigured"
        ? "Not eligible · feed not connected"
        : marketQualified
          ? `${market.count} / 8 books eligible for modeling`
          : "Not eligible · awaiting current cash book";
  const effectiveMode = sessionCurrent ? session?.inputMode : inputMode;
  return (
    <section className="agent-policy" aria-labelledby="agent-policy-heading">
      <div className="agent-section-heading">
        <div>
          <span className="agent-section-index">
            DECISION CONTRACT / NO EDGE DEMONSTRATED
          </span>
          <h2 id="agent-policy-heading">
            Evidence first. Permission is not a signal.
          </h2>
        </div>
        <Link
          className="agent-policy-link"
          href="/intelligence#issuer-disclosures"
        >
          Inspect issuer source <ArrowRight size={13} />
        </Link>
      </div>
      <div className="agent-policy-reading">
        <span>
          <b>
            {sessionCurrent
              ? "Active policy"
              : session
                ? "Reported policy · not current"
                : "Active policy"}
          </b>{" "}
          {receiptFresh && session
            ? inputModeLabel(session.inputMode)
            : "No current armed policy confirmed"}
        </span>
        <span>
          <b>Next explicit Start</b> {inputModeLabel(inputMode)}
        </span>
      </div>
      <fieldset
        className="agent-input-modes"
        disabled={disabled}
        aria-describedby="agent-mode-boundary"
      >
        <legend>Choose inputs for the next paper run</legend>
        {(["guarded", "market-only"] as const).map(mode => (
          <label
            className={`agent-input-mode ${inputMode === mode ? "selected" : ""}`}
            key={mode}
            title={
              mode === "guarded"
                ? "Require a current complete issuer response for new entries"
                : "Explicitly start without optional issuer data; never an automatic fallback"
            }
          >
            <input
              type="radio"
              name="agent-input-mode"
              value={mode}
              checked={inputMode === mode}
              onChange={() => onModeChange(mode)}
            />
            <span>
              <strong>{inputModeLabel(mode)}</strong>
              <small>
                {mode === "guarded"
                  ? "Default · missing, stale or recent filings lock new entries only."
                  : "Explicit opt-out · optional issuer data not used in that run."}
              </small>
            </span>
          </label>
        ))}
      </fieldset>
      <p id="agent-mode-boundary" className="agent-policy-boundary">
        Frozen on Start; no automatic downgrade or re-arm. Pause and confirm the
        stopped state before changing an active or uncertain run. When closed,
        the owner can configure the next run.
      </p>
      <ol className="agent-decision-flow" aria-label="Paper decision checks">
        <li>
          <span>01 / MARKET ELIGIBILITY</span>
          <strong>{marketLabel}</strong>
          <p>
            Quote, displayed book and independent deadlines must qualify. A
            chart cannot trigger an entry.
          </p>
          {marketQualified && (
            <small>Book snapshot deadline · {stamp(market?.validUntil)}</small>
          )}
        </li>
        <li>
          <span>02 / COMPLETED RULE</span>
          <strong>{strategyName ?? "Selected playbook"}</strong>
          <p>
            Entry rules use eligible post-arm completed bars. A risk exit can
            instead use a fresh, qualified bid. No bar is replayed.
          </p>
        </li>
        <li>
          <span>03 / ISSUER CONTEXT</span>
          <strong>
            {effectiveMode === "market-only"
              ? "Optional issuer data not used in this run"
              : effectiveMode === undefined
                ? "Legacy run · new entries locked"
                : sourceLabel}
          </strong>
          <p>
            {effectiveMode === "market-only"
              ? "Market and risk requirements still apply. No issuer-derived direction or fallback."
              : `Guarded buys need a complete current response; matching filings published in the last ${DISCLOSURE_LIMITS.holdMs / 60_000} minutes veto new entries. Sells are unaffected.`}
          </p>
          {source && (
            <small>
              Fetched · {stamp(source.fetchedAt)}
              <br />
              Response deadline · {stamp(source.validUntil)}
              <br />
              {source.detail}
            </small>
          )}
        </li>
        <li>
          <span>04 / SIZE & SIMULATE</span>
          <strong>Risk gate → virtual ledger only</strong>
          <p>
            Whole shares, cash, exposure and daily loss limits. Displayed
            liquidity, modeled fees and slippage remain binding.
          </p>
        </li>
      </ol>
      <div className="agent-policy-foot">
        <ShieldCheck size={14} />
        <p>
          {effectiveMode === "guarded" && !sourceCurrent ? (
            <>
              <strong>Only new entries are locked by the filing gate.</strong>{" "}
              An otherwise admitted Start may watch or reduce risk in the cash
              window.{" "}
            </>
          ) : null}
          Eligible coverage is not probability, a rule match is not proof of an
          edge, and abstaining is not a failure. Snapshots expire independently
          of the session.
        </p>
      </div>
      {receiptFresh && latestDecision && (
        <div className="agent-latest-evidence">
          <span>LATEST RECORDED EVENT · HISTORICAL</span>
          <p>
            <b>
              {latestDecision.symbol} /{" "}
              {latestDecision.stage ?? "legacy stage not recorded"}
            </b>{" "}
            · {latestDecision.reason}
            {latestDecision.risk ? ` · ${latestDecision.risk}` : ""}
          </p>
          <small>
            Event · {stamp(latestDecision.at)} · Evidence deadline ·{" "}
            {stamp(latestDecision.evidenceUntil)} (not a current quote)
          </small>
        </div>
      )}
    </section>
  );
}
