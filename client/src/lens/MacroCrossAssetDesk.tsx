import {
  ArrowLeftRight,
  Coins,
  Globe,
  Landmark,
  Layers,
  RefreshCw,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { trpc } from "@/lib/trpc";

const CURRENCIES = ["USD", "INR", "EUR", "GBP", "JPY", "AUD", "CAD", "SGD"];

export default function MacroCrossAssetDesk() {
  const [fromCur, setFromCur] = useState("USD");
  const [toCur, setToCur] = useState("INR");
  const [amountInput, setAmountInput] = useState("1000");
  const [optSymbolInput, setOptSymbolInput] = useState("AAPL");
  const [activeOptSymbol, setActiveOptSymbol] = useState("AAPL");
  const [optType, setOptType] = useState<"all" | "call" | "put">("all");

  const parsedAmount = Math.max(0.01, Number(amountInput) || 1);

  const macroQuery = trpc.research.macro.useQuery(undefined, {
    staleTime: 3 * 60_000,
  });

  const fxConvQuery = trpc.research.convertCurrency.useQuery(
    { from: fromCur, to: toCur, amount: parsedAmount },
    { staleTime: 60_000 }
  );

  const optionsQuery = trpc.research.optionsChain.useQuery(
    {
      underlying: activeOptSymbol,
      contractType: optType === "all" ? undefined : optType,
    },
    { staleTime: 5 * 60_000 }
  );

  function submitOptionSearch(e: FormEvent) {
    e.preventDefault();
    if (optSymbolInput.trim()) setActiveOptSymbol(optSymbolInput.trim().toUpperCase());
  }

  const macro = macroQuery.data;

  return (
    <div className="fin-stack">
      <div className="desk-notice notice-live">
        <span className="desk-notice-icon">
          <Globe size={17} />
        </span>
        <div>
          <strong>Cross-Asset Macro, Forex, Crypto &amp; Options Desk</strong>
          <span>
            {macro?.source ?? "Loading live Treasury yields, USD/INR forex, crypto snapshots, and commodities…"}
          </span>
        </div>
        <button
          type="button"
          className="lens-btn fin-btn-sm"
          onClick={() => void macroQuery.refetch()}
        >
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {macro?.fallbackNotice && (
        <div className="fin-notice-amber">{macro.fallbackNotice}</div>
      )}

      {/* Row 1: Treasury Yield Curve + Live FX Converter */}
      <div className="fin-two-col">
        <section className="lens-card fin-chart-card">
          <div className="fin-panel-head">
            <div className="fin-panel-title">
              <Landmark size={16} />
              <div>
                <h3>US Treasury Yield Curve</h3>
                <small>Benchmark sovereign rates across maturities</small>
              </div>
            </div>
          </div>

          {macroQuery.isLoading ? (
            <div className="fin-empty-box">Loading live sovereign yields…</div>
          ) : (
            <>
              <div className="fin-kv-grid mono">
                {(macro?.treasuryYields ?? []).map(y => (
                  <div key={y.symbol}>
                    <span>{y.tenor}</span>
                    <strong>{y.yieldPct !== null ? `${y.yieldPct.toFixed(2)}%` : "—"}</strong>
                  </div>
                ))}
              </div>
              <div className="fin-chart-box">
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={macro?.treasuryYields ?? []}>
                    <CartesianGrid stroke="var(--desk-border)" strokeDasharray="3 3" />
                    <XAxis dataKey="tenor" stroke="var(--muted)" fontSize={11} />
                    <YAxis stroke="var(--muted)" fontSize={11} tickFormatter={v => `${v}%`} width={48} />
                    <Tooltip
                      formatter={(v: unknown) => `${Number(v).toFixed(2)}%`}
                      contentStyle={{ background: "var(--desk-card)", border: "1px solid var(--desk-border)", color: "var(--desk-text)", borderRadius: 8, fontSize: 12 }}
                    />
                    <Bar dataKey="yieldPct" fill="var(--accent)" radius={[5, 5, 0, 0]} name="Yield %" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </section>

        {/* Live Currency Converter */}
        <section className="lens-card fin-table-card">
          <div className="fin-panel-head">
            <div className="fin-panel-title">
              <ArrowLeftRight size={16} />
              <div>
                <h3>Live Currency Converter (INR / Global FX)</h3>
                <small>{fxConvQuery.data?.source ?? "Massive / Yahoo Finance FX"}</small>
              </div>
            </div>
          </div>

          <div className="fin-fx-converter">
            <div className="fin-fx-row">
              <input
                type="number"
                min="0.01"
                step="any"
                value={amountInput}
                onChange={e => setAmountInput(e.target.value)}
                aria-label="Amount to convert"
              />
              <select value={fromCur} onChange={e => setFromCur(e.target.value)}>
                {CURRENCIES.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <button
                type="button"
                className="lens-btn fin-btn-sm"
                title="Swap currencies"
                onClick={() => {
                  setFromCur(toCur);
                  setToCur(fromCur);
                }}
              >
                <ArrowLeftRight size={14} />
              </button>
              <select value={toCur} onChange={e => setToCur(e.target.value)}>
                {CURRENCIES.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div className="fin-fx-result mono">
              {fxConvQuery.isLoading ? (
                <span>Fetching live FX rate…</span>
              ) : fxConvQuery.data ? (
                <>
                  <strong>
                    {fxConvQuery.data.amount.toLocaleString()} {fxConvQuery.data.from} ={" "}
                    <span className="positive">
                      {fxConvQuery.data.converted.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{" "}
                      {fxConvQuery.data.to}
                    </span>
                  </strong>
                  <small>
                    Spot Rate: 1 {fxConvQuery.data.from} = {fxConvQuery.data.rate} {fxConvQuery.data.to}
                  </small>
                </>
              ) : (
                <span className="negative">Rate unavailable for selected pair</span>
              )}
            </div>
          </div>

          {/* Live FX Pairs Table */}
          <div className="fin-table-wrap">
            <table className="fin-table">
              <thead>
                <tr><th>FX Pair</th><th className="num">Rate</th><th className="num">1D %</th></tr>
              </thead>
              <tbody className="mono">
                {(macro?.forexPairs ?? []).map(fx => (
                  <tr key={fx.symbol}>
                    <td><strong>{fx.displayName}</strong></td>
                    <td className="num">{fx.price.toFixed(4)}</td>
                    <td className={`num ${fx.change >= 0 ? "positive" : "negative"}`}>
                      {fx.change >= 0 ? "+" : ""}
                      {fx.changePct.toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Row 2: Crypto + Commodities */}
      <div className="fin-two-col">
        <section className="lens-card fin-table-card">
          <div className="fin-panel-head">
            <div className="fin-panel-title">
              <Coins size={16} />
              <h3>Crypto Market Snapshots</h3>
            </div>
            <small>24/7 Spot USD</small>
          </div>
          <div className="fin-table-wrap">
            <table className="fin-table">
              <thead>
                <tr><th>Asset</th><th className="num">Spot Price</th><th className="num">24H %</th><th className="num">Day Range</th></tr>
              </thead>
              <tbody className="mono">
                {(macro?.cryptoSnapshots ?? []).map(c => (
                  <tr key={c.symbol}>
                    <td><strong>{c.displayName}</strong></td>
                    <td className="num">${c.price.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
                    <td className={`num ${c.change >= 0 ? "positive" : "negative"}`}>
                      {c.change >= 0 ? "+" : ""}
                      {c.changePct.toFixed(2)}%
                    </td>
                    <td className="num fin-muted">
                      {c.dayLow && c.dayHigh ? `$${c.dayLow.toLocaleString()} – $${c.dayHigh.toLocaleString()}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lens-card fin-table-card">
          <div className="fin-panel-head">
            <h3>Commodities &amp; Dollar Index</h3>
            <small>Live Futures &amp; DXY</small>
          </div>
          <div className="fin-table-wrap">
            <table className="fin-table">
              <thead>
                <tr><th>Instrument</th><th className="num">Last</th><th className="num">1D %</th></tr>
              </thead>
              <tbody className="mono">
                {(macro?.commodities ?? []).map(c => (
                  <tr key={c.symbol}>
                    <td><strong>{c.displayName}</strong></td>
                    <td className="num">{c.price.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
                    <td className={`num ${c.change >= 0 ? "positive" : "negative"}`}>
                      {c.change >= 0 ? "+" : ""}
                      {c.changePct.toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Row 3: Options Contract Explorer */}
      <section className="lens-card fin-table-card">
        <div className="fin-panel-head">
          <div className="fin-panel-title">
            <Layers size={16} />
            <div>
              <h3>US Options Chain Explorer</h3>
              <small>
                Underlying: {optionsQuery.data?.underlying ?? activeOptSymbol}
                {optionsQuery.data?.spotPrice ? ` · Live Spot $${optionsQuery.data.spotPrice.toFixed(2)}` : ""}
              </small>
            </div>
          </div>

          <form className="fin-filter-group" onSubmit={submitOptionSearch}>
            <input
              type="text"
              value={optSymbolInput}
              onChange={e => setOptSymbolInput(e.target.value)}
              placeholder="Ticker (e.g. AAPL, NVDA)"
              style={{ width: 130 }}
            />
            <select value={optType} onChange={e => setOptType(e.target.value as typeof optType)}>
              <option value="all">Calls &amp; Puts</option>
              <option value="call">Calls Only</option>
              <option value="put">Puts Only</option>
            </select>
            <button type="submit" className="lens-btn primary fin-btn-sm">
              Inspect
            </button>
          </form>
        </div>

        {optionsQuery.data?.notice && (
          <div className="fin-notice-amber">{optionsQuery.data.notice}</div>
        )}

        {optionsQuery.data && optionsQuery.data.contracts.length > 0 && (
          <div className="fin-table-wrap">
            <table className="fin-table mono">
              <thead>
                <tr><th>Contract</th><th>Type</th><th className="num">Strike</th><th>Expiration</th><th>Style</th></tr>
              </thead>
              <tbody>
                {optionsQuery.data.contracts.map(c => (
                  <tr key={c.ticker}>
                    <td>{c.ticker}</td>
                    <td className={c.contractType === "call" ? "positive" : "negative"}>
                      {c.contractType.toUpperCase()}
                    </td>
                    <td className="num">${c.strikePrice.toFixed(2)}</td>
                    <td>{c.expirationDate}</td>
                    <td className="fin-muted">{c.exerciseStyle ?? "american"}</td>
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
