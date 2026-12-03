import {
  Activity,
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronDown,
  Database,
  Layers3,
  Radio,
  ScanLine,
  WifiOff,
} from "lucide-react";
import React, { useMemo, useState } from "react";
import {
  aggregateClosedCandles,
  type CandleIntervalMinutes,
} from "@shared/lensCandles";
import {
  INSTRUMENTS,
  type BrokerCandle,
  type Instrument,
  type MarketState,
  type Quote,
} from "@shared/lensMarket";
import {
  changeFor,
  dayTime,
  decimal,
  money,
  percent,
  price,
  shares,
  shortTime,
  stateName,
} from "./format";
import { FeedBadge } from "./Shell";

const benchmarks = ["NIFTY", "BANKNIFTY", "INDIA VIX"];
const benchmarkTicks = ["NIFTY 50", "BANK NIFTY", "INDIA VIX"];
export function Benchmarks({
  quotes,
  symbol,
  select,
}: {
  quotes: Quote[];
  symbol: string;
  select: (s: string) => void;
}) {
  return (
    <section className="benchmarks" aria-label="NSE market benchmarks">
      {benchmarks.map((key, i) => {
        const quote = quotes.find(q => q.symbol === key);
        const change = changeFor(quote);
        return (
          <button
            key={key}
            onClick={() => select(key)}
            className={`lens-card benchmark ${symbol === key ? "benchmark-on" : ""}`}
            type="button"
            aria-pressed={symbol === key}
          >
            <span className="benchmark-top">
              <span className="benchmark-label">
                <span className="metric-icon">
                  {i === 2 ? (
                    <Activity size={16} />
                  ) : (
                    <ChartNoAxesCombined size={16} />
                  )}
                </span>
                {benchmarkTicks[i]}
              </span>
              <ArrowUpRight size={15} className="benchmark-arrow" />
            </span>
            <span className="benchmark-reading">
              <strong>
                {price(quote?.state === "live" ? quote.price : null)}
              </strong>
              <span
                className={
                  change !== null
                    ? change >= 0
                      ? "delta positive"
                      : "delta negative"
                    : "delta"
                }
              >
                {change === null ? "NO LIVE QUOTE" : percent(change)}
              </span>
            </span>
          </button>
        );
      })}
    </section>
  );
}

export type PlotOverlayPoint = {
  ts: number;
  sourceTs: number;
  ema9: number | null;
  ema21: number | null;
  priorHigh20: number | null;
  priorLow10: number | null;
};
export type PlotFillMarker = {
  ts: number;
  at: number;
  action: "buy" | "sell";
  price: number;
  quantity: number;
};
const overlayLines = [
  { key: "ema9", label: "EMA 9", color: "#73dfc0" },
  { key: "ema21", label: "EMA 21", color: "#b8a4ff" },
  { key: "priorHigh20", label: "Prior-20 high", color: "#d9ba79" },
  { key: "priorLow10", label: "Prior-10 low", color: "#d9958d" },
] as const;

export function IntradayPlot({
  bars,
  equity,
  intervalMinutes,
  overlays = [],
  markers = [],
  renderCaption,
}: {
  bars: BrokerCandle[];
  equity: boolean;
  intervalMinutes: CandleIntervalMinutes;
  overlays?: readonly PlotOverlayPoint[];
  markers?: readonly PlotFillMarker[];
  renderCaption?: (focusedAt: number | null) => React.ReactNode;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const layout = useMemo(() => {
    const width = 690,
      height = 266,
      left = 8,
      right = 74,
      top = 20,
      priceBottom = 172,
      volumeBottom = 232;
    const first = bars[0].ts,
      last = bars[bars.length - 1].ts;
    const slot = intervalMinutes * 60_000;
    const xs = (t: number) =>
      left +
      ((t - first + slot / 2) / (last - first + slot)) * (width - left - right);
    const overlayPrices = overlays.flatMap(point =>
      overlayLines.flatMap(({ key }) => {
        const value = point[key];
        return value !== null && Number.isFinite(value) && value > 0
          ? [value]
          : [];
      })
    );
    const extraPrices = [
      ...overlayPrices,
      ...markers.map(marker => marker.price),
    ];
    const max = Math.max(...bars.map(b => b.high), ...extraPrices),
      min = Math.min(...bars.map(b => b.low), ...extraPrices);
    const padding = Math.max((max - min) * 0.13, min * 0.0004, 0.02);
    const hi = max + padding,
      lo = min - padding;
    const ys = (p: number) =>
      top + ((hi - p) / (hi - lo)) * (priceBottom - top);
    const volume = Math.max(1, ...bars.map(b => b.volume ?? 0));
    const lane = volumeBottom - priceBottom - 18;
    return {
      width,
      height,
      left,
      right,
      top,
      priceBottom,
      volumeBottom,
      first,
      last,
      xs,
      ys,
      hi,
      lo,
      volume,
      lane,
      slot,
    };
  }, [bars, intervalMinutes, overlays, markers]);
  const {
    width,
    height,
    left,
    right,
    top,
    priceBottom,
    volumeBottom,
    first,
    last,
    xs,
    ys,
    hi,
    lo,
    volume,
    lane,
    slot,
  } = layout;
  const xTicks = [
    ...new Set(
      [0, 0.25, 0.5, 0.75, 1].map(
        f => bars[Math.round((bars.length - 1) * f)].ts
      )
    ),
  ];
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(f => lo + (hi - lo) * f);
  const barWidth = Math.min(
    12,
    Math.max(1, ((width - right - left) * slot * 0.7) / (last - first + slot))
  );
  const focused =
    hover === null ? undefined : bars.find(bar => bar.ts === hover);
  const selectNearest = (event: React.MouseEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width === 0) return;
    const point = ((event.clientX - bounds.left) * width) / bounds.width;
    let nearest = 0;
    for (let i = 1; i < bars.length; i++)
      if (
        Math.abs(xs(bars[i].ts) - point) <
        Math.abs(xs(bars[nearest].ts) - point)
      )
        nearest = i;
    setHover(bars[nearest].ts);
  };
  return (
    <figure className="intraday-plot" onMouseLeave={() => setHover(null)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${bars.length} closed ${intervalMinutes}-minute OHLC candles; time in IST, gaps preserved; ${equity ? "reported volume where available" : "no index share volume"}${renderCaption ? "; use arrow keys to inspect a candle" : ""}`}
        onMouseMove={selectNearest}
        onClick={renderCaption ? selectNearest : undefined}
        tabIndex={renderCaption ? 0 : undefined}
        onBlur={renderCaption ? () => setHover(null) : undefined}
        onKeyDown={
          renderCaption
            ? event => {
                const current = Math.max(
                  0,
                  bars.findIndex(bar => bar.ts === (focused?.ts ?? last))
                );
                const next =
                  event.key === "ArrowLeft"
                    ? Math.max(0, current - 1)
                    : event.key === "ArrowRight"
                      ? Math.min(bars.length - 1, current + 1)
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? bars.length - 1
                          : null;
                if (next !== null) {
                  event.preventDefault();
                  setHover(bars[next].ts);
                }
              }
            : undefined
        }
      >
        {yTicks.map(t => (
          <g key={t}>
            <line
              x1={left}
              x2={width - right}
              y1={ys(t)}
              y2={ys(t)}
              className="chart-grid-line"
            />
            <text
              className="chart-axis"
              x={width - 4}
              y={ys(t) + 4}
              textAnchor="end"
            >
              {price(t)}
            </text>
          </g>
        ))}
        {xTicks.map((t, i) => (
          <g key={t}>
            <line
              x1={xs(t)}
              x2={xs(t)}
              y1={top}
              y2={volumeBottom}
              className="chart-grid-line"
            />
            <text
              className="chart-axis"
              x={xs(t)}
              y={height - 9}
              textAnchor={
                i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"
              }
            >
              {shortTime.format(t)}
            </text>
          </g>
        ))}
        <line
          x1={left}
          x2={width - right}
          y1={volumeBottom}
          y2={volumeBottom}
          className="chart-grid-line"
        />
        {equity &&
          bars.map(
            bar =>
              bar.volume !== null && (
                <rect
                  key={bar.ts}
                  x={xs(bar.ts) - barWidth / 2}
                  y={volumeBottom - (bar.volume / volume) * lane}
                  width={barWidth}
                  height={(bar.volume / volume) * lane}
                  fill={bar.close >= bar.open ? "#49bfa4" : "#cb829b"}
                  opacity=".55"
                />
              )
          )}
        {bars.map(bar => {
          const color = bar.close >= bar.open ? "#49bfa4" : "#cb829b";
          return (
            <g key={bar.ts} data-candle-ts={bar.ts}>
              <title>{`${shortTime.format(bar.ts)} IST · O ${price(bar.open)} · H ${price(bar.high)} · L ${price(bar.low)} · C ${price(bar.close)}${bar.volume !== null ? ` · Vol ${shares(bar.volume)}` : " · Volume unavailable"}`}</title>
              <line
                x1={xs(bar.ts)}
                x2={xs(bar.ts)}
                y1={ys(bar.high)}
                y2={ys(bar.low)}
                stroke={color}
                vectorEffect="non-scaling-stroke"
              />
              <rect
                x={xs(bar.ts) - barWidth / 2}
                y={Math.min(ys(bar.open), ys(bar.close))}
                width={barWidth}
                height={Math.max(1, Math.abs(ys(bar.open) - ys(bar.close)))}
                fill={color}
              />
            </g>
          );
        })}
        {overlayLines.map(({ key, label, color }) => (
          <g key={key} data-overlay={key}>
            {overlays.map((point, index) => {
              const value = point[key];
              if (value === null || !Number.isFinite(value) || value <= 0)
                return null;
              const previous = overlays[index - 1];
              const prior = previous?.[key];
              const connected =
                previous &&
                point.ts - previous.ts === slot &&
                prior !== null &&
                prior !== undefined &&
                Number.isFinite(prior) &&
                prior > 0;
              return (
                <g
                  key={point.ts}
                  data-overlay-ts={point.ts}
                  data-overlay-source-ts={point.sourceTs}
                >
                  <title>{`${label} ${price(value)} · server 1m value at ${shortTime.format(point.sourceTs)} IST`}</title>
                  {connected && (
                    <line
                      x1={xs(previous.ts)}
                      y1={ys(prior)}
                      x2={xs(point.ts)}
                      y2={ys(value)}
                      stroke={color}
                      strokeWidth="1.5"
                      strokeDasharray={
                        key.startsWith("prior") ? "4 3" : undefined
                      }
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                  <circle
                    cx={xs(point.ts)}
                    cy={ys(value)}
                    r="1.8"
                    fill={color}
                  />
                </g>
              );
            })}
          </g>
        ))}
        {markers.map((marker, index) => (
          <g
            key={`${marker.at}-${marker.action}-${index}`}
            data-fill-action={marker.action}
            data-fill-at={marker.at}
            data-fill-bucket-ts={marker.ts}
            className={`paper-chart-fill paper-chart-fill-${marker.action}`}
          >
            <title>{`Saved hypothetical ${marker.action} · ${shares(marker.quantity)} shares at ${price(marker.price)} · journal ${dayTime.format(marker.at)} IST · displayed bucket ${shortTime.format(marker.ts)} IST, completed at display`}</title>
            <circle
              cx={xs(marker.ts)}
              cy={ys(marker.price)}
              r="5"
              fill={marker.action === "buy" ? "#73dfc0" : "#e5a29a"}
              stroke="#151c25"
              strokeWidth="1.5"
            />
            <text
              x={xs(marker.ts)}
              y={ys(marker.price) + (marker.action === "buy" ? 18 : -10)}
              textAnchor="middle"
              fill={marker.action === "buy" ? "#73dfc0" : "#e5a29a"}
              className="paper-chart-fill-label"
            >
              {marker.action === "buy" ? "B" : "S"}
            </text>
          </g>
        ))}
        {focused && (
          <g>
            <line
              x1={xs(focused.ts)}
              x2={xs(focused.ts)}
              y1={top}
              y2={volumeBottom}
              stroke="#cdc2ff"
              strokeDasharray="4 5"
              opacity=".5"
            />
            <circle
              cx={xs(focused.ts)}
              cy={ys(focused.close)}
              r="4"
              fill="#e3d6ff"
            />
          </g>
        )}
      </svg>
      <figcaption>
        {focused ? (
          `${shortTime.format(focused.ts)} IST · O ${price(focused.open)} · H ${price(focused.high)} · L ${price(focused.low)} · C ${price(focused.close)}${focused.volume !== null ? ` · Vol ${shares(focused.volume)}` : " · Volume unavailable"}`
        ) : (
          <>
            Closed {intervalMinutes}m OHLC <span className="plot-tag" />{" "}
            {equity
              ? "· Reported volume where available"
              : "· Index share volume not published"}{" "}
            <span className="plot-tag" /> IST · Gaps are not filled
          </>
        )}
        {renderCaption?.(focused?.ts ?? null)}
      </figcaption>
    </figure>
  );
}

const ranges = [
  { label: "1m", minutes: 1 },
  { label: "5m", minutes: 5 },
  { label: "15m", minutes: 15 },
  { label: "Session", minutes: "session" },
] as const;
export type ChartRange = CandleIntervalMinutes | "session";

/** Display-only: the owner mask is applied by Home before bars reach this panel. */
export function chartCandles(
  bars: readonly BrokerCandle[],
  range: ChartRange,
  now: number
): BrokerCandle[] {
  const closed = aggregateClosedCandles(
    bars,
    range === "session" ? 1 : range,
    now
  );
  return range === 1 ? closed.slice(-60) : closed;
}

export function PricePanel({
  instrument,
  select,
  quote,
  bars,
  state,
  source,
  detail,
  setup,
}: {
  instrument: Instrument;
  select: (s: string) => void;
  quote: Quote | undefined;
  bars: BrokerCandle[];
  state: MarketState;
  source: string;
  detail: string;
  setup: () => void;
}) {
  const [range, setRange] = useState<ChartRange>("session");
  // Retained observations are for charts only, never input to a trading decision.
  // Restricted/unconfigured panels additionally fail closed even with stale props.
  const masked = state === "restricted" || state === "unconfigured";
  const visible = masked ? [] : chartCandles(bars, range, Date.now());
  const intervalMinutes = range === "session" ? 1 : range;
  // Only the streamed chart history may be retained; never show stale values as a current quote.
  const live = state === "live" && quote?.state === "live";
  const change = changeFor(live ? quote : undefined);
  const missing = state === "unconfigured" || state === "restricted";
  return (
    <section className="lens-card price-panel" aria-labelledby="price-heading">
      <div className="panel-title price-title">
        <div className="asset-token" aria-hidden="true">
          {instrument.kind === "index" ? (
            <Activity size={20} />
          ) : (
            instrument.symbol.slice(0, 1)
          )}
        </div>
        <div className="asset-detail">
          <div className="asset-symbol">
            <h2 id="price-heading">{instrument.symbol}</h2>
            <span className="lens-chip venue-chip">NSE</span>
          </div>
          <span>{instrument.name}</span>
        </div>
        <label className="instrument-picker" title="Choose an instrument">
          <ScanLine size={14} />
          <span>Symbol</span>
          <ChevronDown size={13} />
          <select
            aria-label="Select NSE symbol"
            value={instrument.symbol}
            onChange={e => select(e.target.value)}
          >
            {INSTRUMENTS.map(i => (
              <option key={i.symbol} value={i.symbol}>
                {i.symbol}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="price-toolbar">
        <div className="primary-quote">
          <strong>
            {live
              ? instrument.kind === "equity"
                ? money(quote.price)
                : price(quote.price)
              : "—"}
          </strong>
          <span
            className={
              change === null
                ? "delta"
                : change >= 0
                  ? "delta positive"
                  : "delta negative"
            }
          >
            {change === null
              ? instrument.kind === "equity"
                ? "INR"
                : "INDEX"
              : percent(change)}
          </span>
        </div>
        <div
          className="chart-tabs"
          role="group"
          aria-label="Chart candle timeframe"
          title="Display only; changing the chart does not change any decision timeframe"
        >
          {ranges.map(item => (
            <button
              className={range === item.minutes ? "chart-tab on" : "chart-tab"}
              type="button"
              key={item.label}
              onClick={() => setRange(item.minutes)}
              aria-pressed={range === item.minutes}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <p className="chart-retained">
        Paper nse-rules/2: 1m with closed 5m context
      </p>
      <p className="chart-retained">
        Chart only ·{" "}
        {range === "session"
          ? "Session: all retained closed 1m observations"
          : range === 1
            ? "1m: last 60 available closed observations"
            : `${range}m: retained full closed buckets`}
        . Coverage may have gaps. Chart selection does not alter decisions;
        Signal Lab and live execution remain on nse-rules/1.
      </p>
      {visible.length > 0 && !live && (
        <div className="chart-retained">
          <i /> Retained session observations · not a live quote
        </div>
      )}
      {visible.length ? (
        <IntradayPlot
          key={`${instrument.symbol}-${range}`}
          bars={visible}
          equity={instrument.kind === "equity"}
          intervalMinutes={intervalMinutes}
        />
      ) : (
        <div className="chart-empty">
          <div className="empty-grid" aria-hidden="true" />
          <div className="chart-empty-inner">
            <span className="chart-empty-icon">
              {missing ? <Radio size={23} /> : <WifiOff size={22} />}
            </span>
            <h3>
              {missing
                ? "Waiting for live market data"
                : state === "closed"
                  ? "Continuous session is closed"
                  : "No validated candle data yet"}
            </h3>
            <p>
              {missing
                ? "Connect your read-only Upstox feed to start streaming NSE prices and volume."
                : detail}
            </p>
            {missing && (
              <button
                className="lens-btn chart-connect"
                type="button"
                onClick={setup}
              >
                Set up live feed <ArrowUpRight size={14} />
              </button>
            )}
          </div>
        </div>
      )}
      <div className="price-source">
        <span>
          <Database size={13} /> {source} <i /> Closed {intervalMinutes}m OHLC ·
          chart only
        </span>
        <span title="IST. Trade is Upstox’s reported last trade or index update; packet is the broker’s envelope time.">
          {!masked && quote?.exchangeAt && quote.providerAt
            ? `${live ? "" : "Last seen · "}Trade / index ${dayTime.format(quote.exchangeAt)} · Packet ${dayTime.format(quote.providerAt)} IST`
            : "Trade / packet time · —"}
        </span>
      </div>
    </section>
  );
}

export function Watchlist({
  quotes,
  symbol,
  select,
}: {
  quotes: Quote[];
  symbol: string;
  select: (s: string) => void;
}) {
  const items = INSTRUMENTS.filter(instrument => instrument.kind === "equity");
  return (
    <section className="lens-card watchlist" aria-labelledby="watch-title">
      <div className="panel-title secondary-title">
        <span className="section-icon">
          <Activity size={16} />
        </span>
        <div>
          <h2 id="watch-title">NSE Watchlist</h2>
          <p>Cash equities · select a row to inspect</p>
        </div>
        <span className="lens-chip plain-chip">{items.length} SYMBOLS</span>
      </div>
      <div className="table-scroll">
        <table className="lens-table">
          <thead>
            <tr>
              <th>Instrument</th>
              <th className="num">Live price</th>
              <th className="num">Change</th>
              <th className="num">State</th>
            </tr>
          </thead>
          <tbody>
            {items.map(i => {
              const q = quotes.find(x => x.symbol === i.symbol);
              const live = q?.state === "live";
              const p = changeFor(q);
              return (
                <tr
                  key={i.symbol}
                  className={symbol === i.symbol ? "selected-row" : ""}
                  onClick={() => select(i.symbol)}
                >
                  <td>
                    <button
                      type="button"
                      className="table-symbol"
                      onClick={event => {
                        event.stopPropagation();
                        select(i.symbol);
                      }}
                      aria-pressed={i.symbol === symbol}
                    >
                      {i.symbol}
                    </button>
                    <small>{i.name}</small>
                  </td>
                  <td className="num">{money(live ? q.price : null)}</td>
                  <td
                    className={`num ${p === null ? "" : p >= 0 ? "positive" : "negative"}`}
                  >
                    {percent(p)}
                  </td>
                  <td className="num">
                    <span
                      className={live ? "table-state online" : "table-state"}
                    >
                      <i />
                      {q ? stateName[q.state] : "Unavailable"}
                    </span>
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

export function DepthPanel({
  instrument,
  quote,
}: {
  instrument: Instrument;
  quote: Quote | undefined;
}) {
  const hasDepth =
    instrument.kind === "equity" &&
    quote?.state === "live" &&
    quote.depth.length > 0;
  return (
    <section className="lens-card depth-panel" aria-labelledby="depth-heading">
      <div className="panel-title secondary-title">
        <span className="section-icon">
          <Layers3 size={16} />
        </span>
        <div>
          <h2 id="depth-heading">Displayed Liquidity</h2>
          <p>{instrument.symbol} · up to five levels</p>
        </div>
        {quote &&
          (quote.state !== "live" || hasDepth ? (
            <FeedBadge state={quote.state} />
          ) : (
            <span className="lens-chip plain-chip">
              {instrument.kind === "index" ? "Index only" : "Book unavailable"}
            </span>
          ))}
      </div>
      <div className="depth-metrics">
        <div>
          <small>BEST BID</small>
          <strong>{price(hasDepth ? quote.depth[0].bid : null)}</strong>
        </div>
        <div>
          <small>BEST ASK</small>
          <strong>{price(hasDepth ? quote.depth[0].ask : null)}</strong>
        </div>
        <div>
          <small>SPREAD</small>
          <strong>
            {hasDepth && quote.spreadBps !== null
              ? `${decimal.format(quote.spreadBps)} bps`
              : "—"}
          </strong>
        </div>
      </div>
      {hasDepth ? (
        <div className="table-scroll depth-table">
          <table className="lens-table">
            <thead>
              <tr>
                <th>Bid qty</th>
                <th className="num">Bid</th>
                <th className="num">Ask</th>
                <th className="num">Ask qty</th>
              </tr>
            </thead>
            <tbody>
              {quote.depth.slice(0, 5).map((level, i) => (
                <tr key={i}>
                  <td className="mono">{shares(level.bidQty)}</td>
                  <td className="num positive">{price(level.bid)}</td>
                  <td className="num negative">{price(level.ask)}</td>
                  <td className="num">{shares(level.askQty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="depth-empty">
          {instrument.kind === "index"
            ? "Indices are context only; they do not have a cash-equity order book."
            : "Bid and ask sizes appear only on a fresh equity tick with book data."}
        </div>
      )}
      <div className="depth-note">
        {hasDepth && quote.providerAt
          ? `Packet · ${dayTime.format(quote.providerAt)} IST. `
          : ""}
        Displayed size can change or disappear. Hidden liquidity is not
        inferred.
      </div>
    </section>
  );
}
