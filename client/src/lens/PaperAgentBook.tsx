import React, { useState } from "react";
import { STRATEGIES, STRATEGY_RULESET_VERSION_V2 } from "@shared/lensStrategy";
import {
  PAPER_TRADER_BOOK_VERSION,
  TRADER_BOOK_VERSION,
  TRADER_WORKFLOW_STEPS,
  TRADER_BLOCKER_LABELS,
  traderActionLabel,
  traderCheckEntries,
  traderFeeNote,
  traderModelLabel,
  type TraderChecks,
  type TraderJournalRow,
  type TraderStep,
} from "@shared/traderPlaybook";
import { dayTime, decimal } from "./format";
import {
  paperBookDecision,
  paperBookJournal,
  paperBookReadingsCurrent,
  paperModeledMoney,
  paperSavedFill,
  type PaperReceipt,
} from "./paperDeskModel";

const stamp = (at: number) => `${dayTime.format(at)} IST`;
const unknownChecks: TraderChecks = {
  sessionWindow: "unknown",
  niftyRegime: "unknown",
  indiaVix: "unknown",
  ruleStates: "unknown",
  relativeVolume: "unknown",
  displayedBook: "unknown",
  fiveMinute: "unknown",
};
const blockerLabel = (key: keyof typeof TRADER_BLOCKER_LABELS | null) =>
  key ? TRADER_BLOCKER_LABELS[key] : "None recorded";

export function PaperAgentBook({
  receipt,
  symbol,
  now,
}: {
  receipt?: PaperReceipt;
  symbol: string;
  now: number;
}) {
  const selected = paperBookDecision(receipt, symbol, now);
  const row = selected?.row;
  if (row?.playbook.version === TRADER_BOOK_VERSION)
    return <LegacyPaperAgentBook receipt={receipt} symbol={symbol} now={now} />;
  const workflow =
    row?.playbook.version === PAPER_TRADER_BOOK_VERSION &&
    row.ruleset === STRATEGY_RULESET_VERSION_V2
      ? row.playbook.workflow
      : undefined;
  const readingsCurrent = Boolean(
    workflow &&
      !selected?.historical &&
      paperBookReadingsCurrent(receipt, row, symbol, now)
  );
  const reading = (value: number | null | undefined) =>
    readingsCurrent && value != null && Number.isFinite(value) && value > 0
      ? paperModeledMoney(value)
      : "Current reading withheld";
  const sizing = workflow?.sizing;
  const sizingMoney = (paise: number) =>
    readingsCurrent && Number.isSafeInteger(paise) && paise >= 0
      ? paperModeledMoney(paise / 100)
      : "Current reading withheld";
  const sizingShares =
    readingsCurrent &&
    sizing &&
    Number.isSafeInteger(sizing.shares) &&
    sizing.shares >= 0
      ? `${sizing.shares} whole shares`
      : "Current reading withheld";
  const keys = Object.keys(TRADER_WORKFLOW_STEPS) as Array<
    keyof typeof TRADER_WORKFLOW_STEPS
  >;
  return (
    <section
      className="lens-card paper-section paper-agent-book"
      aria-labelledby="paper-agent-book-heading"
    >
      <div className="paper-heading">
        <div>
          <span className="eyebrow">
            TEN SERVER STEPS · {PAPER_TRADER_BOOK_VERSION}
          </span>
          <h2 id="paper-agent-book-heading">Agent book · {symbol}</h2>
        </div>
        <span className="lens-chip">
          {selected
            ? selected.historical
              ? "Historical saved row · not live"
              : readingsCurrent
                ? "Current qualified row"
                : "Saved scan · readings withheld"
            : "Unknown · no matched row"}
        </span>
      </div>
      <p className="paper-note">
        {row
          ? `Recorded ${stamp(row.at)} · selected ${row.strategy}. Steps are server-saved evidence, not an order.`
          : "No playbook for this equity in the latest saved session. No other symbol or session is substituted."}
      </p>
      {receipt?.bookSession && (
        <p className="paper-note">
          Frozen entry equity:{" "}
          <strong>
            {receipt.bookSession.entrySymbol ?? "Legacy session · not recorded"}
          </strong>
          .
          {receipt.bookSession.entrySymbol &&
          receipt.bookSession.entrySymbol !== symbol
            ? " This equity is inspection only; selecting it does not change the frozen run."
            : " Inspection does not change session policy."}
        </p>
      )}
      <ol className="paper-book-checks" aria-label="Ordered Agent book checks">
        {keys.map(key => {
          const step = workflow?.steps[key];
          const status = step?.status ?? "unknown";
          return (
            <li key={key} data-paper-workflow-step={key}>
              <div>
                <strong>{TRADER_WORKFLOW_STEPS[key]}</strong>
                <span className={`paper-check is-${status}`}>{status}</span>
              </div>
              <small>{step?.reason || "No server step recorded"}</small>
              {key === "setup" && (
                <div
                  className="paper-book-rules"
                  aria-label="Three saved v2 rule states"
                >
                  {STRATEGIES.map(({ id }) => (
                    <span key={id}>
                      {id}: <b>{row?.ruleStates?.[id] ?? "unknown"}</b>
                    </span>
                  ))}
                </div>
              )}
              {key === "invalidation" && (
                <small className="mono">
                  Hypothetical invalidation ·{" "}
                  {reading(workflow?.invalidationPrice)}
                </small>
              )}
              {key === "cost" && (
                <small className="mono">
                  Hypothetical modeled cost / share ·{" "}
                  {reading(workflow?.costPerShare)}
                </small>
              )}
              {key === "policy" && sizing && (
                <>
                  <small className="mono">
                    Saved sizing · budget: {sizingMoney(sizing.budgetPaise)} ·
                    invalidation distance / share:{" "}
                    {sizingMoney(sizing.distancePaise)} · modeled cost / share:{" "}
                    {sizingMoney(sizing.costPerSharePaise)}
                  </small>
                  <small>
                    Hypothetical capped candidate size: {sizingShares}. Not
                    guaranteed execution or an actual fill; a Wait remains no
                    fill.
                  </small>
                </>
              )}
            </li>
          );
        })}
      </ol>
      <p className="paper-book-result">
        <strong>
          {row ? traderActionLabel(row.action) : "Unknown · no matched action"}
        </strong>
        {row?.playbook && (
          <> · First blocker: {blockerLabel(row.playbook.firstBlocker)}</>
        )}
      </p>
      {row && (
        <p className="paper-note">
          {traderModelLabel(row)} · Actual saved action; entry checks do not
          promise a fill.
        </p>
      )}
    </section>
  );
}

function LegacyPaperAgentBook({
  receipt,
  symbol,
  now,
}: {
  receipt?: PaperReceipt;
  symbol: string;
  now: number;
}) {
  const selected = paperBookDecision(receipt, symbol, now);
  const row = selected?.row;
  const playbook = row?.playbook;
  const session = receipt?.bookSession;
  const readingsCurrent =
    !selected?.historical &&
    paperBookReadingsCurrent(receipt, row, symbol, now);
  const policy =
    row?.inputMode ??
    session?.inputMode ??
    (receipt?.session?.id === session?.id
      ? receipt?.session?.inputMode
      : undefined);
  const guarded = policy === "guarded";
  const checks: TraderChecks = {
    ...(playbook?.checks ?? unknownChecks),
    ...(guarded && playbook?.checks.filingGuard === undefined
      ? { filingGuard: "unknown" as const }
      : {}),
  };
  const reading = (value: number | null | undefined, suffix = "") =>
    readingsCurrent && value != null && Number.isFinite(value)
      ? `${decimal.format(value)}${suffix}`
      : "Current reading withheld";
  function detail(key: TraderStep) {
    switch (key) {
      case "sessionWindow":
        return session
          ? `${stamp(session.startedAt)} → ${stamp(session.expiresAt)}${session.pausedAt !== null ? ` · paused ${stamp(session.pausedAt)}` : ""}`
          : "No saved session window";
      case "niftyRegime":
        return row?.regime ?? "Not recorded";
      case "indiaVix":
        return reading(playbook?.vix, " points");
      case "ruleStates":
        return row
          ? `Selected ${row.strategy} · ${row.ruleStatus ?? "Not recorded"} · ${row.rule}`
          : "Selected rule not recorded";
      case "relativeVolume":
        return reading(playbook?.relativeVolume, "×");
      case "displayedBook":
        // Missing book evidence must never acquire a spread from another field.
        return playbook?.spreadBps == null
          ? "No spread recorded · displayed book missing or unqualified"
          : reading(playbook.spreadBps, " bps");
      case "fiveMinute":
        return row?.strategy === "reversion"
          ? `Not required for reversion entries · ${row.fiveMinuteContext ?? "Not recorded"}`
          : (row?.fiveMinuteContext ?? "Not recorded");
      case "filingGuard":
        return "Saved filing entry guard · risk-reducing sells are not vetoed";
    }
  }
  return (
    <section
      className="lens-card paper-section paper-agent-book"
      aria-labelledby="paper-agent-book-heading"
    >
      <div className="paper-heading">
        <div>
          <span className="eyebrow">
            LEGACY SAVED BOOK · {TRADER_BOOK_VERSION} ·{" "}
            {STRATEGY_RULESET_VERSION_V2}
          </span>
          <h2 id="paper-agent-book-heading">Agent book · {symbol}</h2>
        </div>
        <span className="lens-chip">
          {selected
            ? selected.historical
              ? "Historical saved row · not live"
              : readingsCurrent
                ? "Current qualified row"
                : "Saved scan · readings withheld"
            : "Unknown · no matched row"}
        </span>
      </div>
      <p className="paper-note">
        {row
          ? `Recorded ${stamp(row.at)} · selected ${row.strategy}. Checks are saved evidence, not an order.`
          : "No playbook for this equity in the latest saved session. No other symbol or session is substituted."}
      </p>
      <ol className="paper-book-checks" aria-label="Ordered Agent book checks">
        {traderCheckEntries(checks).map(({ key, label, status }) => (
          <li key={key}>
            <div>
              <strong>{label}</strong>
              <span className={`paper-check is-${status}`}>{status}</span>
            </div>
            <small>{detail(key)}</small>
            {key === "ruleStates" && (
              <div
                className="paper-book-rules"
                aria-label="Three saved v2 rule states"
              >
                {STRATEGIES.map(({ id }) => (
                  <span key={id}>
                    {id}: <b>{row?.ruleStates?.[id] ?? "unknown"}</b>
                  </span>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
      <p className="paper-book-result">
        <strong>
          {row ? traderActionLabel(row.action) : "Unknown · no matched action"}
        </strong>{" "}
        · First blocker:{" "}
        {playbook ? blockerLabel(playbook.firstBlocker) : "Unknown"}
      </p>
      {row && (
        <p className="paper-note">
          {traderModelLabel(row)} · Actual saved action; entry checks do not
          promise a fill.
        </p>
      )}
    </section>
  );
}

function SavedJournalSteps({ row }: { row: TraderJournalRow }) {
  const legacy = row.playbook.version === TRADER_BOOK_VERSION;
  const workflow =
    row.playbook.version === PAPER_TRADER_BOOK_VERSION &&
    row.ruleset === STRATEGY_RULESET_VERSION_V2
      ? row.playbook.workflow
      : undefined;
  return (
    <details>
      <summary>
        {legacy ? "Legacy saved check statuses" : "Ten saved step results"}
      </summary>
      <ol
        className="paper-book-checks"
        aria-label="Ordered saved journal checks"
      >
        {legacy
          ? traderCheckEntries(row.playbook.checks).map(
              ({ key, label, status }) => (
                <li key={key}>
                  <div>
                    <strong>{label}</strong>
                    <span className={`paper-check is-${status}`}>{status}</span>
                  </div>
                </li>
              )
            )
          : (
              Object.keys(TRADER_WORKFLOW_STEPS) as Array<
                keyof typeof TRADER_WORKFLOW_STEPS
              >
            ).map(key => {
              const step = workflow?.steps[key];
              const status = step?.status ?? "unknown";
              return (
                <li key={key} data-paper-journal-step={key}>
                  <div>
                    <strong>{TRADER_WORKFLOW_STEPS[key]}</strong>
                    <span className={`paper-check is-${status}`}>{status}</span>
                  </div>
                  <small>{step?.reason || "No server step recorded"}</small>
                </li>
              );
            })}
      </ol>
    </details>
  );
}

function SavedJournalAmounts({ row }: { row: TraderJournalRow }) {
  const workflow =
    row.playbook.version === PAPER_TRADER_BOOK_VERSION &&
    row.ruleset === STRATEGY_RULESET_VERSION_V2
      ? row.playbook.workflow
      : undefined;
  const invalidation = workflow?.journalInvalidation;
  const levelRecorded = Boolean(
    invalidation &&
      Number.isFinite(invalidation.price) &&
      invalidation.price > 0 &&
      (invalidation.basis === "original-filled-entry" ||
        invalidation.basis === "candidate")
  );
  const sizing = workflow?.sizing;
  const candidateRecorded = Boolean(
    sizing && Number.isSafeInteger(sizing.shares) && sizing.shares >= 0
  );
  const filled = paperSavedFill(row);
  return (
    <>
      {filled ? (
        <span className="mono">
          Saved hypothetical fill: {row.quantity} modeled shares ·{" "}
          {paperModeledMoney(row.fillPrice)} / share
        </span>
      ) : row.action === "buy" || row.action === "sell" ? (
        "Fill details not recorded"
      ) : (
        "No fill"
      )}
      {candidateRecorded && (
        <small>
          Saved hypothetical capped candidate size: {sizing!.shares} whole
          shares{". Not an actual fill"}
          {row.action !== "buy" && row.action !== "sell"
            ? "; a Wait remains no fill."
            : "."}
        </small>
      )}
      <small className="mono">
        {levelRecorded ? (
          <>
            Saved hypothetical invalidation ·{" "}
            {invalidation!.basis === "original-filled-entry"
              ? "original filled entry"
              : "candidate"}
            : {paperModeledMoney(invalidation!.price)}
          </>
        ) : (
          "Saved invalidation: Not recorded"
        )}
      </small>
      <small>
        {traderFeeNote(row.playbook)}
        {row.playbook.feeNote === "modeled-cash-delivery"
          ? filled && row.fee != null && Number.isFinite(row.fee)
            ? ` · ${paperModeledMoney(row.fee)}`
            : " · amount not recorded"
          : ""}
      </small>
    </>
  );
}

export function PaperAgentJournal({ receipt }: { receipt?: PaperReceipt }) {
  const [limit, setLimit] = useState(32);
  const rows = paperBookJournal(receipt);
  return (
    <section
      className="lens-card paper-section paper-agent-journal"
      aria-labelledby="paper-agent-journal-heading"
    >
      <div className="paper-heading">
        <div>
          <span className="eyebrow">
            LATEST SAVED SESSION · NOT LIVE QUOTES
          </span>
          <h2 id="paper-agent-journal-heading">Agent journal · Hypothetical</h2>
        </div>
      </div>
      <p className="paper-note">
        Newest first in IST. Saved actions and modeled fees remain factual after
        Pause or expiry. Only explicitly saved invalidation levels are shown;
        missing levels are not replaced by current readings or quotes.
      </p>
      {rows.length ? (
        <div
          className="table-scroll paper-journal-scroll"
          tabIndex={0}
          aria-label="Scroll saved Agent journal"
        >
          <table className="lens-table">
            <caption className="sr-only">
              Latest saved session: time, equity, result, first blocker, saved
              step results, selected rule, model review and saved hypothetical
              fill
            </caption>
            <thead>
              <tr>
                <th>Time · IST</th>
                <th>Equity</th>
                <th>Result / first blocker</th>
                <th>Saved steps</th>
                <th>Rule</th>
                <th>Model</th>
                <th>Saved fill / candidate / invalidation / fee note</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((row, index) => (
                <tr key={`${row.at}-${row.symbol}-${index}`}>
                  <td className="mono">
                    <time dateTime={new Date(row.at).toISOString()}>
                      {stamp(row.at)}
                    </time>
                  </td>
                  <th scope="row">{row.symbol}</th>
                  <td>
                    {traderActionLabel(row.action)}
                    <small>
                      First blocker: {blockerLabel(row.playbook.firstBlocker)}
                    </small>
                  </td>
                  <td>
                    <SavedJournalSteps row={row} />
                  </td>
                  <td>
                    {row.strategy}
                    <small>
                      {row.ruleStatus ?? "Not recorded"} · {row.rule}
                    </small>
                  </td>
                  <td>{traderModelLabel(row)}</td>
                  <td>
                    <SavedJournalAmounts row={row} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="paper-empty">
          No saved Agent journal for the latest session. Waiting is valid; no
          example fills are generated.
        </p>
      )}
      {rows.length > limit && (
        <button
          type="button"
          className="lens-btn"
          onClick={() => setLimit(n => n + 64)}
        >
          Show earlier journal rows
        </button>
      )}
      <PaperAgentRecap receipt={receipt} />
    </section>
  );
}

export function PaperAgentRecap({ receipt }: { receipt?: PaperReceipt }) {
  const summary = receipt?.bookSession && receipt.bookSummary;
  if (!summary) return null;
  return (
    <aside
      className="paper-agent-recap"
      aria-label="Completed hypothetical session recap"
    >
      <strong>
        Completed session ·{" "}
        {summary.endedBy === "pause" ? "Paused" : "Session closed"}
      </strong>
      <p className="paper-note">
        Saved through {stamp(summary.endedAt)} · not current quotes
      </p>
      {summary.scans === 0 && (
        <p className="paper-note">No scans ran in this session.</p>
      )}
      <dl className="paper-metrics">
        <div>
          <dt>Scans</dt>
          <dd>{summary.scans}</dd>
        </div>
        <div>
          <dt>Waits</dt>
          <dd>{summary.waits}</dd>
        </div>
        <div>
          <dt>Hypothetical buys</dt>
          <dd>{summary.buys}</dd>
        </div>
        <div>
          <dt>Hypothetical sells</dt>
          <dd>{summary.sells}</dd>
        </div>
      </dl>
      <p className="paper-note">
        {receipt?.bookSession?.entrySymbol
          ? "Most frequent first entry blocker: "
          : "Most frequent first blocker: "}
        {summary.topBlocker
          ? `${blockerLabel(summary.topBlocker.key)} (${summary.topBlocker.count})`
          : "None recorded"}
      </p>
    </aside>
  );
}
