import { ArrowUpDown, Filter, RefreshCw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import type { ScreenerRow } from "@shared/financialResearch";

type SortKey =
  | "biasScore"
  | "changePct"
  | "return1mPct"
  | "return3mPct"
  | "rsi14"
  | "annualizedVolatilityPct"
  | "range52wPositionPct";

function fmtPrice(price: number, currency: string): string {
  const prefix = currency === "INR" ? "₹" : currency === "USD" ? "$" : `${currency} `;
  return `${prefix}${price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export default function StockScreenerDesk() {
  const [, setLocation] = useLocation();
  const [universe, setUniverse] = useState<"all" | "IN_NSE" | "US">("all");
  const [queryText, setQueryText] = useState("");
  const [biasFilter, setBiasFilter] = useState<"all" | "bullish" | "neutral" | "bearish">("all");
  const [rsiFilter, setRsiFilter] = useState<"all" | "oversold" | "neutral" | "overbought">("all");
  const [trendFilter, setTrendFilter] = useState<"all" | "above50" | "above200">("all");
  const [sortKey, setSortKey] = useState<SortKey>("biasScore");
  const [sortDesc, setSortDesc] = useState(true);

  const screenerQuery = trpc.research.screener.useQuery(
    { universe },
    { staleTime: 5 * 60_000 }
  );

  const filtered = useMemo(() => {
    const rows = screenerQuery.data?.rows ?? [];
    const q = queryText.trim().toLowerCase();
    return rows
      .filter(r => {
        if (q && !r.symbol.toLowerCase().includes(q) && !r.displayName.toLowerCase().includes(q) && !r.sector.toLowerCase().includes(q)) {
          return false;
        }
        if (biasFilter !== "all" && r.bias !== biasFilter) return false;
        if (rsiFilter !== "all" && r.rsiZone !== rsiFilter) return false;
        if (trendFilter === "above50" && r.aboveEma50 !== true) return false;
        if (trendFilter === "above200" && r.aboveEma200 !== true) return false;
        return true;
      })
      .sort((a, b) => {
        const av = a[sortKey] ?? -999999;
        const bv = b[sortKey] ?? -999999;
        return sortDesc ? Number(bv) - Number(av) : Number(av) - Number(bv);
      });
  }, [screenerQuery.data, queryText, biasFilter, rsiFilter, trendFilter, sortKey, sortDesc]);

  const summary = useMemo(() => {
    const rows = screenerQuery.data?.rows ?? [];
    const bullish = rows.filter(r => r.bias === "bullish").length;
    const bearish = rows.filter(r => r.bias === "bearish").length;
    const oversold = rows.filter(r => r.rsiZone === "oversold").length;
    const valid1m = rows.map(r => r.return1mPct).filter((v): v is number => v !== null);
    const avg1m = valid1m.length > 0 ? valid1m.reduce((a, b) => a + b, 0) / valid1m.length : null;
    return { total: rows.length, bullish, bearish, oversold, avg1m };
  }, [screenerQuery.data]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDesc(!sortDesc);
    else {
      setSortKey(key);
      setSortDesc(true);
    }
  }

  return (
    <div className="fin-stack">
      {/* KPI Summary Ribbon */}
      <div className="fin-bench-grid">
        <div className="lens-card fin-bench-card">
          <span className="fin-bench-name">Screened Universe</span>
          <strong className="mono fin-bench-price">{summary.total}</strong>
          <small className="fin-muted">Live NSE + US equities</small>
        </div>
        <div className="lens-card fin-bench-card">
          <span className="fin-bench-name">Bullish Technicals</span>
          <strong className="mono fin-bench-price positive">{summary.bullish}</strong>
          <small className="fin-muted">Composite score &ge; +20</small>
        </div>
        <div className="lens-card fin-bench-card">
          <span className="fin-bench-name">Bearish / Pressure</span>
          <strong className="mono fin-bench-price negative">{summary.bearish}</strong>
          <small className="fin-muted">Composite score &le; -20</small>
        </div>
        <div className="lens-card fin-bench-card">
          <span className="fin-bench-name">Avg 1M Momentum</span>
          <strong className={`mono fin-bench-price ${(summary.avg1m ?? 0) >= 0 ? "positive" : "negative"}`}>
            {summary.avg1m !== null ? `${summary.avg1m >= 0 ? "+" : ""}${summary.avg1m.toFixed(2)}%` : "—"}
          </strong>
          <small className="fin-muted">{summary.oversold} oversold (RSI &lt; 30)</small>
        </div>
      </div>

      {/* Filter Bar */}
      <section className="lens-card fin-filter-bar">
        <div className="fin-filter-group">
          <div className="fin-range-group">
            {(
              [
                ["all", "All Markets"],
                ["IN_NSE", "India NSE"],
                ["US", "US Leaders"],
              ] as const
            ).map(([u, label]) => (
              <button
                key={u}
                type="button"
                className={`fin-range-btn ${universe === u ? "is-active" : ""}`}
                onClick={() => setUniverse(u)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="fin-inline-search">
            <Search size={14} />
            <input
              type="text"
              value={queryText}
              onChange={e => setQueryText(e.target.value)}
              placeholder="Filter symbol, company, or sector…"
            />
          </div>
        </div>

        <div className="fin-filter-group">
          <Filter size={14} className="fin-muted" />
          <select value={biasFilter} onChange={e => setBiasFilter(e.target.value as typeof biasFilter)}>
            <option value="all">Bias: All</option>
            <option value="bullish">Bias: Bullish</option>
            <option value="neutral">Bias: Neutral</option>
            <option value="bearish">Bias: Bearish</option>
          </select>
          <select value={rsiFilter} onChange={e => setRsiFilter(e.target.value as typeof rsiFilter)}>
            <option value="all">RSI: All</option>
            <option value="oversold">RSI: Oversold (&lt;30)</option>
            <option value="neutral">RSI: Neutral (30–70)</option>
            <option value="overbought">RSI: Overbought (&gt;70)</option>
          </select>
          <select value={trendFilter} onChange={e => setTrendFilter(e.target.value as typeof trendFilter)}>
            <option value="all">Trend: All</option>
            <option value="above50">Above EMA 50</option>
            <option value="above200">Above EMA 200</option>
          </select>
          <button
            type="button"
            className="lens-btn fin-btn-sm"
            onClick={() => void screenerQuery.refetch()}
          >
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </section>

      {/* Screener Table */}
      <section className="lens-card fin-table-card">
        {screenerQuery.isLoading ? (
          <div className="fin-empty-box">
            Computing live multi-metric quantitative screen across NSE &amp; US equities (rate-limited for Yahoo Finance reliability)…
          </div>
        ) : filtered.length === 0 ? (
          <div className="fin-empty-box">
            No stocks match the active filter combination. Broaden your filters to see results.
          </div>
        ) : (
          <div className="fin-table-wrap">
            <table className="fin-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Sector</th>
                  <th className="num">Price</th>
                  <th className="num">
                    <button type="button" className="fin-sort-btn" onClick={() => toggleSort("changePct")}>
                      1D % <ArrowUpDown size={11} />
                    </button>
                  </th>
                  <th className="num">
                    <button type="button" className="fin-sort-btn" onClick={() => toggleSort("return1mPct")}>
                      1M % <ArrowUpDown size={11} />
                    </button>
                  </th>
                  <th className="num">
                    <button type="button" className="fin-sort-btn" onClick={() => toggleSort("return3mPct")}>
                      3M % <ArrowUpDown size={11} />
                    </button>
                  </th>
                  <th className="num">
                    <button type="button" className="fin-sort-btn" onClick={() => toggleSort("rsi14")}>
                      RSI(14) <ArrowUpDown size={11} />
                    </button>
                  </th>
                  <th className="num">EMA 50 / 200</th>
                  <th className="num">
                    <button type="button" className="fin-sort-btn" onClick={() => toggleSort("annualizedVolatilityPct")}>
                      Ann. Vol <ArrowUpDown size={11} />
                    </button>
                  </th>
                  <th className="num">
                    <button type="button" className="fin-sort-btn" onClick={() => toggleSort("biasScore")}>
                      Bias <ArrowUpDown size={11} />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row: ScreenerRow) => (
                  <tr
                    key={row.symbol}
                    onClick={() => setLocation(`/analyze/${encodeURIComponent(row.symbol)}`)}
                  >
                    <td>
                      <strong>{row.baseTicker}</strong>
                      <small className="fin-subtext">
                        {row.displayName} · {row.market === "IN_NSE" ? "NSE" : "US"}
                      </small>
                    </td>
                    <td className="fin-muted">{row.sector}</td>
                    <td className="num mono">{fmtPrice(row.price, row.currency)}</td>
                    <td className={`num mono ${row.changePct >= 0 ? "positive" : "negative"}`}>
                      {row.changePct >= 0 ? "+" : ""}
                      {row.changePct.toFixed(2)}%
                    </td>
                    <td className={`num mono ${(row.return1mPct ?? 0) >= 0 ? "positive" : "negative"}`}>
                      {row.return1mPct !== null ? `${row.return1mPct >= 0 ? "+" : ""}${row.return1mPct.toFixed(1)}%` : "—"}
                    </td>
                    <td className={`num mono ${(row.return3mPct ?? 0) >= 0 ? "positive" : "negative"}`}>
                      {row.return3mPct !== null ? `${row.return3mPct >= 0 ? "+" : ""}${row.return3mPct.toFixed(1)}%` : "—"}
                    </td>
                    <td className="num mono">{row.rsi14 ?? "—"}</td>
                    <td className="num mono">
                      <span className={row.aboveEma50 ? "positive" : "negative"}>
                        {row.aboveEma50 === null ? "—" : row.aboveEma50 ? "▲50" : "▼50"}
                      </span>{" "}
                      <span className={row.aboveEma200 ? "positive" : "negative"}>
                        {row.aboveEma200 === null ? "—" : row.aboveEma200 ? "▲200" : "▼200"}
                      </span>
                    </td>
                    <td className="num mono fin-muted">
                      {row.annualizedVolatilityPct !== null ? `${row.annualizedVolatilityPct.toFixed(1)}%` : "—"}
                    </td>
                    <td className="num">
                      <span className={`fin-bias-badge is-${row.bias}`}>
                        {row.bias.toUpperCase()} ({row.biasScore > 0 ? "+" : ""}
                        {row.biasScore})
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
