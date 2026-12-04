import React, { useState } from "react";
import { STRATEGIES, STRATEGY_RULESET_VERSION_V2 } from "@shared/lensStrategy";
import {
  TRADER_BLOCKER_LABELS,
  traderActionLabel,
  traderCheckEntries,
  traderModelLabel,
  type TraderChecks,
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
            ORDERED ENTRY CHECKS · {STRATEGY_RULESET_VERSION_V2}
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
        Pause or expiry.
      </p>
      {rows.length ? (
        <div
          className="table-scroll paper-journal-scroll"
          tabIndex={0}
          aria-label="Scroll saved Agent journal"
        >
          <table className="lens-table">
            <caption className="sr-only">
              Latest saved session: time, equity, result, first blocker,
              selected rule, model review and saved hypothetical fill
            </caption>
            <thead>
              <tr>
                <th>Time · IST</th>
                <th>Equity</th>
                <th>Result / first blocker</th>
                <th>Rule</th>
                <th>Model</th>
                <th>Saved fill / fee note</th>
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
                    {row.strategy}
                    <small>
                      {row.ruleStatus ?? "Not recorded"} · {row.rule}
                    </small>
                  </td>
                  <td>{traderModelLabel(row)}</td>
                  <td>
                    {paperSavedFill(row) ? (
                      <span className="mono">
                        {row.quantity} modeled shares ·{" "}
                        {paperModeledMoney(row.fillPrice)} / share
                      </span>
                    ) : row.action === "buy" || row.action === "sell" ? (
                      "Fill details not recorded"
                    ) : null}
                    <small>
                      {row.playbook.feeNote === "modeled-cash-delivery"
                        ? `Modeled NSE cash-delivery charges${paperSavedFill(row) && row.fee != null && Number.isFinite(row.fee) ? ` · ${paperModeledMoney(row.fee)}` : " · amount not recorded"}`
                        : "No fill · no modeled fee"}
                    </small>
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
        Most frequent first blocker:{" "}
        {summary.topBlocker
          ? `${blockerLabel(summary.topBlocker.key)} (${summary.topBlocker.count})`
          : "None recorded"}
      </p>
    </aside>
  );
}
