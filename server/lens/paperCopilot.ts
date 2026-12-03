import type { AgentDecision } from "@shared/lensAgent";
import { paperAnalystLabel, paperAnalystNote } from "@shared/lensAnalyst";
import { INSTRUMENTS } from "@shared/lensMarket";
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
