import type { AgentDecision } from "@shared/lensAgent";
import { paperAnalystLabel, paperAnalystNote } from "@shared/lensAnalyst";
import { INSTRUMENTS } from "@shared/lensMarket";
import {
  traderJournalRows,
  traderCheckEntries,
  TRADER_BLOCKER_LABELS,
  traderActionLabel,
  traderModelLabel,
} from "@shared/traderPlaybook";
import type { ChatAnswer } from "./chat";

/** Owner-checked saved tape only: reading this must not scan markets or run a worker. */
export type PaperActivity = {
  serverAt: number;
  state:
    | "unconfigured"
    | "idle"
    | "working"
    | "paused"
    | "expired"
    | "interrupted";
  activeSessionId: string | null;
  /** Latest tracked owner paper session, even when paused/cutoff/unconfigured. */
  bookSessionId?: string | null;
  journal: readonly AgentDecision[];
};
export type PaperActivityLoader = () => PaperActivity | Promise<PaperActivity>;

const clock = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "Asia/Kolkata",
});
const validTime = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;
const time = (value: number | null | undefined) =>
  validTime(value) ? `${clock.format(value)} IST` : "missing";
const equities = new Set(
  INSTRUMENTS.filter(i => i.kind === "equity").map(i => i.symbol)
);

/** Read only the versioned book of the tracked owner session; never infer a run. */
export function paperBookAnswer(
  activity: PaperActivity | null,
  selected: string,
  target?: string
): ChatAnswer {
  const result = (
    text: string,
    symbol = target ?? selected,
    evidence: ChatAnswer["evidence"] = null
  ): ChatAnswer => ({ text, symbol, evidence, mode: "rules" });
  const disclaimer =
    "Saved paper book only—not live. Chat cannot buy or sell; hypothetical fills are not broker trades.";
  if (!activity)
    return result(`The saved paper book is unavailable. ${disclaimer}`);
  const id = activity.activeSessionId ?? activity.bookSessionId;
  const heading = `Paper book: ${activity.state}. Read at ${time(activity.serverAt)}.`;
  const rows = traderJournalRows(activity.journal, id).filter(
    row => equities.has(row.symbol) && (!target || row.symbol === target)
  );
  const row = rows[0];
  if (!row)
    return result(
      `${heading} No saved versioned book row${target ? ` for ${target}` : ""}${id ? " in the tracked session" : "; no tracked session is available"}. No other symbol or session was substituted. ${disclaimer}`
    );
  const historical = activity.state !== "working" || !activity.activeSessionId;
  const scope = historical
    ? "Historical tracked session"
    : "Active session, latest saved row";
  const states = (["trend", "breakout", "reversion"] as const)
    .map(rule => `${rule}: ${row.ruleStates?.[rule] ?? "not recorded"}`)
    .join("; ");
  const checks =
    row.playbook.checks &&
    traderCheckEntries(row.playbook.checks)
      .map(
        ({ label, status }) =>
          `${label}: ${status === "pass" || status === "block" ? status : "unknown"}`
      )
      .join("; ");
  const blocker = row.playbook.firstBlocker;
  const blockerLabel =
    blocker && Object.hasOwn(TRADER_BLOCKER_LABELS, blocker)
      ? TRADER_BLOCKER_LABELS[blocker]
      : blocker === null
        ? "none recorded"
        : "unknown / not recorded";
  const actualFill =
    (row.action === "buy" || row.action === "sell") &&
    row.side === row.action &&
    Number.isSafeInteger(row.quantity) &&
    row.quantity! > 0 &&
    typeof row.fillPrice === "number" &&
    Number.isFinite(row.fillPrice) &&
    row.fillPrice > 0 &&
    typeof row.fee === "number" &&
    Number.isFinite(row.fee) &&
    row.fee >= 0;
  const fill = actualFill
    ? ` Hypothetical saved fill: ${row.quantity} whole shares; fee INR ${row.fee!.toFixed(2)}.`
    : "";
  const note =
    validTime(row.barAt) && row.analyst?.completedAt === row.barAt
      ? paperAnalystNote(row.analyst, row.barAt)
      : null;
  return result(
    `${heading} ${scope}: ${row.symbol} at ${time(row.at)}; completed bar ${time(row.barAt)}. Actual saved action: ${traderActionLabel(row.action)} (${row.action}); ${row.strategy} rule: ${row.rule}. All v2 entry states — ${states}. First blocker: ${blockerLabel}. Saved checks — ${checks || "unknown / not recorded"}.${fill} ${traderModelLabel(row)}; a saved proposal is not an action.${note ? ` Validated saved analyst note: ${note}` : " Validated saved analyst note: not recorded for this bar."} ${disclaimer}`,
    row.symbol,
    {
      source: "saved-paper-book",
      state: historical ? "historical" : "saved-not-live",
      exchangeAt: null,
      providerAt: null,
      receivedAt: null,
      barCloseAt: row.barAt ?? null,
      barConfirmedAt: row.barConfirmedAt ?? null,
    }
  );
}

/** No market, model, broker, settings, or account reads belong in this module. */
export function paperActivityAnswer(
  activity: PaperActivity | null,
  selected: string,
  target?: string
): ChatAnswer {
  const result = (
    text: string,
    symbol = target ?? selected,
    evidence: ChatAnswer["evidence"] = null
  ): ChatAnswer => ({ text, symbol, evidence, mode: "rules" });
  const disclaimer =
    "Saved paper tape only; hypothetical actions are not real broker fills. No current market evidence was fetched.";
  if (!activity)
    return result(
      `The saved paper activity is unavailable. I cannot verify what the bot is doing. ${disclaimer}`
    );
  const heading = `Paper bot state: ${activity.state}. Tape read at ${time(activity.serverAt)}.`;
  const historical = ["paused", "expired", "interrupted"].includes(
    activity.state
  );
  let rows = activity.journal.filter(row => equities.has(row.symbol));
  // Never borrow a decision from a different session while a current run exists.
  if (activity.activeSessionId)
    rows = rows.filter(row => row.sessionId === activity.activeSessionId);
  else if (!historical) rows = [];
  else {
    const latest = [...rows].sort((a, b) => b.at - a.at)[0];
    rows = latest ? rows.filter(row => row.sessionId === latest.sessionId) : [];
  }
  if (target) rows = rows.filter(row => row.symbol === target);
  rows = [...rows].sort((a, b) => b.at - a.at);
  const row = rows[0];
  if (!row)
    return result(
      `${heading} No recorded paper decision${target ? ` for ${target}` : ""}${activity.activeSessionId ? " in the current session" : historical ? " in the prior run" : "; no active session tape is available"}. I will not substitute another symbol or session. ${disclaimer}`
    );
  const prior = historical || !activity.activeSessionId;
  const scope = prior
    ? "Historical prior run (not current activity)"
    : "Current session, latest recorded decision (not a live observation)";
  const now = Math.max(Date.now(), activity.serverAt);
  const clocks = [
    row.quoteAt,
    row.providerAt,
    row.quoteReceivedAt,
    row.barAt,
    row.barConfirmedAt,
  ];
  const missing = clocks.some(value => !validTime(value));
  const stale = validTime(row.evidenceUntil) && row.evidenceUntil <= now;
  const future =
    clocks.some(value => validTime(value) && value > now) || row.at > now;
  const state = prior
    ? "historical"
    : stale
      ? "stale"
      : missing || !validTime(row.evidenceUntil)
        ? "missing"
        : future
          ? "unqualified"
          : "recorded-qualified";
  const qualification = prior
    ? `Historical evidence, not current${stale ? "; recorded validity has expired (stale)" : ""}${missing ? "; some clocks are missing" : ""}.`
    : stale
      ? `Stale: recorded evidence validity expired at ${time(row.evidenceUntil)}.${missing ? " Some clocks are missing." : ""}`
      : missing || !validTime(row.evidenceUntil)
        ? "Missing evidence clocks or validity; current qualification cannot be verified."
        : future
          ? "Unqualified: a recorded clock is in the future."
          : `Recorded evidence validity ends at ${time(row.evidenceUntil)}; this is not a fresh feed check.`;
  const action = (item: AgentDecision) =>
    item.action === "buy" || item.action === "sell"
      ? `HYPOTHETICAL PAPER ${item.action.toUpperCase()}`
      : item.action === "hold"
        ? "HOLD / WAIT"
        : item.action === "intent"
          ? "INTENT (not a fill)"
          : `WAIT / ${item.action.toUpperCase()}`;
  const ruleStates = (item: AgentDecision) =>
    (["trend", "breakout", "reversion"] as const)
      .map(rule => `${rule}: ${item.ruleStates?.[rule] ?? "not recorded"}`)
      .join("; ");
  const details = rows
    .slice(0, 3)
    .map(
      item =>
        `${item.symbol} at ${time(item.at)}: Stored entry rule states — ${ruleStates(item)}. Actual recorded action: ${action(item)}; selected ${item.strategy} rule: ${item.rule}. Reason: ${item.reason}${item.risk ? ` Risk: ${item.risk}` : ""}`
    )
    .join(" ");
  // Older tapes have no analyst receipt. Never infer a model run from the rule action.
  const analyst = row.analyst;
  const note = paperAnalystNote(analyst, row.barAt);
  const bound = validTime(row.barAt) && analyst?.completedAt === row.barAt;
  const model = analyst
    ? ` Recorded model receipt: ${paperAnalystLabel(analyst)}; ${bound ? `reviewed completed bar ${time(analyst.completedAt)}` : "reviewed completed bar: not bound to this recorded decision"}.${note ? ` Validated saved analyst note: ${note}` : " Validated saved analyst note: not recorded for this completed bar."} A recorded model proposal is not an action.`
    : " Recorded model receipt: absent; no model result is inferred.";
  return result(
    `${heading} ${scope}. ${details} ${qualification} Evidence clocks for ${row.symbol}: trade ${time(row.quoteAt)}; provider ${time(row.providerAt)}; application receipt ${time(row.quoteReceivedAt)}; bar close ${time(row.barAt)}; confirmation ${time(row.barConfirmedAt)}.${model} ${disclaimer}`,
    row.symbol,
    {
      source: "saved-paper-tape",
      state,
      exchangeAt: row.quoteAt ?? null,
      providerAt: row.providerAt ?? null,
      receivedAt: row.quoteReceivedAt ?? null,
      barCloseAt: row.barAt ?? null,
      barConfirmedAt: row.barConfirmedAt ?? null,
    }
  );
}
