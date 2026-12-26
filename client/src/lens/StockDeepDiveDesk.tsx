import {
  ArrowUpRight,
  Building2,
  ExternalLink,
  FileText,
  Landmark,
  Search,
  Users,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { LiveCopilotPanel } from "./LiveCopilotPanel";

type DeepDiveTab = "overview" | "financials" | "holders" | "filings" | "copilot";

const QUICK_PICKS = [
  "RELIANCE.NS",
  "TCS.NS",
  "HDFCBANK.NS",
  "INFY.NS",
  "ICICIBANK.NS",
  "AAPL",
  "MSFT",
  "NVDA",
];

function fmtCurrency(val: number | null, currency = "INR"): string {
  if (val === null || !Number.isFinite(val)) return "—";
  const prefix = currency === "INR" ? "₹" : currency === "USD" ? "$" : `${currency} `;
  const abs = Math.abs(val);
  if (abs >= 1e12) return `${prefix}${(val / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${prefix}${(val / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${prefix}${(val / 1e6).toFixed(2)}M`;
  return `${prefix}${val.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export default function StockDeepDiveDesk({
  initialSymbol = "RELIANCE.NS",
}: {
  initialSymbol?: string;
}) {
  const [, setLocation] = useLocation();
  const [symbol, setSymbol] = useState(initialSymbol);
  const [searchText, setSearchText] = useState("");
  const [tab, setTab] = useState<DeepDiveTab>("overview");
  const [periodType, setPeriodType] = useState<"annual" | "quarterly">("annual");

  useEffect(() => {
    if (initialSymbol && initialSymbol !== symbol) {
      setSymbol(initialSymbol);
    }
  }, [initialSymbol]);

  const ddQuery = trpc.research.deepDive.useQuery(
    { symbol },
    { staleTime: 5 * 60_000 }
  );

  const finQuery = trpc.research.financials.useQuery(
    { symbol, periodType },
    { enabled: tab === "financials", staleTime: 10 * 60_000 }
  );

  const filingsQuery = trpc.research.earningsAndFilings.useQuery(
    { symbol },
    { enabled: tab === "filings", staleTime: 10 * 60_000 }
  );

  function submitSymbol(e: FormEvent) {
    e.preventDefault();
    const cleaned = searchText.trim();
    if (!cleaned) return;
    setSymbol(cleaned);
    setSearchText("");
    setLocation(`/analyze/${encodeURIComponent(cleaned)}`);
  }

  const dd = ddQuery.data;
  const q = dd?.quote;
  const tech = dd?.technicals;
  const cur = q?.currency ?? "INR";

  return (
    <div className="fin-stack">
      {/* Symbol Search Bar */}
      <div className="lens-card fin-toolbar">
        <form className="fin-search-form" onSubmit={submitSymbol}>
          <Search size={15} />
          <input
            type="text"
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
            placeholder="Analyze any NSE/BSE or Global ticker (e.g., RELIANCE, TATAMOTORS, AAPL, MSFT, NVDA)…"
          />
          <button type="submit" className="lens-btn primary fin-btn-sm">
            Analyze
          </button>
        </form>
        <div className="fin-chip-row">
          {QUICK_PICKS.map(s => (
            <button
              key={s}
              type="button"
              className={`fin-sym-chip ${q?.symbol === s ? "is-active" : ""}`}
              onClick={() => {
                setSymbol(s);
                setLocation(`/analyze/${encodeURIComponent(s)}`);
              }}
            >
              {s.replace(".NS", "")}
            </button>
          ))}
        </div>
      </div>

      {/* Hero Summary Card */}
      {ddQuery.isLoading ? (
        <div className="lens-card fin-empty-box">
          Loading live equity dossier, quantitative technicals, analyst insights, and ownership for{" "}
          <strong>{symbol}</strong>…
        </div>
      ) : ddQuery.isError || !dd || !q || !tech ? (
        <div className="lens-card fin-empty-box">
          Unable to load deep-dive data for <strong>{symbol}</strong>. Check the symbol or pick one above.
        </div>
      ) : (
        <>
          <section className="lens-card fin-hero-card">
            <div className="fin-hero-left">
              <div className="fin-symbol-line">
                <h2>{q.displayName}</h2>
                <span className="mono fin-code-tag">{q.symbol}</span>
                <span className="fin-market-tag">{q.exchange}</span>
                {dd.profile?.sector && (
                  <span className="fin-source-tag">{dd.profile.sector}</span>
                )}
              </div>
              <div className="fin-price-row mono">
                <span className="fin-big-price">{fmtCurrency(q.price, cur)}</span>
                <span className={q.change >= 0 ? "positive" : "negative"}>
                  {q.change >= 0 ? "+" : ""}
                  {q.change.toFixed(2)} ({q.changePct >= 0 ? "+" : ""}
                  {q.changePct.toFixed(2)}%)
                </span>
                <span className={`fin-bias-badge is-${tech.bias}`}>
                  QUANT BIAS: {tech.bias.toUpperCase()} ({tech.biasScore > 0 ? "+" : ""}
                  {tech.biasScore})
                </span>
              </div>
            </div>

            <div className="fin-hero-kpis mono">
              <div>
                <span>Analyst Rating</span>
                <strong>{dd.insights?.recommendation.rating ?? "—"}</strong>
              </div>
              <div>
                <span>Target Price</span>
                <strong>
                  {dd.insights?.recommendation.targetPrice
                    ? fmtCurrency(dd.insights.recommendation.targetPrice, cur)
                    : "—"}
                </strong>
              </div>
              <div>
                <span>Valuation</span>
                <strong>{dd.insights?.valuation.description ?? "—"}</strong>
              </div>
              <div>
                <span>52W Range</span>
                <strong>
                  {tech.low52w ?? "—"} – {tech.high52w ?? "—"}
                </strong>
              </div>
            </div>
          </section>

          {/* Sub-navigation Tabs */}
          <div className="fin-tabs" role="tablist">
            {(
              [
                ["overview", "Overview & Technicals"],
                ["financials", "Financials & Ratios"],
                ["holders", "Holders & Insiders"],
                ["filings", "Earnings & Filings"],
                ["copilot", "AI Analyst Brief"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`fin-tab-btn ${tab === key ? "is-active" : ""}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {/* TAB 1: OVERVIEW & TECHNICALS */}
          {tab === "overview" && (
            <div className="fin-two-col">
              <div className="fin-stack">
                <section className="lens-card fin-chart-card">
                  <div className="fin-panel-head">
                    <div>
                      <h3>1-Year Daily Price, EMA 21/50/200 &amp; Volume</h3>
                      <small>Live Yahoo Finance OHLCV + Deterministic Technical Overlays</small>
                    </div>
                  </div>
                  <div className="fin-chart-box">
                    <ResponsiveContainer width="100%" height={290}>
                      <ComposedChart data={dd.bars}>
                        <CartesianGrid stroke="var(--desk-border)" strokeDasharray="3 3" />
                        <XAxis dataKey="date" stroke="var(--muted)" fontSize={11} minTickGap={30} />
                        <YAxis yAxisId="p" domain={["auto", "auto"]} stroke="var(--muted)" fontSize={11} width={60} />
                        <YAxis yAxisId="v" orientation="right" hide domain={[0, (m: number) => m * 5]} />
                        <Tooltip contentStyle={{ background: "var(--desk-card)", border: "1px solid var(--desk-border)", color: "var(--desk-text)", borderRadius: 8, fontSize: 12 }} />
                        <Bar yAxisId="v" dataKey="volume" fill="var(--desk-border)" name="Volume" />
                        <Area yAxisId="p" type="monotone" dataKey="close" stroke="var(--accent)" fill="var(--accent)" fillOpacity={0.14} strokeWidth={2} dot={false} name="Close" />
                        <Line yAxisId="p" type="monotone" dataKey="ema21" stroke="#6cd7bd" strokeWidth={1.3} dot={false} name="EMA 21" />
                        <Line yAxisId="p" type="monotone" dataKey="ema50" stroke="#ebbe86" strokeWidth={1.4} dot={false} name="EMA 50" />
                        <Line yAxisId="p" type="monotone" dataKey="ema200" stroke="#f3a4b4" strokeWidth={1.5} dot={false} name="EMA 200" />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                {/* Full Quantitative Matrix */}
                <section className="lens-card fin-table-card">
                  <div className="fin-panel-head">
                    <h3>Deterministic Quantitative Matrix</h3>
                    <small>Computed server-side from verified OHLCV bars</small>
                  </div>
                  <div className="fin-kv-grid mono">
                    <div><span>EMA 9 / 21</span><strong>{tech.ema9 ?? "—"} / {tech.ema21 ?? "—"}</strong></div>
                    <div><span>EMA 50 / 200</span><strong>{tech.ema50 ?? "—"} / {tech.ema200 ?? "—"}</strong></div>
                    <div><span>SMA 20 / 50 / 200</span><strong>{tech.sma20 ?? "—"} / {tech.sma50 ?? "—"} / {tech.sma200 ?? "—"}</strong></div>
                    <div><span>RSI (14)</span><strong>{tech.rsi14 ?? "—"} ({tech.rsiZone})</strong></div>
                    <div><span>MACD / Signal</span><strong>{tech.macd.line ?? "—"} / {tech.macd.signal ?? "—"}</strong></div>
                    <div><span>MACD Histogram</span><strong className={(tech.macd.histogram ?? 0) >= 0 ? "positive" : "negative"}>{tech.macd.histogram ?? "—"}</strong></div>
                    <div><span>Bollinger Upper / Lower</span><strong>{tech.bollinger.upper ?? "—"} / {tech.bollinger.lower ?? "—"}</strong></div>
                    <div><span>BB Width / %B</span><strong>{tech.bollinger.bandwidthPct ?? "—"}% / {tech.bollinger.percentB ?? "—"}%</strong></div>
                    <div><span>ATR (14) / %</span><strong>{tech.atr14 ?? "—"} ({tech.atrPct ?? "—"}%)</strong></div>
                    <div><span>VWAP / Rel. Vol</span><strong>{tech.vwap ?? "—"} / {tech.relativeVolume ? `${tech.relativeVolume}x` : "—"}</strong></div>
                    <div><span>Ann. Volatility</span><strong>{tech.annualizedVolatilityPct ?? "—"}%</strong></div>
                    <div><span>Max Drawdown (1Y)</span><strong className="negative">{tech.maxDrawdownPct ?? "—"}%</strong></div>
                    <div><span>Pivot S1 / S2</span><strong>{tech.pivots.support1 ?? "—"} / {tech.pivots.support2 ?? "—"}</strong></div>
                    <div><span>Pivot R1 / R2</span><strong>{tech.pivots.resistance1 ?? "—"} / {tech.pivots.resistance2 ?? "—"}</strong></div>
                  </div>
                </section>
              </div>

              <div className="fin-stack">
                {/* Analyst Technical Events & Key Levels */}
                {dd.insights && (
                  <section className="lens-card fin-table-card">
                    <div className="fin-panel-head">
                      <h3>Yahoo Finance Analyst Insights</h3>
                      <small>{dd.insights.recommendation.provider ?? "Consensus"}</small>
                    </div>
                    <div className="fin-kv-grid mono">
                      <div><span>Short-Term</span><strong>{dd.insights.technicalEvents.shortTerm ?? "—"}</strong></div>
                      <div><span>Mid-Term</span><strong>{dd.insights.technicalEvents.intermediateTerm ?? "—"}</strong></div>
                      <div><span>Long-Term</span><strong>{dd.insights.technicalEvents.longTerm ?? "—"}</strong></div>
                      <div><span>Key Support</span><strong className="positive">{dd.insights.keyTechnicals.support ?? "—"}</strong></div>
                      <div><span>Key Resistance</span><strong className="negative">{dd.insights.keyTechnicals.resistance ?? "—"}</strong></div>
                      <div><span>Stop-Loss Level</span><strong>{dd.insights.keyTechnicals.stopLoss ?? "—"}</strong></div>
                      <div><span>Valuation Discount</span><strong>{dd.insights.valuation.discount ?? "—"}</strong></div>
                      <div><span>Relative Value</span><strong>{dd.insights.valuation.relativeValue ?? "—"}</strong></div>
                    </div>
                  </section>
                )}

                {/* Company Profile & Officers */}
                <section className="lens-card fin-table-card">
                  <div className="fin-panel-head">
                    <div className="fin-panel-title">
                      <Building2 size={16} />
                      <h3>Company Profile &amp; Leadership</h3>
                    </div>
                    {dd.profile?.website && (
                      <a
                        href={dd.profile.website}
                        target="_blank"
                        rel="noreferrer"
                        className="fin-link-btn"
                      >
                        Website <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                  {dd.profile ? (
                    <>
                      <div className="fin-profile-meta">
                        <span>{dd.profile.industry ?? "—"}</span>
                        <span>
                          {[dd.profile.city, dd.profile.country].filter(Boolean).join(", ") || "—"}
                        </span>
                        {dd.profile.fullTimeEmployees && (
                          <span className="mono">
                            {dd.profile.fullTimeEmployees.toLocaleString()} employees
                          </span>
                        )}
                      </div>
                      {dd.profile.longBusinessSummary && (
                        <p className="fin-summary-text">{dd.profile.longBusinessSummary}</p>
                      )}
                      {dd.profile.officers.length > 0 && (
                        <div className="fin-officers-list">
                          <h4>Executive Leadership</h4>
                          {dd.profile.officers.slice(0, 5).map(o => (
                            <div key={`${o.name}-${o.title}`} className="fin-officer-row">
                              <div>
                                <strong>{o.name}</strong>
                                <small>{o.title}</small>
                              </div>
                              <span className="mono fin-muted">
                                {o.age ? `Age ${o.age}` : ""}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="fin-muted">Company profile unavailable for non-equity or index symbols.</p>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* TAB 2: FINANCIALS & RATIOS */}
          {tab === "financials" && (
            <div className="fin-stack">
              <div className="lens-card fin-toolbar">
                <div className="fin-panel-title">
                  <Landmark size={16} />
                  <div>
                    <h3>Financial Statements &amp; Valuation Ratios</h3>
                    <small>
                      Source: {finQuery.data?.source ?? "Loading…"}
                    </small>
                  </div>
                </div>
                <div className="fin-range-group">
                  <button
                    type="button"
                    className={`fin-range-btn ${periodType === "annual" ? "is-active" : ""}`}
                    onClick={() => setPeriodType("annual")}
                  >
                    Annual
                  </button>
                  <button
                    type="button"
                    className={`fin-range-btn ${periodType === "quarterly" ? "is-active" : ""}`}
                    onClick={() => setPeriodType("quarterly")}
                  >
                    Quarterly
                  </button>
                </div>
              </div>

              {finQuery.data?.fallbackNotice && (
                <div className="fin-notice-amber">{finQuery.data.fallbackNotice}</div>
              )}

              {finQuery.isLoading ? (
                <div className="lens-card fin-empty-box">
                  Querying Massive Fundamentals / live SEC EDGAR XBRL statements…
                </div>
              ) : finQuery.data ? (
                <>
                  {/* Ratios Ribbon */}
                  <section className="lens-card fin-table-card">
                    <div className="fin-kv-grid mono">
                      <div><span>P/E Ratio</span><strong>{finQuery.data.ratios.priceToEarnings ?? "—"}</strong></div>
                      <div><span>P/B Ratio</span><strong>{finQuery.data.ratios.priceToBook ?? "—"}</strong></div>
                      <div><span>P/S Ratio</span><strong>{finQuery.data.ratios.priceToSales ?? "—"}</strong></div>
                      <div><span>Gross Margin</span><strong>{finQuery.data.ratios.grossMarginPct !== null ? `${finQuery.data.ratios.grossMarginPct}%` : "—"}</strong></div>
                      <div><span>Operating Margin</span><strong>{finQuery.data.ratios.operatingMarginPct !== null ? `${finQuery.data.ratios.operatingMarginPct}%` : "—"}</strong></div>
                      <div><span>Net Margin</span><strong>{finQuery.data.ratios.netMarginPct !== null ? `${finQuery.data.ratios.netMarginPct}%` : "—"}</strong></div>
                      <div><span>ROE / ROA</span><strong>{finQuery.data.ratios.roePct ?? "—"}% / {finQuery.data.ratios.roaPct ?? "—"}%</strong></div>
                      <div><span>Debt / Equity</span><strong>{finQuery.data.ratios.debtToEquity ?? "—"}</strong></div>
                      <div><span>FCF Margin</span><strong>{finQuery.data.ratios.freeCashFlowMarginPct !== null ? `${finQuery.data.ratios.freeCashFlowMarginPct}%` : "—"}</strong></div>
                      <div><span>TTM Div Yield</span><strong>{finQuery.data.ratios.dividendYieldPct !== null ? `${finQuery.data.ratios.dividendYieldPct}%` : "—"}</strong></div>
                    </div>
                  </section>

                  {finQuery.data.statements.length > 0 && (
                    <>
                      {/* Revenue vs Net Income Visual */}
                      <section className="lens-card fin-chart-card">
                        <h3>Revenue &amp; Net Income Progression ({periodType})</h3>
                        <div className="fin-chart-box">
                          <ResponsiveContainer width="100%" height={240}>
                            <BarChart data={[...finQuery.data.statements].reverse()}>
                              <CartesianGrid stroke="var(--desk-border)" strokeDasharray="3 3" />
                              <XAxis dataKey="fiscalPeriod" stroke="var(--muted)" fontSize={11} />
                              <YAxis stroke="var(--muted)" fontSize={11} tickFormatter={v => fmtCurrency(Number(v), finQuery.data!.statements[0].currency)} width={75} />
                              <Tooltip
                                formatter={(v: unknown) => fmtCurrency(Number(v), finQuery.data!.statements[0].currency)}
                                contentStyle={{ background: "var(--desk-card)", border: "1px solid var(--desk-border)", color: "var(--desk-text)", borderRadius: 8, fontSize: 12 }}
                              />
                              <Bar dataKey="revenue" fill="var(--accent)" name="Revenue" radius={[4, 4, 0, 0]} />
                              <Bar dataKey="netIncome" fill="#6cd7bd" name="Net Income" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </section>

                      {/* Full Statements Table */}
                      <section className="lens-card fin-table-card">
                        <div className="fin-table-wrap">
                          <table className="fin-table">
                            <thead>
                              <tr>
                                <th>Period</th>
                                <th>End Date</th>
                                <th className="num">Revenue</th>
                                <th className="num">Gross Profit</th>
                                <th className="num">Op. Income</th>
                                <th className="num">Net Income</th>
                                <th className="num">EPS</th>
                                <th className="num">Total Assets</th>
                                <th className="num">Free Cash Flow</th>
                              </tr>
                            </thead>
                            <tbody className="mono">
                              {finQuery.data.statements.map(row => (
                                <tr key={row.endDate}>
                                  <td><strong>{row.fiscalPeriod}</strong></td>
                                  <td>{row.endDate}</td>
                                  <td className="num">{fmtCurrency(row.revenue, row.currency)}</td>
                                  <td className="num">{fmtCurrency(row.grossProfit, row.currency)}</td>
                                  <td className="num">{fmtCurrency(row.operatingIncome, row.currency)}</td>
                                  <td className="num">{fmtCurrency(row.netIncome, row.currency)}</td>
                                  <td className="num">{row.epsDiluted !== null ? row.epsDiluted.toFixed(2) : "—"}</td>
                                  <td className="num">{fmtCurrency(row.totalAssets, row.currency)}</td>
                                  <td className="num">{fmtCurrency(row.freeCashFlow, row.currency)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    </>
                  )}

                  {/* Dividends & Splits */}
                  <div className="fin-two-col">
                    <section className="lens-card fin-table-card">
                      <h3>Dividend History</h3>
                      {finQuery.data.corporateActions.dividends.length === 0 ? (
                        <p className="fin-muted">No recent dividends recorded in window.</p>
                      ) : (
                        <table className="fin-table mono">
                          <thead>
                            <tr><th>Ex-Date</th><th className="num">Amount</th></tr>
                          </thead>
                          <tbody>
                            {finQuery.data.corporateActions.dividends.map(d => (
                              <tr key={d.exDate}>
                                <td>{d.exDate}</td>
                                <td className="num">{fmtCurrency(d.amount, d.currency)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </section>
                    <section className="lens-card fin-table-card">
                      <h3>Stock Splits / Bonus Issues</h3>
                      {finQuery.data.corporateActions.splits.length === 0 ? (
                        <p className="fin-muted">No stock splits recorded in window.</p>
                      ) : (
                        <table className="fin-table mono">
                          <thead>
                            <tr><th>Date</th><th className="num">Ratio</th></tr>
                          </thead>
                          <tbody>
                            {finQuery.data.corporateActions.splits.map(s => (
                              <tr key={s.executionDate}>
                                <td>{s.executionDate}</td>
                                <td className="num">{s.splitTo} : {s.splitFrom}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </section>
                  </div>
                </>
              ) : null}
            </div>
          )}

          {/* TAB 3: HOLDERS & OWNERSHIP */}
          {tab === "holders" && (
            <div className="fin-stack">
              {dd.holders ? (
                <>
                  <section className="lens-card fin-table-card">
                    <div className="fin-panel-head">
                      <div className="fin-panel-title">
                        <Users size={16} />
                        <h3>Major Holders Breakdown</h3>
                      </div>
                      <small>Source: Yahoo Finance (.raw verified numeric fields)</small>
                    </div>
                    <div className="fin-kv-grid mono">
                      <div><span>Insiders / Promoters</span><strong>{dd.holders.insiderPercentHeld !== null ? `${dd.holders.insiderPercentHeld}%` : "—"}</strong></div>
                      <div><span>Institutions (% Shares)</span><strong>{dd.holders.institutionsPercentHeld !== null ? `${dd.holders.institutionsPercentHeld}%` : "—"}</strong></div>
                      <div><span>Institutions (% Float)</span><strong>{dd.holders.institutionsFloatPercentHeld !== null ? `${dd.holders.institutionsFloatPercentHeld}%` : "—"}</strong></div>
                      <div><span>Institution Count</span><strong>{dd.holders.institutionsCount?.toLocaleString() ?? "—"}</strong></div>
                    </div>
                  </section>

                  <div className="fin-two-col">
                    <section className="lens-card fin-table-card">
                      <h3>Top Insider Holders</h3>
                      {dd.holders.insiderHolders.length === 0 ? (
                        <p className="fin-muted">No individual insider holder rows reported.</p>
                      ) : (
                        <div className="fin-table-wrap">
                          <table className="fin-table">
                            <thead>
                              <tr><th>Name</th><th>Relation</th><th className="num">Direct Shares</th></tr>
                            </thead>
                            <tbody>
                              {dd.holders.insiderHolders.map((h, i) => (
                                <tr key={`${h.name}-${i}`}>
                                  <td><strong>{h.name}</strong></td>
                                  <td className="fin-muted">{h.relation}</td>
                                  <td className="num mono">{h.positionDirect?.toLocaleString() ?? "—"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>

                    <section className="lens-card fin-table-card">
                      <h3>Recent Insider Transactions</h3>
                      {dd.holders.insiderTransactions.length === 0 ? (
                        <p className="fin-muted">No recent insider transactions reported.</p>
                      ) : (
                        <div className="fin-table-wrap">
                          <table className="fin-table">
                            <thead>
                              <tr><th>Filer</th><th>Activity</th><th className="num">Shares</th><th>Date</th></tr>
                            </thead>
                            <tbody>
                              {dd.holders.insiderTransactions.map((t, i) => (
                                <tr key={`${t.filerName}-${i}`}>
                                  <td><strong>{t.filerName}</strong></td>
                                  <td className="fin-muted">{t.transactionText}</td>
                                  <td className="num mono">{t.shares?.toLocaleString() ?? "—"}</td>
                                  <td className="mono">{t.startDate ?? "—"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>
                  </div>
                </>
              ) : (
                <div className="lens-card fin-empty-box">
                  Ownership data is unavailable for this symbol.
                </div>
              )}
            </div>
          )}

          {/* TAB 4: EARNINGS & FILINGS */}
          {tab === "filings" && (
            <div className="fin-stack">
              {filingsQuery.isLoading ? (
                <div className="lens-card fin-empty-box">
                  Resolving Quartr earnings events, transcripts, slides, and regulatory filings…
                </div>
              ) : filingsQuery.data ? (
                <>
                  {filingsQuery.data.fallbackNotice && (
                    <div className="fin-notice-amber">
                      {filingsQuery.data.fallbackNotice}
                    </div>
                  )}

                  {filingsQuery.data.events.length > 0 && (
                    <section className="lens-card fin-table-card">
                      <div className="fin-panel-head">
                        <h3>Quartr Earnings Calls &amp; Presentations</h3>
                        <small>Company ID: {filingsQuery.data.quartrCompanyId}</small>
                      </div>
                      <div className="fin-stack">
                        {filingsQuery.data.events.map(ev => (
                          <div key={ev.eventId} className="fin-event-row">
                            <div>
                              <strong>{ev.title}</strong>
                              <small className="mono">
                                {ev.date} {ev.fiscalPeriod ? `· ${ev.fiscalPeriod}` : ""}
                              </small>
                              {ev.transcriptExcerpt && (
                                <p className="fin-summary-text">{ev.transcriptExcerpt}</p>
                              )}
                              {ev.chapters.length > 0 && (
                                <div className="fin-chip-row">
                                  {ev.chapters.map((ch, idx) => (
                                    <span key={idx} className="fin-cite-pill">{ch.title}</span>
                                  ))}
                                </div>
                              )}
                            </div>
                            <div className="fin-head-actions">
                              {ev.slidesUrl && (
                                <a href={ev.slidesUrl} target="_blank" rel="noreferrer" className="lens-btn fin-btn-sm">
                                  Slides <ArrowUpRight size={12} />
                                </a>
                              )}
                              {ev.reportUrl && (
                                <a href={ev.reportUrl} target="_blank" rel="noreferrer" className="lens-btn fin-btn-sm">
                                  Report <ArrowUpRight size={12} />
                                </a>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  <div className="fin-two-col">
                    <section className="lens-card fin-table-card">
                      <div className="fin-panel-head">
                        <div className="fin-panel-title">
                          <FileText size={16} />
                          <h3>Regulatory &amp; SEC Filings</h3>
                        </div>
                        <small>{filingsQuery.data.filings.length} filings</small>
                      </div>
                      {filingsQuery.data.filings.length === 0 ? (
                        <p className="fin-muted">
                          No SEC filings indexed for this non-US listing. Check NSE/BSE corporate announcements or analyze US tickers (AAPL, MSFT, NVDA) for full live SEC EDGAR 10-K/10-Q/8-K links.
                        </p>
                      ) : (
                        <div className="fin-table-wrap">
                          <table className="fin-table">
                            <thead>
                              <tr><th>Form</th><th>Title</th><th>Date</th><th className="num">Link</th></tr>
                            </thead>
                            <tbody>
                              {filingsQuery.data.filings.map((f, idx) => (
                                <tr key={`${f.type}-${f.date}-${idx}`}>
                                  <td><span className="fin-market-tag mono">{f.type}</span></td>
                                  <td>{f.title}</td>
                                  <td className="mono">{f.date}</td>
                                  <td className="num">
                                    {f.edgarUrl ? (
                                      <a href={f.edgarUrl} target="_blank" rel="noreferrer" className="fin-link-btn">
                                        Open <ExternalLink size={12} />
                                      </a>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>

                    <section className="lens-card fin-table-card">
                      <h3>Significant Developments &amp; Catalysts</h3>
                      {filingsQuery.data.developments.length === 0 ? (
                        <p className="fin-muted">No recent significant developments reported.</p>
                      ) : (
                        <ul className="fin-signal-list">
                          {filingsQuery.data.developments.map((d, idx) => (
                            <li key={idx}>
                              <span className="mono fin-muted">{d.date}</span> — {d.headline}
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  </div>
                </>
              ) : null}
            </div>
          )}

          {/* TAB 5: AI ANALYST BRIEF */}
          {tab === "copilot" && <LiveCopilotPanel activeSymbol={q.symbol} />}
        </>
      )}
    </div>
  );
}
