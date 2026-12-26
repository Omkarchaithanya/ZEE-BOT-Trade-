import {
  Activity,
  ArrowUpRight,
  GitCompareArrows,
  Layers,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import type { ChartInterval, ChartRange } from "@shared/financialResearch";
import { LiveCopilotPanel } from "./LiveCopilotPanel";

const RANGES: Array<{ value: ChartRange; label: string; defaultInterval: ChartInterval }> = [
  { value: "1d", label: "1D", defaultInterval: "5m" },
  { value: "5d", label: "5D", defaultInterval: "15m" },
  { value: "1mo", label: "1M", defaultInterval: "1d" },
  { value: "3mo", label: "3M", defaultInterval: "1d" },
  { value: "6mo", label: "6M", defaultInterval: "1d" },
  { value: "1y", label: "1Y", defaultInterval: "1d" },
  { value: "2y", label: "2Y", defaultInterval: "1wk" },
  { value: "5y", label: "5Y", defaultInterval: "1wk" },
];

const QUICK_TICKERS = [
  { symbol: "RELIANCE.NS", label: "RELIANCE" },
  { symbol: "TCS.NS", label: "TCS" },
  { symbol: "HDFCBANK.NS", label: "HDFCBANK" },
  { symbol: "ICICIBANK.NS", label: "ICICIBANK" },
  { symbol: "INFY.NS", label: "INFY" },
  { symbol: "^NSEI", label: "NIFTY 50" },
  { symbol: "AAPL", label: "AAPL" },
  { symbol: "NVDA", label: "NVDA" },
];

const COMPARE_COLORS = ["var(--accent)", "#10b981", "#f59e0b", "#f43f5e"];

function fmtPrice(price: number, currency: string): string {
  const prefix = currency === "INR" ? "₹" : currency === "USD" ? "$" : `${currency} `;
  return `${prefix}${price.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function LiveMarketDesk({
  initialSymbol = "RELIANCE.NS",
}: {
  initialSymbol?: string;
}) {
  const [, setLocation] = useLocation();
  const [activeSymbol, setActiveSymbol] = useState(initialSymbol);
  const [searchInput, setSearchInput] = useState("");
  const [range, setRange] = useState<ChartRange>("6mo");
  const [interval, setInterval] = useState<ChartInterval>("1d");
  const [mode, setMode] = useState<"chart" | "compare">("chart");
  const [compareInput, setCompareInput] = useState("RELIANCE.NS, TCS.NS, ^NSEI");
  const [overlays, setOverlays] = useState({
    ema9: false,
    ema21: true,
    ema50: true,
    ema200: false,
    bb: false,
    vwap: false,
  });

  const overview = trpc.research.overview.useQuery(undefined, {
    staleTime: 60_000,
    refetchInterval: 120_000,
  });

  const chartQuery = trpc.research.chart.useQuery(
    { symbol: activeSymbol, range, interval },
    { staleTime: 60_000 }
  );

  const compareSymbols = useMemo(
    () =>
      compareInput
        .split(",")
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 4),
    [compareInput]
  );

  const compareQuery = trpc.research.compare.useQuery(
    {
      symbols: compareSymbols.length > 0 ? compareSymbols : [activeSymbol, "^NSEI"],
      range: range === "1d" ? "1mo" : range,
      interval: ["1m", "5m", "15m", "1h"].includes(interval) ? "1d" : interval,
    },
    { enabled: mode === "compare", staleTime: 120_000 }
  );

  const mergedCompareRows = useMemo(() => {
    const series = compareQuery.data?.series ?? [];
    if (series.length === 0) return [];
    const byDate = new Map<string, Record<string, string | number>>();
    for (const s of series) {
      for (const pt of s.points) {
        let row = byDate.get(pt.date);
        if (!row) {
          row = { date: pt.date };
          byDate.set(pt.date, row);
        }
        row[s.symbol] = pt.indexedPct;
      }
    }
    return Array.from(byDate.values()).sort((a, b) =>
      String(a.date).localeCompare(String(b.date))
    );
  }, [compareQuery.data]);

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    const cleaned = searchInput.trim();
    if (!cleaned) return;
    setActiveSymbol(cleaned);
    setSearchInput("");
    setMode("chart");
  }

  function pickRange(r: ChartRange, defInt: ChartInterval) {
    setRange(r);
    setInterval(defInt);
  }

  const chart = chartQuery.data;
  const tech = chart?.technicals;
  const quote = chart?.quote;

  return (
    <div className="fin-stack">
      {/* Live Status Strip */}
      <div className="desk-notice notice-live">
        <span className="desk-notice-icon">
          <Activity size={17} />
        </span>
        <div>
          <strong>Live Indian NSE/BSE &amp; Global Intelligence Active</strong>
          <span>
            Yahoo Finance Live OHLCV + Deterministic Quant Engine · Automatic NSE ticker resolution (.NS) · No broker token required
          </span>
        </div>
        <button
          type="button"
          className="lens-btn fin-btn-sm"
          onClick={() => {
            void overview.refetch();
            void chartQuery.refetch();
          }}
        >
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {/* Live Benchmarks Ribbon */}
      <section className="fin-bench-grid" aria-label="Indian Market Benchmarks">
        {overview.isLoading && !overview.data
          ? Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="lens-card fin-bench-card fin-skeleton">
                <span>Loading index…</span>
              </div>
            ))
          : (overview.data?.benchmarks ?? []).map(b => {
              const up = b.change >= 0;
              return (
                <button
                  key={b.symbol}
                  type="button"
                  className={`lens-card fin-bench-card ${
                    activeSymbol.toUpperCase() === b.symbol.toUpperCase() ? "is-selected" : ""
                  }`}
                  onClick={() => {
                    setActiveSymbol(b.symbol);
                    setMode("chart");
                  }}
                >
                  <div className="fin-bench-top">
                    <span className="fin-bench-name">{b.displayName}</span>
                    <span className={`mono fin-pill ${up ? "is-up" : "is-down"}`}>
                      {up ? "+" : ""}
                      {b.changePct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="mono fin-bench-price">
                    {b.price.toLocaleString("en-IN", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                  <div className="fin-bench-sub mono">
                    <span className={up ? "positive" : "negative"}>
                      {up ? "+" : ""}
                      {b.change.toFixed(2)}
                    </span>
                    <span>{b.exchange} · LIVE</span>
                  </div>
                </button>
              );
            })}
      </section>

      {/* Search & Quick Chips Bar */}
      <div className="lens-card fin-toolbar">
        <form className="fin-search-form" onSubmit={handleSearch}>
          <Search size={15} />
          <input
            type="text"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            placeholder="Enter NSE/BSE or Global symbol (e.g. RELIANCE, TCS, INFY, AAPL, BTC-USD, USD/INR)…"
          />
          <button type="submit" className="lens-btn primary fin-btn-sm">
            Load
          </button>
        </form>
        <div className="fin-chip-row">
          {QUICK_TICKERS.map(q => (
            <button
              key={q.symbol}
              type="button"
              className={`fin-sym-chip ${
                quote?.symbol === q.symbol ? "is-active" : ""
              }`}
              onClick={() => {
                setActiveSymbol(q.symbol);
                setMode("chart");
              }}
            >
              {q.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split Columns */}
      <div className="terminal-columns">
        <div className="terminal-stack">
          {/* Interactive Chart / Compare Card */}
          <section className="lens-card fin-chart-card">
            <div className="fin-chart-head">
              <div>
                <div className="fin-symbol-line">
                  <h2>{quote?.displayName ?? activeSymbol}</h2>
                  <span className="mono fin-code-tag">
                    {quote?.symbol ?? activeSymbol}
                  </span>
                  {quote && (
                    <span className="fin-source-tag">
                      {quote.exchange} · {quote.source}
                    </span>
                  )}
                </div>
                {quote && (
                  <div className="fin-price-row mono">
                    <span className="fin-big-price">
                      {fmtPrice(quote.price, quote.currency)}
                    </span>
                    <span className={quote.change >= 0 ? "positive" : "negative"}>
                      {quote.change >= 0 ? "+" : ""}
                      {quote.change.toFixed(2)} ({quote.changePct >= 0 ? "+" : ""}
                      {quote.changePct.toFixed(2)}%)
                    </span>
                    {tech && (
                      <span className={`fin-bias-badge is-${tech.bias}`}>
                        {tech.bias === "bullish" ? (
                          <TrendingUp size={12} />
                        ) : tech.bias === "bearish" ? (
                          <TrendingDown size={12} />
                        ) : null}
                        {tech.bias.toUpperCase()} ({tech.biasScore > 0 ? "+" : ""}
                        {tech.biasScore})
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="fin-head-actions">
                <button
                  type="button"
                  className={`lens-btn fin-btn-sm ${mode === "chart" ? "primary" : ""}`}
                  onClick={() => setMode("chart")}
                >
                  <Layers size={13} /> OHLCV
                </button>
                <button
                  type="button"
                  className={`lens-btn fin-btn-sm ${mode === "compare" ? "primary" : ""}`}
                  onClick={() => setMode("compare")}
                >
                  <GitCompareArrows size={13} /> Compare
                </button>
                <button
                  type="button"
                  className="lens-btn fin-btn-sm"
                  onClick={() =>
                    setLocation(
                      `/analyze/${encodeURIComponent(quote?.symbol ?? activeSymbol)}`
                    )
                  }
                >
                  Deep-Dive <ArrowUpRight size={13} />
                </button>
              </div>
            </div>

            {/* Range + Overlays / Compare Controls */}
            <div className="fin-controls-strip">
              <div className="fin-range-group">
                {RANGES.map(r => (
                  <button
                    key={r.value}
                    type="button"
                    className={`fin-range-btn ${range === r.value ? "is-active" : ""}`}
                    onClick={() => pickRange(r.value, r.defaultInterval)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>

              {mode === "chart" ? (
                <div className="fin-overlay-toggles">
                  {(
                    [
                      ["ema9", "EMA9"],
                      ["ema21", "EMA21"],
                      ["ema50", "EMA50"],
                      ["ema200", "EMA200"],
                      ["bb", "BB(20)"],
                      ["vwap", "VWAP"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`fin-toggle-pill ${overlays[key] ? "is-on" : ""}`}
                      onClick={() =>
                        setOverlays(prev => ({ ...prev, [key]: !prev[key] }))
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="fin-compare-input">
                  <input
                    type="text"
                    value={compareInput}
                    onChange={e => setCompareInput(e.target.value)}
                    placeholder="Comma-separated symbols (up to 4)"
                  />
                </div>
              )}
            </div>

            {/* Chart Viewport */}
            <div className="fin-chart-box">
              {mode === "chart" ? (
                chartQuery.isLoading ? (
                  <div className="fin-empty-box">Loading live OHLCV telemetry…</div>
                ) : chartQuery.isError || !chart || chart.bars.length === 0 ? (
                  <div className="fin-empty-box">
                    Could not load chart for {activeSymbol}. Try RELIANCE.NS, TCS.NS, or AAPL.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={330}>
                    <ComposedChart
                      data={chart.bars}
                      margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="priceFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="var(--accent)" stopOpacity={0.26} />
                          <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="var(--desk-border)" strokeDasharray="3 3" />
                      <XAxis
                        dataKey="date"
                        stroke="var(--muted)"
                        fontSize={11}
                        minTickGap={28}
                      />
                      <YAxis
                        yAxisId="price"
                        domain={["auto", "auto"]}
                        stroke="var(--muted)"
                        fontSize={11}
                        width={62}
                      />
                      <YAxis
                        yAxisId="vol"
                        orientation="right"
                        hide
                        domain={[0, (max: number) => max * 4.5]}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "var(--desk-card)",
                          border: "1px solid var(--desk-border)",
                          color: "var(--desk-text)",
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      />
                      <Bar
                        yAxisId="vol"
                        dataKey="volume"
                        fill="var(--desk-border)"
                        opacity={0.7}
                        name="Volume"
                      />
                      <Area
                        yAxisId="price"
                        type="monotone"
                        dataKey="close"
                        stroke="var(--accent)"
                        strokeWidth={2}
                        fill="url(#priceFill)"
                        name="Close"
                        dot={false}
                      />
                      {overlays.ema9 && (
                        <Line yAxisId="price" type="monotone" dataKey="ema9" stroke="#6cd7bd" strokeWidth={1.3} dot={false} name="EMA 9" />
                      )}
                      {overlays.ema21 && (
                        <Line yAxisId="price" type="monotone" dataKey="ema21" stroke="#6cd7bd" strokeWidth={1.4} dot={false} name="EMA 21" />
                      )}
                      {overlays.ema50 && (
                        <Line yAxisId="price" type="monotone" dataKey="ema50" stroke="#ebbe86" strokeWidth={1.5} dot={false} name="EMA 50" />
                      )}
                      {overlays.ema200 && (
                        <Line yAxisId="price" type="monotone" dataKey="ema200" stroke="#f3a4b4" strokeWidth={1.6} dot={false} name="EMA 200" />
                      )}
                      {overlays.bb && (
                        <>
                          <Line yAxisId="price" type="monotone" dataKey="bbUpper" stroke="#7c879f" strokeDasharray="3 3" strokeWidth={1} dot={false} name="BB Upper" />
                          <Line yAxisId="price" type="monotone" dataKey="bbLower" stroke="#7c879f" strokeDasharray="3 3" strokeWidth={1} dot={false} name="BB Lower" />
                        </>
                      )}
                      {overlays.vwap && (
                        <Line yAxisId="price" type="monotone" dataKey="vwap" stroke="#90caf9" strokeDasharray="4 2" strokeWidth={1.3} dot={false} name="VWAP" />
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                )
              ) : compareQuery.isLoading ? (
                <div className="fin-empty-box">Loading multi-stock relative comparison…</div>
              ) : mergedCompareRows.length === 0 ? (
                <div className="fin-empty-box">Enter 2–4 valid symbols separated by commas.</div>
              ) : (
                <>
                  <div className="fin-compare-legend">
                    {(compareQuery.data?.series ?? []).map((s, idx) => (
                      <span key={s.symbol} className="mono fin-legend-item">
                        <i style={{ background: COMPARE_COLORS[idx % COMPARE_COLORS.length] }} />
                        {s.symbol}:{" "}
                        <strong className={s.totalReturnPct >= 0 ? "positive" : "negative"}>
                          {s.totalReturnPct >= 0 ? "+" : ""}
                          {s.totalReturnPct.toFixed(2)}%
                        </strong>
                      </span>
                    ))}
                  </div>
                  <ResponsiveContainer width="100%" height={300}>
                    <LineChart data={mergedCompareRows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke="#1e2537" strokeDasharray="3 3" />
                      <XAxis dataKey="date" stroke="#7c879f" fontSize={11} minTickGap={28} />
                      <YAxis
                        stroke="#7c879f"
                        fontSize={11}
                        width={54}
                        tickFormatter={v => `${v}%`}
                      />
                      <Tooltip
                        formatter={(v: unknown) => `${Number(v).toFixed(2)}%`}
                        contentStyle={{
                          background: "#0e1220",
                          border: "1px solid #2b344d",
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      />
                      {(compareQuery.data?.series ?? []).map((s, idx) => (
                        <Line
                          key={s.symbol}
                          type="monotone"
                          dataKey={s.symbol}
                          stroke={COMPARE_COLORS[idx % COMPARE_COLORS.length]}
                          strokeWidth={2}
                          dot={false}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </>
              )}
            </div>

            {/* Quant Telemetry Strip */}
            {tech && (
              <div className="fin-kpi-strip">
                <div className="fin-kpi-cell">
                  <span>RSI (14)</span>
                  <strong className="mono">
                    {tech.rsi14 ?? "—"} <small>{tech.rsiZone}</small>
                  </strong>
                </div>
                <div className="fin-kpi-cell">
                  <span>MACD (12/26/9)</span>
                  <strong className={`mono ${tech.macd.crossover === "bullish" ? "positive" : tech.macd.crossover === "bearish" ? "negative" : ""}`}>
                    {tech.macd.line ?? "—"} <small>{tech.macd.crossover}</small>
                  </strong>
                </div>
                <div className="fin-kpi-cell">
                  <span>ATR (14)</span>
                  <strong className="mono">
                    {tech.atr14 ?? "—"} <small>{tech.atrPct ? `${tech.atrPct}%` : ""}</small>
                  </strong>
                </div>
                <div className="fin-kpi-cell">
                  <span>Support / Resist</span>
                  <strong className="mono">
                    {tech.pivots.support1 ?? "—"} / {tech.pivots.resistance1 ?? "—"}
                  </strong>
                </div>
                <div className="fin-kpi-cell">
                  <span>52W Pos</span>
                  <strong className="mono">
                    {tech.range52wPositionPct !== null ? `${tech.range52wPositionPct}%` : "—"}
                  </strong>
                </div>
                <div className="fin-kpi-cell">
                  <span>Ann. Vol</span>
                  <strong className="mono">
                    {tech.annualizedVolatilityPct !== null ? `${tech.annualizedVolatilityPct}%` : "—"}
                  </strong>
                </div>
              </div>
            )}
          </section>

          {/* Live NSE & Global Watchlist */}
          <section className="lens-card fin-table-card">
            <div className="fin-panel-head">
              <div>
                <h3>Live NSE Bluechip &amp; Global Watchlist</h3>
                <small>Click any row to chart, or open Stock Deep-Dive for full fundamentals &amp; filings</small>
              </div>
              <button
                type="button"
                className="lens-btn fin-btn-sm"
                onClick={() => setLocation("/screener")}
              >
                Open Full Screener <ArrowUpRight size={13} />
              </button>
            </div>
            <div className="fin-table-wrap">
              <table className="fin-table">
                <thead>
                  <tr>
                    <th>Instrument</th>
                    <th>Market</th>
                    <th className="num">Last Price</th>
                    <th className="num">1D Change</th>
                    <th className="num">Day Range</th>
                    <th className="num">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview.data?.watchlist ?? []).map(item => {
                    const up = item.change >= 0;
                    return (
                      <tr
                        key={item.symbol}
                        className={activeSymbol === item.symbol ? "is-selected" : ""}
                        onClick={() => {
                          setActiveSymbol(item.symbol);
                          setMode("chart");
                        }}
                      >
                        <td>
                          <strong>{item.baseTicker}</strong>
                          <small className="fin-subtext">{item.displayName}</small>
                        </td>
                        <td>
                          <span className="fin-market-tag">{item.exchange}</span>
                        </td>
                        <td className="num mono">
                          {fmtPrice(item.price, item.currency)}
                        </td>
                        <td className={`num mono ${up ? "positive" : "negative"}`}>
                          {up ? "+" : ""}
                          {item.changePct.toFixed(2)}%
                        </td>
                        <td className="num mono fin-muted">
                          {item.dayLow !== null && item.dayHigh !== null
                            ? `${item.dayLow.toFixed(1)} – ${item.dayHigh.toFixed(1)}`
                            : "—"}
                        </td>
                        <td className="num">
                          <button
                            type="button"
                            className="fin-link-btn"
                            onClick={e => {
                              e.stopPropagation();
                              setLocation(`/analyze/${encodeURIComponent(item.symbol)}`);
                            }}
                          >
                            Deep-Dive →
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Right Column: Live AI Financial Copilot + Quant Signals Readout */}
        <div className="terminal-stack">
          <LiveCopilotPanel activeSymbol={quote?.symbol ?? activeSymbol} />

          {tech && (
            <section className="lens-card fin-signals-card">
              <div className="fin-panel-head">
                <div>
                  <h3>Deterministic Quant Readout</h3>
                  <small>{quote?.symbol ?? activeSymbol} · {tech.barCount} historical bars</small>
                </div>
                <span className={`fin-bias-badge is-${tech.bias}`}>
                  {tech.bias.toUpperCase()}
                </span>
              </div>
              <ul className="fin-signal-list">
                {tech.signals.map((s, idx) => (
                  <li key={idx}>{s}</li>
                ))}
              </ul>
              <div className="fin-returns-grid mono">
                <div><span>1W</span><strong className={(tech.returns.w1 ?? 0) >= 0 ? "positive" : "negative"}>{tech.returns.w1 !== null ? `${tech.returns.w1 > 0 ? "+" : ""}${tech.returns.w1}%` : "—"}</strong></div>
                <div><span>1M</span><strong className={(tech.returns.m1 ?? 0) >= 0 ? "positive" : "negative"}>{tech.returns.m1 !== null ? `${tech.returns.m1 > 0 ? "+" : ""}${tech.returns.m1}%` : "—"}</strong></div>
                <div><span>3M</span><strong className={(tech.returns.m3 ?? 0) >= 0 ? "positive" : "negative"}>{tech.returns.m3 !== null ? `${tech.returns.m3 > 0 ? "+" : ""}${tech.returns.m3}%` : "—"}</strong></div>
                <div><span>YTD</span><strong className={(tech.returns.ytd ?? 0) >= 0 ? "positive" : "negative"}>{tech.returns.ytd !== null ? `${tech.returns.ytd > 0 ? "+" : ""}${tech.returns.ytd}%` : "—"}</strong></div>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
