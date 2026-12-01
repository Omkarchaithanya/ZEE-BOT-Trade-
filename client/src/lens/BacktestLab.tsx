import { useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { INSTRUMENTS } from "@shared/lensMarket";
import { HISTORY_LIMITS } from "@shared/lensLimits";
import { STRATEGIES, type StrategyId } from "@shared/lensStrategy";
import type {
  BacktestInput,
  BacktestPeriod,
  BacktestResult,
} from "../../../server/lens/backtest";
import "./backtest.css";
import RobustnessLab from "./RobustnessLab";

const money = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);
const pct = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
const date = (ts: number) =>
  new Date(ts).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const equities = INSTRUMENTS.filter(i => i.kind === "equity");
type Dataset = BacktestInput["dataset"];

function EquityChart({ period }: { period: BacktestPeriod }) {
  const values = [period.initialCapital, ...period.equity.map(p => p.value)];
  const min = Math.min(...values),
    max = Math.max(...values),
    span = max - min || 1;
  const points = values
    .map(
      (value, i) =>
        `${16 + (i / (values.length - 1)) * 608},${150 - ((value - min) / span) * 126}`
    )
    .join(" ");
  const zeroY = 150 - ((period.initialCapital - min) / span) * 126;
  return (
    <div className="bt-chart">
      <svg
        viewBox="0 0 640 180"
        role="img"
        aria-label={`${period.label} net liquidation equity from ${money(period.initialCapital)} to ${money(period.finalEquity)}`}
      >
        <line
          x1="16"
          x2="624"
          y1={zeroY}
          y2={zeroY}
          stroke="#41465b"
          strokeDasharray="5 5"
        />
        <polyline
          fill="none"
          stroke="#bbaaff"
          strokeWidth="2.5"
          points={points}
        />
        <text x="16" y="174" fill="#9ba3ba" fontSize="11">
          START
        </text>
        <text x="624" y="174" textAnchor="end" fill="#9ba3ba" fontSize="11">
          END
        </text>
      </svg>
      <div className="bt-chart-range">
        <span>{money(min)}</span>
        <span>Net liquidation equity · not intrabar</span>
        <span>{money(max)}</span>
      </div>
    </div>
  );
}

function Period({
  period,
  featured = false,
}: {
  period: BacktestPeriod;
  featured?: boolean;
}) {
  return (
    <section className={`lens-card bt-period ${featured ? "bt-featured" : ""}`}>
      <div className="bt-period-heading">
        <h3>{period.label}</h3>
        <span className="lens-chip">{period.bars} bars</span>
      </div>
      <p className="lens-note">
        {date(period.start)} → {date(period.end)} · IST
      </p>
      <div className="bt-metrics">
        <div>
          <span>Net return</span>
          <strong
            className={period.returnPct >= 0 ? "bt-positive" : "bt-negative"}
          >
            {pct(period.returnPct)}
          </strong>
        </div>
        <div>
          <span>Max drawdown</span>
          <strong>{period.maxDrawdownPct.toFixed(2)}%</strong>
        </div>
        <div>
          <span>Closed trades</span>
          <strong>{period.tradeCount}</strong>
        </div>
        <div>
          <span>Buy & hold proxy, same costs</span>
          <strong>{pct(period.baselineReturnPct)}</strong>
        </div>
      </div>
      <EquityChart period={period} />
      <p className="lens-note">
        Final equity {money(period.finalEquity)} · Fees{" "}
        {money(period.totalFees)} · Win rate{" "}
        {period.winRatePct === null
          ? "N/A (no trades)"
          : `${period.winRatePct.toFixed(1)}%`}{" "}
        · Skipped fills {period.skippedFills}
      </p>
      <details className="bt-trades">
        <summary>Inspect hypothetical fills ({period.tradeCount})</summary>
        {period.trades.length === 0 ? (
          <p className="lens-note">
            No completed trades in this period. A no-signal result is valid.
          </p>
        ) : (
          <div className="bt-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Entry / exit (IST)</th>
                  <th>Shares</th>
                  <th>Fill prices</th>
                  <th>Net P&L</th>
                  <th>Exit convention</th>
                </tr>
              </thead>
              <tbody>
                {period.trades.map((trade, i) => (
                  <tr key={`${trade.entryAt}-${i}`}>
                    <td>
                      {date(trade.entryAt)}
                      <br />
                      {date(trade.exitAt)}
                    </td>
                    <td>{trade.quantity}</td>
                    <td>
                      {trade.entryPrice.toFixed(4)}
                      <br />
                      {trade.exitPrice.toFixed(4)}
                    </td>
                    <td>{money(trade.pnl)}</td>
                    <td>
                      {trade.exitReason === "end-of-period-liquidation"
                        ? "Forced final-close liquidation"
                        : "Signal → next supplied open"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </section>
  );
}

export default function BacktestLab() {
  const [strategy, setStrategy] = useState<StrategyId>("trend");
  const [csv, setCsv] = useState("");
  const [filename, setFilename] = useState("");
  const [symbol, setSymbol] = useState("");
  const [interval, setInterval] = useState<Dataset["interval"] | "">("");
  const [adjustment, setAdjustment] = useState<Dataset["adjustment"] | "">("");
  const [provider, setProvider] = useState("");
  const [datasetVersion, setDatasetVersion] = useState("");
  const [attested, setAttested] = useState(false);
  const [feeBps, setFeeBps] = useState("10");
  const [slippageBps, setSlippageBps] = useState("5");
  const [error, setError] = useState("");
  const [robustnessRevision, setRobustnessRevision] = useState(0);
  const readVersion = useRef(0);
  const mutation = trpc.lens.backtest.useMutation();
  const result: BacktestResult | undefined = mutation.data;
  const invalidCosts = [feeBps, slippageBps].some(
    v =>
      !v.trim() ||
      !Number.isFinite(Number(v)) ||
      Number(v) < 0 ||
      Number(v) > HISTORY_LIMITS.maxCostBps
  );
  const invalidate = () => {
    mutation.reset();
    setError("");
    setAttested(false);
    setRobustnessRevision(value => value + 1);
  };
  async function loadFile(file?: File) {
    const version = ++readVersion.current;
    invalidate();
    setCsv("");
    setFilename("");
    if (!file) return;
    if (file.size > HISTORY_LIMITS.csvBytes) {
      setError("Choose a CSV no larger than 2 MB.");
      return;
    }
    try {
      const text = await file.text();
      if (version !== readVersion.current) return;
      setCsv(text);
      setFilename(file.name);
    } catch {
      if (version === readVersion.current)
        setError("The file could not be read. Please select it again.");
    }
  }
  return (
    <div className="bt-lab">
      <div className="bt-banner">
        <span className="lens-chip">HISTORICAL SANDBOX</span>
        <p>Test a rule. Not a prediction.</p>
        <span className="lens-note">
          Private CSV is sent to this app’s server only when you run. Never
          connected to live quotes or orders.
        </span>
      </div>
      <section className="lens-card bt-config">
        <div className="lens-section-title">01 / Define your experiment</div>
        <div className="bt-rule-options">
          {STRATEGIES.map(s => (
            <button
              key={s.id}
              type="button"
              disabled={mutation.isPending}
              aria-pressed={strategy === s.id}
              className={`bt-rule ${strategy === s.id ? "selected" : ""}`}
              onClick={() => {
                setStrategy(s.id);
                invalidate();
              }}
            >
              <strong>{s.name}</strong>
              <span>{s.caption}</span>
            </button>
          ))}
        </div>
        <p className="lens-note">
          {STRATEGIES.find(s => s.id === strategy)?.description} Long-only. Rule
          parameters are locked. LLP is undefined and disabled.
        </p>
        <div className="bt-config-grid">
          <div className="bt-upload">
            <label htmlFor="bt-csv">Your historical OHLCV file</label>
            <input
              id="bt-csv"
              type="file"
              accept=".csv,text/csv"
              disabled={mutation.isPending}
              onChange={e => void loadFile(e.target.files?.[0])}
            />
            <span className="lens-note">
              One NSE cash equity · completed candles · 60–20,000 rows · max 2
              MB
            </span>
            {filename && <p className="lens-note">{filename}</p>}
            <div className="bt-metadata">
              <label htmlFor="bt-symbol">
                NSE cash symbol
                <select
                  id="bt-symbol"
                  value={symbol}
                  disabled={mutation.isPending}
                  onChange={e => {
                    setSymbol(e.target.value);
                    invalidate();
                  }}
                >
                  <option value="">Select equity</option>
                  {equities.map(i => (
                    <option key={i.symbol} value={i.symbol}>
                      {i.symbol} · {i.name}
                    </option>
                  ))}
                </select>
              </label>
              <label htmlFor="bt-interval">
                Declared bar interval
                <select
                  id="bt-interval"
                  value={interval}
                  disabled={mutation.isPending}
                  onChange={e => {
                    setInterval(e.target.value as Dataset["interval"]);
                    invalidate();
                  }}
                >
                  <option value="">Select interval</option>
                  {["1m", "5m", "15m", "30m", "60m", "1d"].map(v => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label htmlFor="bt-adjustment">
                Declared adjustment basis
                <select
                  id="bt-adjustment"
                  value={adjustment}
                  disabled={mutation.isPending}
                  onChange={e => {
                    setAdjustment(e.target.value as Dataset["adjustment"]);
                    invalidate();
                  }}
                >
                  <option value="">Select basis</option>
                  <option value="unadjusted">Unadjusted</option>
                  <option value="split-adjusted">Split-adjusted</option>
                  <option value="split-and-dividend-adjusted">
                    Split & dividend-adjusted (provider basis)
                  </option>
                </select>
              </label>
              <label htmlFor="bt-provider">
                Human provider / source label
                <input
                  id="bt-provider"
                  value={provider}
                  maxLength={120}
                  disabled={mutation.isPending}
                  onChange={e => {
                    setProvider(e.target.value);
                    invalidate();
                  }}
                />
              </label>
              <label htmlFor="bt-version">
                Dataset version / export label
                <input
                  id="bt-version"
                  value={datasetVersion}
                  maxLength={120}
                  disabled={mutation.isPending}
                  onChange={e => {
                    setDatasetVersion(e.target.value);
                    invalidate();
                  }}
                />
              </label>
            </div>
          </div>
          <div className="bt-costs">
            <span className="bt-field-label">Cost assumptions · per side</span>
            <div className="bt-preset-row">
              {[
                { name: "Illustrative", fee: "10", slip: "5" },
                { name: "Stress", fee: "25", slip: "20" },
                { name: "Zero (optimistic)", fee: "0", slip: "0" },
              ].map(p => (
                <button
                  type="button"
                  className="lens-btn"
                  disabled={mutation.isPending}
                  key={p.name}
                  onClick={() => {
                    setFeeBps(p.fee);
                    setSlippageBps(p.slip);
                    invalidate();
                  }}
                >
                  {p.name}
                </button>
              ))}
            </div>
            <div className="bt-cost-inputs">
              <label htmlFor="bt-fee">
                All-in fees (bps)
                <input
                  id="bt-fee"
                  type="number"
                  min="0"
                  max="500"
                  step="0.1"
                  value={feeBps}
                  disabled={mutation.isPending}
                  onChange={e => {
                    setFeeBps(e.target.value);
                    invalidate();
                  }}
                />
              </label>
              <label htmlFor="bt-slip">
                Slippage (bps)
                <input
                  id="bt-slip"
                  type="number"
                  min="0"
                  max="500"
                  step="0.1"
                  value={slippageBps}
                  disabled={mutation.isPending}
                  onChange={e => {
                    setSlippageBps(e.target.value);
                    invalidate();
                  }}
                />
              </label>
            </div>
            <span className="lens-note">
              1 bp = 0.01%. Applied on entry and exit. Presets are scenarios,
              not verified broker or statutory rates.
            </span>
          </div>
        </div>
        <details className="bt-format">
          <summary>CSV format & evaluation contract</summary>
          <code>timestamp,open,high,low,close,volume</code>
          <p className="lens-note">
            Exact header; unquoted decimal fields; integer volume (zero
            allowed). Timestamps must be strictly ascending ISO date-times with
            explicit Z or ±HH:MM, or 13-digit epoch milliseconds (1990–2100). No
            duplicate rows, blank cells, timezone guessing or interpolation.
            Prices must be positive with valid OHLC bounds. Use one interval and
            consistently adjusted data.
          </p>
          <p className="lens-note">
            Earlier 70% / later 30% split. Indicators warm up using earlier
            history, but each period starts flat with ₹100,000 and whole shares.
            Completed-close signals fill at the next supplied open, never the
            same close. This is the next supplied bar, not a verified next
            official exchange event. Whole-bar volume is used ex post to cancel
            zero-volume opening orders; positive volume does not prove liquidity
            at the open. Final positions are forcibly liquidated at the last
            close, including costs.
          </p>
        </details>
        <label className="bt-attestation" htmlFor="bt-attested">
          <input
            id="bt-attested"
            type="checkbox"
            checked={attested}
            disabled={!csv || mutation.isPending}
            onChange={e => {
              mutation.reset();
              setError("");
              setRobustnessRevision(value => value + 1);
              setAttested(e.target.checked);
            }}
          />
          I attest that this is authorized real, timestamped historical OHLCV
          for the selected NSE cash symbol, with completed bars and the declared
          interval and adjustment basis—not generated or synthetic data.
        </label>
        <p className="lens-note">
          Owner declaration only: the app checks CSV structure, not provenance
          or the accuracy of these declarations. Re-attest after changing any
          input.
        </p>
        <div className="bt-run-row">
          <button
            type="button"
            className="lens-btn primary"
            disabled={
              !csv ||
              !attested ||
              !symbol ||
              !interval ||
              !adjustment ||
              provider.trim().length < 2 ||
              datasetVersion.trim().length < 2 ||
              invalidCosts ||
              mutation.isPending
            }
            onClick={() => {
              if (!attested || !interval || !adjustment) return;
              setError("");
              mutation.mutate({
                dataset: {
                  symbol,
                  interval,
                  adjustment,
                  provider,
                  datasetVersion,
                  ownerAttested: true,
                },
                csv,
                strategy,
                feeBps: Number(feeBps),
                slippageBps: Number(slippageBps),
                holdoutPct: HISTORY_LIMITS.defaultHoldoutPct,
              });
            }}
          >
            {mutation.isPending
              ? "Evaluating fixed rules…"
              : "Run historical test"}
          </button>
          <span className="lens-note">
            No parameter search, model training or deployment. Never updates
            live scores.
          </span>
        </div>
        {invalidCosts && (
          <p className="bt-error" role="alert">
            Both costs must be numbers from 0 to 500 bps.
          </p>
        )}
        {(error || mutation.error) && (
          <p className="bt-error" role="alert">
            {error || mutation.error?.message}
          </p>
        )}
      </section>
      {result ? (
        <div aria-live="polite">
          <div className="bt-results-heading">
            <div className="lens-section-title">
              02 / Imported historical simulation
            </div>
            <span className="lens-chip">{result.rowCount} validated rows</span>
          </div>
          <section className="lens-card bt-case">
            <h3>Owner-attested dataset · isolated research case</h3>
            <p className="lens-note">
              {result.researchCase.dataset.symbol} ·{" "}
              {result.researchCase.dataset.interval} ·{" "}
              {result.researchCase.dataset.adjustment} · Source:{" "}
              {result.researchCase.dataset.provider} · Version:{" "}
              {result.researchCase.dataset.datasetVersion}
            </p>
            <p className="lens-note">{result.researchCase.provenance}</p>
            <p className="lens-note">
              Dataset SHA-256 <code>{result.researchCase.datasetSha256}</code>
              <br />
              Case SHA-256 <code>{result.researchCase.caseSha256}</code>
            </p>
            <p className="lens-note">
              {result.researchCase.caseVersion} /{" "}
              {result.researchCase.configVersion} /{" "}
              {result.researchCase.config.rulesetVersion} ·{" "}
              {result.researchCase.config.strategy} ·{" "}
              {result.assumptions.feeBps} fee bps /{" "}
              {result.assumptions.slippageBps} slippage bps per side ·{" "}
              {result.split.holdoutPct}% later split ·{" "}
              {money(result.assumptions.initialCapital)} per segment.{" "}
              {result.researchCase.fingerprintBasis}
            </p>
          </section>
          <p className="lens-note">
            {result.rules} Holdout begins {date(result.split.holdoutStartsAt)}{" "}
            IST. {result.split.developmentBars} earlier bars /{" "}
            {result.split.holdoutBars} later bars. Viewing and selecting rules
            repeatedly can contaminate the holdout.
          </p>
          <div className="bt-periods">
            <Period period={result.development} />
            <Period period={result.holdout} featured />
          </div>
          <section className="lens-card bt-caveats">
            <h3>Read the limits, not just the return</h3>
            <p className="lens-note">
              {result.assumptions.execution} {result.assumptions.sizing}{" "}
              {result.assumptions.ending}
            </p>
            <ul>
              {result.warnings.map(w => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </section>
        </div>
      ) : (
        <section className="lens-card bt-empty">
          <span className="lens-chip">70 / 30 CHRONOLOGICAL SPLIT</span>
          <h3>Earlier history for context. Later history for evaluation.</h3>
          <p className="lens-note">
            Upload authorized real historical CSV and attest to its source.
            You’ll see after-cost return, drawdown, a same-period buy-and-hold
            baseline and every hypothetical fill. No historical result
            establishes future profitability.
          </p>
        </section>
      )}
      <RobustnessLab
        key={robustnessRevision}
        input={
          csv &&
          attested &&
          symbol &&
          (interval === "1m" || interval === "5m") &&
          adjustment === "unadjusted" &&
          provider.trim().length >= 2 &&
          datasetVersion.trim().length >= 2
            ? {
                csv,
                strategy,
                dataset: {
                  symbol,
                  interval,
                  adjustment,
                  provider,
                  datasetVersion,
                  ownerAttested: true,
                },
              }
            : null
        }
      />
    </div>
  );
}
