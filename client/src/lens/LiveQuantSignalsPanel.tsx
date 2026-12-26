import { ArrowUpRight, Sparkles } from "lucide-react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";

export function LiveQuantSignalsPanel() {
  const [, setLocation] = useLocation();
  const signalsQuery = trpc.research.liveSignals.useQuery(undefined, {
    staleTime: 3 * 60_000,
  });

  return (
    <section className="lens-card fin-table-card" style={{ marginTop: 18 }}>
      <div className="fin-panel-head">
        <div className="fin-panel-title">
          <span className="fin-icon-tile">
            <Sparkles size={15} />
          </span>
          <div>
            <h3>Live NSE Deterministic Quant Signals (Yahoo Finance)</h3>
            <small>
              Real-time EMA 9/21/50/200, RSI(14), MACD &amp; Pivot evaluation — works immediately without an Upstox token
            </small>
          </div>
        </div>
        <span className="fin-badge fin-badge-safe">HYPOTHETICAL · NO AUTO-ROUTING</span>
      </div>

      {signalsQuery.isLoading ? (
        <div className="fin-empty-box">Computing live NSE technical signals…</div>
      ) : !signalsQuery.data || signalsQuery.data.length === 0 ? (
        <div className="fin-empty-box">No live signals available right now.</div>
      ) : (
        <div className="fin-table-wrap">
          <table className="fin-table">
            <thead>
              <tr>
                <th>NSE Stock</th>
                <th className="num">Price (₹)</th>
                <th className="num">1D %</th>
                <th className="num">RSI(14)</th>
                <th>MACD</th>
                <th>Suggested Rule</th>
                <th className="num">Bias</th>
                <th className="num">S1 / R1</th>
                <th className="num">Inspect</th>
              </tr>
            </thead>
            <tbody>
              {signalsQuery.data.map(row => (
                <tr
                  key={row.symbol}
                  onClick={() => setLocation(`/analyze/${encodeURIComponent(row.symbol)}`)}
                >
                  <td>
                    <strong>{row.symbol.replace(".NS", "")}</strong>
                    <small className="fin-subtext">{row.displayName}</small>
                  </td>
                  <td className="num mono">₹{row.price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                  <td className={`num mono ${row.changePct >= 0 ? "positive" : "negative"}`}>
                    {row.changePct >= 0 ? "+" : ""}
                    {row.changePct.toFixed(2)}%
                  </td>
                  <td className="num mono">{row.rsi14 ?? "—"}</td>
                  <td className={`mono ${row.macdCrossover === "bullish" ? "positive" : row.macdCrossover === "bearish" ? "negative" : "fin-muted"}`}>
                    {row.macdCrossover}
                  </td>
                  <td>
                    <span className="fin-market-tag mono">{row.suggestedRule.toUpperCase()}</span>
                  </td>
                  <td className="num">
                    <span className={`fin-bias-badge is-${row.bias}`}>
                      {row.bias.toUpperCase()} ({row.biasScore > 0 ? "+" : ""}
                      {row.biasScore})
                    </span>
                  </td>
                  <td className="num mono fin-muted">
                    {row.support ?? "—"} / {row.resistance ?? "—"}
                  </td>
                  <td className="num">
                    <button
                      type="button"
                      className="fin-link-btn"
                      onClick={e => {
                        e.stopPropagation();
                        setLocation(`/analyze/${encodeURIComponent(row.symbol)}`);
                      }}
                    >
                      Analyze <ArrowUpRight size={12} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
