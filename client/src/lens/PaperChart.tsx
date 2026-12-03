import React, { useId, useState } from "react";
import { AGENT_UNIVERSE, type AgentDecision } from "@shared/lensAgent";
import { paperAnalystNote } from "@shared/lensAnalyst";
import { isRegularMarketWindow, istDate } from "@shared/lensMarket";
import type { PaperChartEvidence } from "@shared/lensPaperCockpit";
import { dayTime } from "./format";
import {
  chartCandles,
  IntradayPlot,
  type ChartRange,
  type PlotFillMarker,
  type PlotOverlayPoint,
} from "./MarketPanels";

const MINUTE = 60_000;
const ranges = [
  { label: "1m", value: 1 },
  { label: "5m", value: 5 },
  { label: "15m", value: 15 },
  { label: "Session", value: "session" },
] as const;

export type PaperChartProps = {
  symbol: string;
  /** Pass only from an accepted owner-matched receipt; absent receipt stays blank. */
  chart?: PaperChartEvidence | null;
  journal: readonly AgentDecision[];
  now: number;
  select: (symbol: string) => void;
};

type CandleNote = { completedAt: number; recordedAt: number; text: string };

/** Display projection only. Never calculate EMA or channel values in the client. */
export function paperChartProjection(
  symbol: string,
  chart: PaperChartEvidence | null | undefined,
  journal: readonly AgentDecision[],
  range: ChartRange,
  now: number
) {
  const instrument = AGENT_UNIVERSE.find(item => item.symbol === symbol);
  const empty = (message: string) => ({
    bars: [],
    overlays: [],
    markers: [],
    notes: new Map<number, CandleNote>(),
    message,
  });
  if (!instrument) return empty("Select an allowed NSE cash equity.");
  if (!Number.isSafeInteger(now) || !isRegularMarketWindow(instrument, now))
    return empty(
      "Continuous cash session is closed. Chart evidence is hidden."
    );
  if (!chart) return empty("Waiting for owner-approved chart evidence.");
  if (chart.symbol !== symbol)
    return empty(
      "Waiting for matching symbol evidence. Previous selection is hidden."
    );
  if (chart.state !== "live") {
    const messages = {
      unconfigured:
        "Read-only feed is unconfigured. No chart evidence is shown.",
      connecting: "Feed is connecting. Waiting for qualified chart evidence.",
      stale: "Chart evidence is stale. Prices and saved-fill marks are hidden.",
      closed: "Continuous cash session is closed. Chart evidence is hidden.",
      disconnected: "Feed is disconnected. No chart evidence is shown.",
      restricted: "Chart access is restricted. No chart evidence is shown.",
    };
    return empty(messages[chart.state] ?? "Chart evidence is unavailable.");
  }
  if (
    chart.evidenceAt === null ||
    chart.validUntil === null ||
    !Number.isSafeInteger(chart.evidenceAt) ||
    !Number.isSafeInteger(chart.validUntil) ||
    chart.evidenceAt <= 0 ||
    chart.evidenceAt > now ||
    chart.validUntil <= now ||
    chart.validUntil <= chart.evidenceAt ||
    istDate(chart.evidenceAt) !== istDate(now)
  )
    return empty(
      "Chart evidence has expired or has invalid clocks. Prices and marks are hidden."
    );

  const sessionDate = istDate(now);
  const bars = chartCandles(chart.bars, range, now).filter(
    bar =>
      istDate(bar.ts) === sessionDate &&
      isRegularMarketWindow(instrument, bar.ts)
  );
  if (!bars.length)
    return empty(
      "No qualified closed candles for this timeframe yet. Incomplete buckets stay blank."
    );
  const interval = range === "session" ? 1 : range;
  const slot = interval * MINUTE;
  // Duplicate server points are ambiguous, not permission to select one or forward fill.
  const counts = new Map<number, number>();
  for (const point of chart.overlays)
    counts.set(point.ts, (counts.get(point.ts) ?? 0) + 1);
  const byTimestamp = new Map(chart.overlays.map(point => [point.ts, point]));
  const overlays: PlotOverlayPoint[] = bars.map(bar => {
    const sourceTs = bar.ts + (interval - 1) * MINUTE;
    const point =
      counts.get(sourceTs) === 1 ? byTimestamp.get(sourceTs) : undefined;
    const verified = (value: number | null | undefined) =>
      value !== null &&
      value !== undefined &&
      Number.isFinite(value) &&
      value > 0
        ? value
        : null;
    return {
      ts: bar.ts,
      sourceTs,
      ema9: verified(point?.ema9),
      ema21: verified(point?.ema21),
      priorHigh20: verified(point?.priorHigh20),
      priorLow10: verified(point?.priorLow10),
    };
  });
  const firstTs = bars[0].ts;
  const visibleBuckets = new Set(bars.map(bar => bar.ts));
  const bucketAt = (ts: number) =>
    firstTs + Math.floor((ts - firstTs) / slot) * slot;
  const notes = new Map<number, CandleNote>();
  const markers: PlotFillMarker[] = [];
  for (const decision of journal) {
    if (
      decision.symbol !== symbol ||
      !Number.isSafeInteger(decision.at) ||
      decision.at > now
    )
      continue;

    const completedAt = decision.barAt;
    const text = paperAnalystNote(decision.analyst, completedAt);
    if (text && completedAt !== null && completedAt <= decision.at) {
      // A minute close belongs to the bucket containing its minute START;
      // a close exactly at a 5m/15m boundary belongs to the preceding bucket.
      const ts = bucketAt(completedAt - MINUTE);
      if (visibleBuckets.has(ts)) {
        const prior = notes.get(ts);
        if (
          !prior ||
          completedAt > prior.completedAt ||
          (completedAt === prior.completedAt && decision.at > prior.recordedAt)
        )
          notes.set(ts, { completedAt, recordedAt: decision.at, text });
      }
    }

    if (
      (decision.action !== "buy" && decision.action !== "sell") ||
      decision.fillPrice === null ||
      !Number.isFinite(decision.fillPrice) ||
      decision.fillPrice <= 0 ||
      decision.quantity === null ||
      !Number.isSafeInteger(decision.quantity) ||
      decision.quantity <= 0
    )
      continue;
    // Actual saved journal time, not signal/proposal time. The matching display bucket must
    // already be complete. A fill in an open/missing bucket remains on the tape, not the plot.
    const ts = bucketAt(decision.at);
    if (!visibleBuckets.has(ts)) continue;
    markers.push({
      ts,
      at: decision.at,
      action: decision.action,
      price: decision.fillPrice,
      quantity: decision.quantity,
    });
  }
  return { bars, overlays, markers, notes, message: null };
}

/** Parent owns identity/receipt authorization; this leaf rechecks state, symbol and expiry. */
export function PaperChart({
  symbol,
  chart,
  journal,
  now,
  select,
}: PaperChartProps) {
  const [range, setRange] = useState<ChartRange>("session");
  const id = useId();
  const projection = paperChartProjection(symbol, chart, journal, range, now);
  const intervalMinutes = range === "session" ? 1 : range;
  const latestReviewed = projection.bars.findLast(bar =>
    projection.notes.has(bar.ts)
  );
  function renderNote(focusedAt: number | null) {
    const ts = focusedAt ?? latestReviewed?.ts;
    if (ts === undefined) return null;
    const note = projection.notes.get(ts);
    if (!note) return null;
    return (
      <span
        className="paper-chart-note"
        data-reviewed-candle={ts}
        data-reviewed-close={note.completedAt}
      >
        <strong>
          Saved analyst note · reviewed 1m close{" "}
          {dayTime.format(note.completedAt)} IST
        </strong>
        {intervalMinutes > 1 && (
          <small>Displayed bucket starts {dayTime.format(ts)} IST</small>
        )}
        <span>{note.text}</span>
      </span>
    );
  }
  return (
    <section
      className="lens-card price-panel paper-chart"
      aria-labelledby={`${id}-heading`}
    >
      <div className="panel-title paper-chart-heading">
        <div>
          <span className="paper-chart-eyebrow">
            QUALIFIED EVIDENCE · HYPOTHETICAL JOURNAL
          </span>
          <h2 id={`${id}-heading`}>
            {AGENT_UNIVERSE.some(item => item.symbol === symbol)
              ? symbol
              : "Paper chart"}
          </h2>
        </div>
        <label className="paper-chart-picker">
          <span>Chart symbol</span>
          <select
            aria-label="Select paper chart symbol"
            value={
              AGENT_UNIVERSE.some(item => item.symbol === symbol) ? symbol : ""
            }
            onChange={event => {
              if (
                AGENT_UNIVERSE.some(item => item.symbol === event.target.value)
              )
                select(event.target.value);
            }}
          >
            {!AGENT_UNIVERSE.some(item => item.symbol === symbol) && (
              <option value="" disabled>
                Select equity
              </option>
            )}
            {AGENT_UNIVERSE.map(item => (
              <option key={item.symbol} value={item.symbol}>
                {item.symbol}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div
        className="chart-tabs paper-chart-tabs"
        role="tablist"
        aria-label="Paper chart timeframe"
      >
        {ranges.map((item, index) => (
          <button
            key={item.label}
            type="button"
            role="tab"
            id={`${id}-tab-${item.label}`}
            aria-controls={`${id}-plot`}
            aria-selected={range === item.value}
            className={`chart-tab${range === item.value ? " on" : ""}`}
            onClick={() => setRange(item.value)}
            onKeyDown={event => {
              const next =
                event.key === "ArrowRight"
                  ? (index + 1) % ranges.length
                  : event.key === "ArrowLeft"
                    ? (index + ranges.length - 1) % ranges.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? ranges.length - 1
                        : null;
              if (next === null) return;
              event.preventDefault();
              setRange(ranges[next].value);
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>("button")
                [next]?.focus();
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      <p className="chart-retained paper-chart-rule-interval">
        decisions use completed 1m plus closed 5m context; changing chart does
        not change rule interval
      </p>
      <div
        id={`${id}-plot`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${ranges.find(item => item.value === range)!.label}`}
        tabIndex={0}
      >
        {projection.bars.length ? (
          <>
            <ul
              className="paper-chart-legend"
              aria-label="Server-computed chart overlays"
            >
              <li className="paper-chart-ema9">EMA 9</li>
              <li className="paper-chart-ema21">EMA 21</li>
              <li className="paper-chart-prior-high">Prior-20 high</li>
              <li className="paper-chart-prior-low">Prior-10 low</li>
            </ul>
            <IntradayPlot
              key={`${symbol}-${range}`}
              bars={projection.bars}
              equity
              intervalMinutes={intervalMinutes}
              overlays={projection.overlays}
              markers={projection.markers}
              renderCaption={renderNote}
            />
            <p className="chart-retained paper-chart-context">
              Server 1m overlays at each bucket’s final closed minute; missing
              values and gaps are not filled. B / S mark saved hypothetical
              fills at actual journal time, in buckets completed at display; not
              signals or proposals.
            </p>
            {!projection.markers.length && (
              <p className="paper-chart-no-fills">
                No saved hypothetical fills in visible closed buckets.
              </p>
            )}
          </>
        ) : (
          <div className="chart-empty paper-chart-empty" role="status">
            <div className="chart-empty-inner">
              <h3>Chart safely blank</h3>
              <p>{projection.message}</p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
