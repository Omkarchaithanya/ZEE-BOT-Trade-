import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Clock,
  FlaskConical,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Link } from "wouter";
import type {
  OrderBlockCandidate,
  OrderBlockSortMode,
} from "@shared/orderBlockFlow";
import { trpc } from "@/lib/trpc";

function fmtPrice(val: number | null | undefined, currency = "INR"): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const sym = currency === "INR" ? "₹" : "$";
  return `${sym}${val.toLocaleString(currency === "INR" ? "en-IN" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
}

function statusChipClass(status?: string | null): string {
  if (status === "IN_ZONE") return "ob-status-inzone";
  if (status === "UNTESTED") return "ob-status-untested";
  if (status === "RETESTED_HELD") return "ob-status-retested";
  return "ob-status-muted";
}

function CandidateCard({
  item,
  selected,
  sortMode,
  onSelect,
}: {
  item: OrderBlockCandidate;
  selected: boolean;
  sortMode: OrderBlockSortMode;
  onSelect: () => void;
}) {
  const isBull = item.flow.side === "BULL" || (item.flow.side === "FLAT" && item.chgPct >= 0);
  const ringScore =
    sortMode === "SETUP_SCORE" ? item.setupScore : item.flow.strengthScore;

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`ob-card ${isBull ? "is-bull" : "is-bear"}${selected ? " is-selected" : ""}${
        item.surge10Pct ? " is-surge" : ""
      }`}
    >
      <div className="ob-card-top">
        <div>
          <div className="ob-card-sym-row">
            <strong>{item.symbol}</strong>
            <span className="ob-sector-tag">{item.sector}</span>
            {item.surge10Pct && <span className="ob-surge-tag">▲ +10% SURGE</span>}
          </div>
          <div className="ob-card-price-row">
            <span className="mono">{fmtPrice(item.ltp, item.currency)}</span>
            <span className={`mono ${item.chgPct >= 0 ? "pos" : "neg"}`}>
              {fmtPct(item.chgPct)}
            </span>
            <span className="ob-buildup-mini">{item.buildup ?? "—"}</span>
          </div>
        </div>
        <div className="ob-score-ring" title={sortMode === "SETUP_SCORE" ? "Setup Score (60% Flow + 20% Mom + 20% OB)" : "Flow Strength Score (0–100)"}>
          <strong className="mono">{Math.round(ringScore)}</strong>
          <small>{sortMode === "SETUP_SCORE" ? "SETUP" : "FLOW"}</small>
        </div>
      </div>

      {/* 5-Signal Confluence Pips */}
      <div className="ob-pips-row">
        <div className="ob-pips" aria-label={`Confluence ${item.flow.agree} of ${item.flow.n}`}>
          {item.flow.checks.map(chk => (
            <span
              key={chk.key}
              className={`ob-pip is-${chk.state.toLowerCase()}`}
              title={`${chk.label}: ${chk.state}`}
            >
              {chk.key === "buy_pct"
                ? "BUY%"
                : chk.key === "imb"
                  ? "IMB"
                  : chk.key.toUpperCase()}
            </span>
          ))}
        </div>
        <span className="mono ob-agree-text">
          {item.flow.agree}/{item.flow.n} {item.flow.side}
        </span>
      </div>

      {/* Order Block Status + Quality + Plan */}
      <div className="ob-card-foot">
        {item.primaryOB && item.referencePlan ? (
          <>
            <span className={`ob-status-chip ${statusChipClass(item.primaryOB.status)}`}>
              {item.primaryOB.status === "IN_ZONE"
                ? "IN ZONE"
                : item.primaryOB.distPct !== null
                  ? `${item.primaryOB.status.replace("_", " ")} · ${item.primaryOB.distPct.toFixed(2)}%`
                  : item.primaryOB.status}
            </span>
            <span className="mono ob-zone-mini">{item.referencePlan.zoneText}</span>
            <span className="mono ob-quality-mini" title={item.primaryOB.qualityNotes.join(", ") || "Clean OB_RULES score"}>
              Q:{item.primaryOB.quality}
            </span>
          </>
        ) : (
          <span className="ob-status-chip ob-status-muted">
            No active OB within 1.5% · CVD {item.rupeeFlowCr >= 0 ? "+" : ""}
            {item.rupeeFlowCr.toFixed(1)} Cr
          </span>
        )}
      </div>
    </button>
  );
}

export default function OrderBlockDesk() {
  const [activeTab, setActiveTab] = useState<"funnel" | "sectors" | "backtest">(
    "funnel"
  );
  const [sortMode, setSortMode] = useState<OrderBlockSortMode>("SETUP_SCORE");
  const [sideFilter, setSideFilter] = useState<"ALL" | "BULL" | "BEAR">("ALL");
  const [sectorFilter, setSectorFilter] = useState<string>("ALL");
  const [selectedSymbol, setSelectedSymbol] = useState<string>("RELIANCE");
  const [searchText, setSearchText] = useState<string>("");

  // Backtester controls
  const [btSymbol, setBtSymbol] = useState<string>("RELIANCE");
  const [btZone, setBtZone] = useState<"wick" | "body">("wick");
  const [btStop, setBtStop] = useState<"atr50" | "zone25">("atr50");
  const [btCost, setBtCost] = useState<number>(0.05);

  const universeQuery = trpc.orderblock.universe.useQuery(undefined, {
    staleTime: 30 * 60 * 1000,
  });

  const funnelQuery = trpc.orderblock.funnel.useQuery(
    {
      sort: sortMode,
      side: sideFilter,
      sector: sectorFilter,
      limit: 16,
    },
    {
      staleTime: 90_000,
      retry: 1,
    }
  );

  const inspectQuery = trpc.orderblock.stockInspect.useQuery(
    { symbol: selectedSymbol },
    {
      enabled: Boolean(selectedSymbol),
      staleTime: 60_000,
      retry: 1,
    }
  );

  const backtestQuery = trpc.orderblock.backtest.useQuery(
    {
      symbol: btSymbol,
      zoneKind: btZone,
      stopKind: btStop,
      costPct: btCost,
    },
    {
      enabled: activeTab === "backtest" && Boolean(btSymbol),
      staleTime: 5 * 60 * 1000,
      retry: 1,
    }
  );

  const fnoMatches = useMemo(() => {
    const q = searchText.trim().toUpperCase();
    if (!q || !universeQuery.data) return [];
    return universeQuery.data.entries
      .filter(
        e =>
          e.symbol.includes(q) ||
          e.name.toUpperCase().includes(q) ||
          e.sector.toUpperCase().includes(q)
      )
      .slice(0, 8);
  }, [searchText, universeQuery.data]);

  const funnel = funnelQuery.data;
  const inspected = inspectQuery.data;
  const inspectedCand = inspected?.candidate;

  const totalBuildup = funnel
    ? Math.max(
        1,
        funnel.buildupMix.longBuildup +
          funnel.buildupMix.shortCovering +
          funnel.buildupMix.shortBuildup +
          funnel.buildupMix.longUnwinding
      )
    : 1;

  return (
    <div className="ob-desk">
      {/* Top Market Status + Universe Search + View Tabs */}
      <section className="lens-card ob-toolbar">
        <div className="ob-toolbar-row">
          <div className="ob-status-group">
            <span
              className={`ob-market-pill ${funnel?.marketStatus.open ? "is-live" : "is-closed"}`}
            >
              <Clock size={13} />
              <strong>{funnel?.marketStatus.phase.replace("_", " ") ?? "CHECKING"}</strong>
              <span>
                {funnel
                  ? `${funnel.marketStatus.targetTimeText} (${funnel.marketStatus.countdown})`
                  : "NSE IST"}
              </span>
            </span>
            <span className="ob-meta-chip">
              <Layers size={13} /> {universeQuery.data?.total ?? 220} NSE F&amp;O Universe
            </span>
            <span className="ob-meta-chip ob-safe-chip">
              <ShieldAlert size={13} /> Manual Review Only · No Auto-Orders
            </span>
          </div>

          <div className="ob-search-wrap">
            <div className="ob-search-box">
              <Search size={14} />
              <input
                type="text"
                value={searchText}
                onChange={e => setSearchText(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && searchText.trim()) {
                    const sym = searchText.trim().toUpperCase();
                    setSelectedSymbol(sym);
                    setBtSymbol(sym);
                    setSearchText("");
                  }
                }}
                placeholder="Inspect any of 220 F&O stocks (e.g. HAL, TRENT, BEL)…"
                aria-label="Search 220 NSE F&O stocks"
              />
            </div>
            {fnoMatches.length > 0 && (
              <div className="ob-search-dropdown">
                {fnoMatches.map(m => (
                  <button
                    key={m.symbol}
                    type="button"
                    onClick={() => {
                      setSelectedSymbol(m.symbol);
                      setBtSymbol(m.symbol);
                      setSearchText("");
                    }}
                  >
                    <strong>{m.symbol}</strong>
                    <span>{m.name}</span>
                    <em>{m.sector}</em>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Navigation Tabs + Filters */}
        <div className="ob-controls-row">
          <div className="ob-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "funnel"}
              className={`ob-tab${activeTab === "funnel" ? " active" : ""}`}
              onClick={() => setActiveTab("funnel")}
            >
              <Activity size={14} /> Order-Flow Funnel &amp; Ladder
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "sectors"}
              className={`ob-tab${activeTab === "sectors" ? " active" : ""}`}
              onClick={() => setActiveTab("sectors")}
            >
              <Bell size={14} /> Sector Flow &amp; Alerts ({funnel?.alerts.length ?? 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "backtest"}
              className={`ob-tab${activeTab === "backtest" ? " active" : ""}`}
              onClick={() => {
                setBtSymbol(selectedSymbol);
                setActiveTab("backtest");
              }}
            >
              <FlaskConical size={14} /> Causal OB Backtest
            </button>
          </div>

          {activeTab === "funnel" && (
            <div className="ob-filters">
              <div className="ob-seg" aria-label="Sort mode">
                {(
                  [
                    ["SETUP_SCORE", "Setup Score"],
                    ["MAX_GAINS", "Max Gains"],
                    ["FLOW_SCORE", "Strongest Flow"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={sortMode === key ? "active" : ""}
                    onClick={() => setSortMode(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="ob-seg" aria-label="Side filter">
                {(["ALL", "BULL", "BEAR"] as const).map(s => (
                  <button
                    key={s}
                    type="button"
                    className={sideFilter === s ? "active" : ""}
                    onClick={() => setSideFilter(s)}
                  >
                    {s === "ALL" ? "All" : s === "BULL" ? "Bullish" : "Bearish"}
                  </button>
                ))}
              </div>

              <label className="ob-select-wrap">
                <SlidersHorizontal size={13} />
                <select
                  value={sectorFilter}
                  onChange={e => setSectorFilter(e.target.value)}
                  aria-label="Filter by F&O sector"
                >
                  <option value="ALL">All Sectors (Leaders)</option>
                  {(funnel?.availableSectors ?? universeQuery.data?.sectors ?? []).map(
                    sec => (
                      <option key={sec} value={sec}>
                        {sec}
                      </option>
                    )
                  )}
                </select>
              </label>

              <button
                type="button"
                className="lens-btn"
                onClick={() => {
                  void funnelQuery.refetch();
                  void inspectQuery.refetch();
                }}
              >
                <RefreshCw
                  size={13}
                  className={funnelQuery.isFetching ? "spin" : ""}
                />{" "}
                Refresh
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Breadth & 4-Quadrant Build-Up Mix Ribbon */}
      {funnel && (
        <section className="ob-ribbon-grid">
          <div className="lens-card ob-ribbon-card">
            <div className="ob-ribbon-head">
              <span className="eyebrow">SESSION BREADTH</span>
              <span className="mono">
                <span className="pos">{funnel.breadth.advancers}↑</span> ·{" "}
                <span className="neg">{funnel.breadth.decliners}↓</span>
              </span>
            </div>
            <div className="ob-bar-track">
              <div
                className="ob-bar-bull"
                style={{ width: `${funnel.breadth.ratioPct}%` }}
              />
            </div>
            <small className="ob-ribbon-note">
              {funnel.scannedCount} scanned from {funnel.universeTotal} NSE F&amp;O symbols ·{" "}
              {funnel.source}
            </small>
          </div>

          <div className="lens-card ob-ribbon-card">
            <div className="ob-ribbon-head">
              <span className="eyebrow">FLOW / OI BUILD-UP MIX</span>
              <span className="mono">
                LB {funnel.buildupMix.longBuildup} · SC {funnel.buildupMix.shortCovering} · SB{" "}
                {funnel.buildupMix.shortBuildup} · LU {funnel.buildupMix.longUnwinding}
              </span>
            </div>
            <div className="ob-mix-track">
              <span
                className="mix-lb"
                title={`Long Build-Up: ${funnel.buildupMix.longBuildup}`}
                style={{
                  width: `${(funnel.buildupMix.longBuildup / totalBuildup) * 100}%`,
                }}
              />
              <span
                className="mix-sc"
                title={`Short Covering: ${funnel.buildupMix.shortCovering}`}
                style={{
                  width: `${(funnel.buildupMix.shortCovering / totalBuildup) * 100}%`,
                }}
              />
              <span
                className="mix-sb"
                title={`Short Build-Up: ${funnel.buildupMix.shortBuildup}`}
                style={{
                  width: `${(funnel.buildupMix.shortBuildup / totalBuildup) * 100}%`,
                }}
              />
              <span
                className="mix-lu"
                title={`Long Unwinding: ${funnel.buildupMix.longUnwinding}`}
                style={{
                  width: `${(funnel.buildupMix.longUnwinding / totalBuildup) * 100}%`,
                }}
              />
            </div>
            <small className="ob-ribbon-note">
              Inferred from intraday Price × Tick-Rule CVD (upgrades to Futures OI when Upstox V3 is configured)
            </small>
          </div>
        </section>
      )}

      {/* TAB 1: ORDER-FLOW FUNNEL + VOLUME-AT-PRICE INSPECTOR */}
      {activeTab === "funnel" && (
        <div className="ob-main-split">
          <div className="ob-funnel-col">
            {funnelQuery.isLoading ? (
              <div className="lens-card fin-empty-box">
                Scanning live 5-minute NSE F&amp;O intraday tape, computing Volume-at-Price POC, CVD, and causal Order Blocks…
              </div>
            ) : funnelQuery.isError ? (
              <div className="lens-card fin-empty-box">
                Could not load Order-Flow funnel right now. Try refreshing in a moment.
              </div>
            ) : (
              <>
                {funnel && funnel.eventRisks.length > 0 && (
                  <div className="lens-card ob-event-banner">
                    <AlertTriangle size={16} />
                    <div>
                      <strong>EVENT RISK · NO TRADE (Down ≥10%)</strong>
                      <span>
                        {funnel.eventRisks
                          .map(e => `${e.symbol} (${fmtPct(e.chgPct)})`)
                          .join(" · ")}
                      </span>
                    </div>
                  </div>
                )}

                {sideFilter !== "BEAR" && (
                  <section className="ob-side-section">
                    <div className="ob-side-head">
                      <h3>
                        <TrendingUp size={15} className="pos" /> Bullish Order-Flow Contenders
                      </h3>
                      <span className="mono">{funnel?.bulls.length ?? 0} stocks</span>
                    </div>
                    <div className="ob-cards-grid">
                      {(funnel?.bulls ?? []).map(item => (
                        <CandidateCard
                          key={item.symbol}
                          item={item}
                          selected={selectedSymbol === item.symbol}
                          sortMode={sortMode}
                          onSelect={() => setSelectedSymbol(item.symbol)}
                        />
                      ))}
                      {funnel && funnel.bulls.length === 0 && (
                        <div className="lens-card fin-empty-box">
                          No bullish contenders in this sector filter.
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {sideFilter !== "BULL" && (
                  <section className="ob-side-section">
                    <div className="ob-side-head">
                      <h3>
                        <TrendingDown size={15} className="neg" /> Bearish Order-Flow Contenders
                      </h3>
                      <span className="mono">{funnel?.bears.length ?? 0} stocks</span>
                    </div>
                    <div className="ob-cards-grid">
                      {(funnel?.bears ?? []).map(item => (
                        <CandidateCard
                          key={item.symbol}
                          item={item}
                          selected={selectedSymbol === item.symbol}
                          sortMode={sortMode}
                          onSelect={() => setSelectedSymbol(item.symbol)}
                        />
                      ))}
                      {funnel && funnel.bears.length === 0 && (
                        <div className="lens-card fin-empty-box">
                          No bearish contenders in this sector filter.
                        </div>
                      )}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>

          {/* Right Inspector: Intraday Chart + Volume-at-Price Ladder + Reference Plan */}
          <aside className="ob-inspector-col">
            <div className="lens-card ob-inspector">
              {inspectQuery.isLoading ? (
                <div className="fin-empty-box">
                  Building Volume-at-Price ladder and Order Blocks for {selectedSymbol}…
                </div>
              ) : !inspectedCand ? (
                <div className="fin-empty-box">
                  Select a stock or search any NSE F&amp;O symbol to inspect its Order Blocks and Volume Profile.
                </div>
              ) : (
                <>
                  <div className="ob-insp-head">
                    <div>
                      <div className="ob-insp-title">
                        <h2>{inspectedCand.symbol}</h2>
                        <span className="ob-sector-tag">{inspectedCand.sector}</span>
                      </div>
                      <p className="ob-insp-name">{inspectedCand.name}</p>
                    </div>
                    <div className="ob-insp-actions">
                      <Link
                        href={`/analyze/${encodeURIComponent(inspectedCand.yahooSymbol)}`}
                        className="lens-btn"
                      >
                        Deep-Dive <ArrowUpRight size={13} />
                      </Link>
                      <button
                        type="button"
                        className="lens-btn primary"
                        onClick={() => {
                          setBtSymbol(inspectedCand.symbol);
                          setActiveTab("backtest");
                        }}
                      >
                        Backtest OB
                      </button>
                    </div>
                  </div>

                  {/* KPI Strip */}
                  <div className="ob-insp-kpis">
                    <div>
                      <small>LTP ({inspectedCand.sessionDate})</small>
                      <strong className="mono">
                        {fmtPrice(inspectedCand.ltp, inspectedCand.currency)}
                      </strong>
                      <span className={`mono ${inspectedCand.chgPct >= 0 ? "pos" : "neg"}`}>
                        {fmtPct(inspectedCand.chgPct)}
                      </span>
                    </div>
                    <div>
                      <small>VWAP / POC</small>
                      <strong className="mono">
                        {fmtPrice(inspectedCand.vwap, inspectedCand.currency)}
                      </strong>
                      <span className="mono">
                        POC {fmtPrice(inspectedCand.poc, inspectedCand.currency)}
                      </span>
                    </div>
                    <div>
                      <small>BUY% / CVD</small>
                      <strong className="mono">
                        {inspectedCand.buyPct !== null
                          ? `${inspectedCand.buyPct.toFixed(1)}%`
                          : "—"}
                      </strong>
                      <span
                        className={`mono ${inspectedCand.rupeeFlowCr >= 0 ? "pos" : "neg"}`}
                      >
                        {inspectedCand.rupeeFlowCr >= 0 ? "+" : ""}
                        {inspectedCand.rupeeFlowCr.toFixed(2)} Cr
                      </span>
                    </div>
                    <div>
                      <small>SETUP / FLOW</small>
                      <strong className="mono">{inspectedCand.setupScore}/100</strong>
                      <span className="mono">
                        Flow {inspectedCand.flow.strengthScore}
                      </span>
                    </div>
                  </div>

                  {/* Intraday 5m Price + VWAP + OB Zone Chart */}
                  {inspected && inspected.bars.length > 0 && (
                    <div className="ob-chart-box">
                      <div className="ob-subhead">
                        <span>5m Intraday Tape · VWAP &amp; Order Block Zones</span>
                        <span className="mono">{inspected.bars.length} bars</span>
                      </div>
                      <ResponsiveContainer width="100%" height={190}>
                        <ComposedChart data={inspected.bars}>
                          <CartesianGrid stroke="#1e2538" strokeDasharray="3 3" />
                          <XAxis
                            dataKey="timeIST"
                            tick={{ fill: "#8f9bb5", fontSize: 10 }}
                            minTickGap={24}
                          />
                          <YAxis
                            domain={["auto", "auto"]}
                            tick={{ fill: "#8f9bb5", fontSize: 10 }}
                            width={58}
                          />
                          <Tooltip
                            contentStyle={{
                              background: "#0e1220",
                              border: "1px solid #283149",
                              fontSize: 12,
                            }}
                          />
                          {inspectedCand.bestBullOB && (
                            <ReferenceArea
                              y1={inspectedCand.bestBullOB.bot}
                              y2={inspectedCand.bestBullOB.top}
                              fill="#6cd7bd"
                              fillOpacity={0.18}
                              stroke="#6cd7bd"
                              strokeOpacity={0.5}
                            />
                          )}
                          {inspectedCand.bestBearOB && (
                            <ReferenceArea
                              y1={inspectedCand.bestBearOB.bot}
                              y2={inspectedCand.bestBearOB.top}
                              fill="#f3a4b4"
                              fillOpacity={0.18}
                              stroke="#f3a4b4"
                              strokeOpacity={0.5}
                            />
                          )}
                          {inspectedCand.poc && (
                            <ReferenceLine
                              y={inspectedCand.poc}
                              stroke="#ffffff"
                              strokeDasharray="2 3"
                              strokeOpacity={0.6}
                            />
                          )}
                          <Line
                            type="monotone"
                            dataKey="close"
                            stroke="var(--accent)"
                            strokeWidth={2}
                            dot={false}
                            name="Close"
                          />
                          <Line
                            type="monotone"
                            dataKey="vwap"
                            stroke="#6cd7bd"
                            strokeWidth={1.3}
                            strokeDasharray="4 3"
                            dot={false}
                            name="VWAP"
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  )}

                  {/* Volume-at-Price Ladder */}
                  <div className="ob-ladder-box">
                    <div className="ob-subhead">
                      <span>Volume-at-Price Ladder (POC · 70% VA · Buy/Sell Split)</span>
                      <span className="mono">
                        VA {fmtPrice(inspectedCand.val, inspectedCand.currency)}–
                        {fmtPrice(inspectedCand.vah, inspectedCand.currency)}
                      </span>
                    </div>
                    <div className="ob-ladder">
                      {inspectedCand.profileBins.map((bin, idx) => {
                        const buyW = Math.round((bin.widthPct * bin.buyPct) / 100);
                        const sellW = Math.max(0, bin.widthPct - buyW);
                        const isLtpRow =
                          inspectedCand.ltp >= bin.low && inspectedCand.ltp <= bin.high;
                        return (
                          <div
                            key={idx}
                            className={`ob-ladder-row${bin.isPoc ? " is-poc" : ""}${
                              bin.inValueArea ? " is-va" : ""
                            }${bin.inBullOB ? " is-bull-ob" : ""}${
                              bin.inBearOB ? " is-bear-ob" : ""
                            }`}
                            title={`Band ${bin.low}–${bin.high} | Vol ${bin.volume.toLocaleString()} (${bin.ratioToAvg}x avg) | Buy ${bin.buyPct}% | Δ ${bin.delta >= 0 ? "+" : ""}${bin.delta.toLocaleString()}`}
                          >
                            <span className="mono ob-ladder-price">
                              {bin.mid.toFixed(1)}
                            </span>
                            <div className="ob-ladder-track">
                              <span
                                className="ob-ladder-buy"
                                style={{ width: `${buyW}%` }}
                              />
                              <span
                                className="ob-ladder-sell"
                                style={{ width: `${sellW}%` }}
                              />
                            </div>
                            <span className="mono ob-ladder-tag">
                              {bin.isPoc
                                ? "POC"
                                : isLtpRow
                                  ? "LTP"
                                  : bin.inBullOB
                                    ? "BUY OB"
                                    : bin.inBearOB
                                      ? "SELL OB"
                                      : `${bin.ratioToAvg.toFixed(1)}x`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Reference Plan + Backtested OB_RULES Quality */}
                  <div className="ob-plan-box">
                    <div className="ob-subhead">
                      <span>Actionable Order Block &amp; Reference Plan</span>
                      <span className="mono">
                        ATR {fmtPrice(inspectedCand.atr, inspectedCand.currency)}
                      </span>
                    </div>
                    {inspectedCand.referencePlan && inspectedCand.primaryOB ? (
                      <>
                        <div className="ob-plan-grid">
                          <div>
                            <small>{inspectedCand.referencePlan.shortAction} Zone</small>
                            <strong className="mono">
                              {inspectedCand.referencePlan.zoneText}
                            </strong>
                          </div>
                          <div>
                            <small>Ref Stop (0.5× ATR)</small>
                            <strong className="mono neg">
                              {fmtPrice(
                                inspectedCand.referencePlan.invalidation,
                                inspectedCand.currency
                              )}
                            </strong>
                          </div>
                          <div>
                            <small>Ref Target 1</small>
                            <strong className="mono pos">
                              {fmtPrice(
                                inspectedCand.referencePlan.target1,
                                inspectedCand.currency
                              )}
                            </strong>
                          </div>
                          <div>
                            <small>OB Quality Score</small>
                            <strong className="mono">
                              {inspectedCand.primaryOB.quality}/100 ({inspectedCand.primaryOB.str}x)
                            </strong>
                          </div>
                        </div>
                        {inspectedCand.primaryOB.qualityNotes.length > 0 && (
                          <div className="ob-notes-row">
                            {inspectedCand.primaryOB.qualityNotes.map(note => (
                              <span key={note} className="ob-caution-chip">
                                {note}
                              </span>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="ob-empty-note">
                        No unmitigated aligned Order Block within 1.5% and &lt;2.5× ATR on the latest closed 5m candles.
                      </p>
                    )}

                    {/* 5-Signal Confluence Table */}
                    <div className="ob-conf-list">
                      {inspectedCand.flow.checks.map(chk => (
                        <div key={chk.key} className="ob-conf-item">
                          <span>{chk.label}</span>
                          <strong className={`mono is-${chk.state.toLowerCase()}`}>
                            {chk.state}
                          </strong>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* TAB 2: SECTOR FLOW & LIVE ALERTS */}
      {activeTab === "sectors" && (
        <div className="ob-two-col">
          <section className="lens-card ob-panel">
            <div className="ob-panel-head">
              <h3>NSE F&amp;O Sector Flow Heatmap</h3>
              <span className="mono">Click any sector to filter funnel</span>
            </div>
            <div className="fin-table-wrap">
              <table className="fin-table">
                <thead>
                  <tr>
                    <th>Sector</th>
                    <th>Net CVD Flow</th>
                    <th>Avg Move</th>
                    <th>Bulls / Bears</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(funnel?.sectors ?? []).map(sec => (
                    <tr key={sec.sector}>
                      <td>
                        <strong>{sec.sector}</strong>
                      </td>
                      <td className={`mono ${sec.flowCr >= 0 ? "pos" : "neg"}`}>
                        {sec.flowCr >= 0 ? "+" : ""}₹{sec.flowCr.toFixed(2)} Cr
                      </td>
                      <td className={`mono ${sec.avgChgPct >= 0 ? "pos" : "neg"}`}>
                        {fmtPct(sec.avgChgPct)}
                      </td>
                      <td className="mono">
                        <span className="pos">{sec.bullCount}↑</span> /{" "}
                        <span className="neg">{sec.bearCount}↓</span> ({sec.count})
                      </td>
                      <td>
                        <button
                          type="button"
                          className="lens-btn"
                          onClick={() => {
                            setSectorFilter(sec.sector);
                            setActiveTab("funnel");
                          }}
                        >
                          Scan sector
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="lens-card ob-panel">
            <div className="ob-panel-head">
              <h3>Order-Flow &amp; Order-Block Alerts</h3>
              <span className="mono">Manual Review Only</span>
            </div>
            <div className="ob-alerts-list">
              {(funnel?.alerts ?? []).length === 0 ? (
                <div className="fin-empty-box">
                  No active IN_ZONE, APPROACHING_OB, or Strong Flow alerts in this scan.
                </div>
              ) : (
                (funnel?.alerts ?? []).map(al => (
                  <article
                    key={al.id}
                    className={`ob-alert-card prio-${al.priority.toLowerCase()}`}
                  >
                    <div className="ob-alert-top">
                      <span className={`ob-prio-badge prio-${al.priority.toLowerCase()}`}>
                        {al.priority} · {al.type.replace(/_/g, " ")}
                      </span>
                      <button
                        type="button"
                        className="lens-btn"
                        onClick={() => {
                          setSelectedSymbol(al.symbol);
                          setActiveTab("funnel");
                        }}
                      >
                        Inspect {al.symbol}
                      </button>
                    </div>
                    <h4>{al.title}</h4>
                    <p>{al.message}</p>
                    {al.cautionNotes.length > 0 && (
                      <div className="ob-notes-row">
                        {al.cautionNotes.map(n => (
                          <span key={n} className="ob-caution-chip">
                            Caution: {n}
                          </span>
                        ))}
                      </div>
                    )}
                  </article>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: CAUSAL ORDER-BLOCK RETEST BACKTESTER */}
      {activeTab === "backtest" && (
        <section className="lens-card ob-panel">
          <div className="ob-panel-head">
            <div>
              <h3>Causal Order-Block Retest Backtester</h3>
              <p className="ob-sub-copy">
                Zero-lookahead retest simulation across recent 5-minute NSE sessions with conservative fills (stop counted first on spanning bars), 0.05% round-trip India brokerage+STT, and a random-entry control benchmark.
              </p>
            </div>
            <div className="ob-bt-controls">
              <input
                type="text"
                value={btSymbol}
                onChange={e => setBtSymbol(e.target.value.toUpperCase())}
                className="ob-bt-input mono"
                placeholder="Symbol (e.g. RELIANCE)"
                aria-label="Backtest symbol"
              />
              <select
                value={btZone}
                onChange={e => setBtZone(e.target.value as "wick" | "body")}
                aria-label="Zone definition"
              >
                <option value="wick">Wick Zone</option>
                <option value="body">Body Zone</option>
              </select>
              <select
                value={btStop}
                onChange={e => setBtStop(e.target.value as "atr50" | "zone25")}
                aria-label="Stop placement"
              >
                <option value="atr50">Stop: 0.5× ATR</option>
                <option value="zone25">Stop: 0.25× Zone</option>
              </select>
              <select
                value={String(btCost)}
                onChange={e => setBtCost(Number(e.target.value))}
                aria-label="Round-trip cost"
              >
                <option value="0.05">Cost: 0.05% (Equity)</option>
                <option value="0.02">Cost: 0.02% (Futures)</option>
                <option value="0">Cost: 0.00% (Gross)</option>
              </select>
            </div>
          </div>

          {backtestQuery.isLoading ? (
            <div className="fin-empty-box">
              Replaying 5-minute intraday sessions for {btSymbol} bar-by-bar…
            </div>
          ) : backtestQuery.isError ? (
            <div className="fin-empty-box">
              Could not fetch intraday 5m sessions for {btSymbol}. Try another NSE F&amp;O ticker.
            </div>
          ) : backtestQuery.data ? (
            <>
              <div className="ob-bt-kpis">
                <div>
                  <small>SESSIONS / TRADES</small>
                  <strong className="mono">
                    {backtestQuery.data.sessionsAnalyzed}d / {backtestQuery.data.totalTrades}
                  </strong>
                </div>
                <div>
                  <small>1.5R WIN RATE</small>
                  <strong className="mono">
                    {backtestQuery.data.summary.winRate15R !== null
                      ? `${backtestQuery.data.summary.winRate15R}%`
                      : "—"}
                  </strong>
                </div>
                <div>
                  <small>GROSS 1.5R / CONTROL</small>
                  <strong className="mono">
                    {backtestQuery.data.summary.grossR15 ?? "—"}R /{" "}
                    {backtestQuery.data.summary.controlR15 ?? "—"}R
                  </strong>
                </div>
                <div>
                  <small>EDGE VS RANDOM</small>
                  <strong
                    className={`mono ${
                      (backtestQuery.data.summary.edgeVsControlR ?? 0) >= 0
                        ? "pos"
                        : "neg"
                    }`}
                  >
                    {backtestQuery.data.summary.edgeVsControlR !== null
                      ? `${backtestQuery.data.summary.edgeVsControlR >= 0 ? "+" : ""}${backtestQuery.data.summary.edgeVsControlR}R`
                      : "—"}
                  </strong>
                </div>
                <div>
                  <small>NET 1.5R (AFTER COST)</small>
                  <strong
                    className={`mono ${
                      (backtestQuery.data.summary.netR15 ?? 0) >= 0 ? "pos" : "neg"
                    }`}
                  >
                    {backtestQuery.data.summary.netR15 !== null
                      ? `${backtestQuery.data.summary.netR15 >= 0 ? "+" : ""}${backtestQuery.data.summary.netR15}R`
                      : "—"}
                  </strong>
                </div>
                <div>
                  <small>MEDIAN RISK / MFE</small>
                  <strong className="mono">
                    {backtestQuery.data.summary.medianRiskPct ?? "—"}% /{" "}
                    {backtestQuery.data.summary.avgMfeR ?? "—"}R
                  </strong>
                </div>
              </div>

              <div className="fin-table-wrap" style={{ marginTop: 14 }}>
                <table className="fin-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Side</th>
                      <th>Touch</th>
                      <th>Age</th>
                      <th>Zone ATR</th>
                      <th>Impulse</th>
                      <th>VWAP</th>
                      <th>Entry / Stop</th>
                      <th>1.5R Hit</th>
                      <th>Net R</th>
                      <th>MFE / MAE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {backtestQuery.data.trades.map((tr, i) => (
                      <tr key={`${tr.date}-${i}`}>
                        <td className="mono">{tr.date}</td>
                        <td className={`mono ${tr.side === "BULL" ? "pos" : "neg"}`}>
                          {tr.side}
                        </td>
                        <td className="mono">#{tr.touch}</td>
                        <td className="mono">{tr.barsSinceBirth}b</td>
                        <td className="mono">{tr.zoneAtr}x</td>
                        <td className="mono">{tr.str}x</td>
                        <td className="mono">
                          {tr.withVwap === null ? "—" : tr.withVwap ? "With" : "Against"}
                        </td>
                        <td className="mono">
                          {tr.entry} / {tr.stop}
                        </td>
                        <td
                          className={`mono ${
                            tr.firstHit15R === "T"
                              ? "pos"
                              : tr.firstHit15R === "S"
                                ? "neg"
                                : ""
                          }`}
                        >
                          {tr.firstHit15R === "T"
                            ? "TARGET"
                            : tr.firstHit15R === "S"
                              ? "STOP"
                              : "EOD"}
                        </td>
                        <td className={`mono ${tr.netExp15R >= 0 ? "pos" : "neg"}`}>
                          {tr.netExp15R >= 0 ? "+" : ""}
                          {tr.netExp15R}R
                        </td>
                        <td className="mono">
                          {tr.mfeR}R / {tr.maeR}R
                        </td>
                      </tr>
                    ))}
                    {backtestQuery.data.trades.length === 0 && (
                      <tr>
                        <td colSpan={11} style={{ textAlign: "center", padding: 18 }}>
                          No filled Order-Block retests in the recent 5-day 5m window for {btSymbol}.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </section>
      )}
    </div>
  );
}
