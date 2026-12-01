import {
  Activity,
  ArrowUpRight,
  Clock3,
  Database,
  Layers3,
  LockKeyhole,
  ShieldCheck,
} from "lucide-react";
import { Link } from "wouter";
import {
  INSTRUMENTS,
  isRegularMarketWindow,
  type Instrument,
  type MarketState,
} from "@shared/lensMarket";
import type { EvidenceSummary } from "@shared/lensEvidence";
import { FEATURE_MAX_AFTER_CLOSE_MS } from "@shared/lensEvidence";
import { SOURCE_CATALOG } from "@shared/lensSources";
import type { Signal, StrategyId } from "@shared/lensStrategy";
import MacroContext from "./MacroContext";
import { SignalLab } from "./SignalLab";
import { FeedBadge } from "./Shell";
import { decimal, money, price, shares, stateName } from "./format";
import "./intelligence.css";

const preciseTime = new Intl.DateTimeFormat("en-IN", {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
  hour12: false,
  timeZone: "Asia/Kolkata",
});
const timestamp = (value: number | null | undefined) =>
  value != null && Number.isFinite(value)
    ? `${preciseTime.format(value)} IST`
    : "Not verified";
const number = (value: number | null | undefined, suffix = "") =>
  value != null && Number.isFinite(value)
    ? `${decimal.format(value)}${suffix}`
    : "—";

function Reading({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="intel-reading">
      <dt>{label}</dt>
      <dd>{value}</dd>
      {note && <small>{note}</small>}
    </div>
  );
}

export default function IntelligenceDesk({
  instrument,
  select,
  state,
  detail,
  evidence,
  serverNow,
  signalValidUntil,
  ownerId,
  signedIn,
  signIn,
  openSetup,
}: {
  instrument: Instrument;
  select: (symbol: string) => void;
  state: MarketState;
  detail: string;
  evidence?: EvidenceSummary;
  serverNow: number;
  signalValidUntil: number | null;
  ownerId?: number;
  signedIn: boolean;
  signIn: () => void;
  openSetup: () => void;
}) {
  // Defense in depth: never hand retained evidence to a numeric renderer.
  const live =
    state === "live" &&
    evidence?.state === "live" &&
    evidence.symbol === instrument.symbol &&
    evidence.validUntil !== null &&
    serverNow < evidence.validUntil &&
    isRegularMarketWindow(instrument, serverNow);
  const current = live ? evidence : undefined;
  const candleFresh = Boolean(
    current?.features &&
      signalValidUntil !== null &&
      serverNow < signalValidUntil &&
      current.features.confirmedAt <= serverNow &&
      serverNow < current.features.closeAt + FEATURE_MAX_AFTER_CLOSE_MS
  );
  const features = candleFresh ? current?.features : undefined;
  const book = current?.book;
  const trade = current?.trade;
  const applicable = instrument.kind === "index" ? 1 : 6;
  const qualified = current
    ? instrument.kind === "index"
      ? Number(current.trade !== null)
      : [
          current.trade !== null,
          current.cumulativeVolume !== null,
          book != null,
          features != null,
          features != null &&
            features.ema9 !== null &&
            features.ema21 !== null &&
            features.rsi14 !== null &&
            features.atr14 !== null,
          features?.relativeVolume20 != null,
        ].filter(Boolean).length
    : 0;
  const signals = current?.signals
    ? (Object.fromEntries(
        Object.entries(current.signals).map(([id, signal]) => [
          id,
          candleFresh
            ? signal
            : signal.status === "warming"
              ? { ...signal, asOf: null }
              : {
                  strategy: id,
                  status: "unavailable",
                  rule: "Fresh confirmed candle required",
                  reason:
                    "The candle evidence is missing or expired; retained rule outputs are withheld.",
                  asOf: null,
                },
        ])
      ) as Record<StrategyId, Signal>)
    : undefined;
  const abstentions = [
    ...(!live
      ? [detail || "Fresh, owner-authorized NSE evidence is not available."]
      : []),
    ...(!candleFresh
      ? [
          "No fresh stream-qualified candle is available for technical studies or strategy signals.",
        ]
      : []),
    ...(instrument.kind === "index"
      ? [
          "Index feed has no tradable share volume or displayed equity order book; only its price group is applicable.",
        ]
      : [
          ...(!book ? ["Displayed bid/ask depth is not verified."] : []),
          ...(current?.cumulativeVolume == null
            ? ["No valid broker-reported cumulative volume field is available."]
            : []),
        ]),
    "No qualified outcome labels or held-out calibration: a win probability cannot be estimated.",
    "News, sentiment and on-chain feeds are not connected. Official release headlines are available on request but do not affect the rules.",
  ];
  return (
    <div className="intelligence-desk">
      <section
        className="lens-card intel-context"
        aria-label="Selected intelligence instrument"
      >
        <span className="section-icon">
          <Activity size={20} />
        </span>
        <div className="intel-context-name">
          <strong>{instrument.symbol}</strong>
          <p>
            {instrument.name} · NSE ·{" "}
            {instrument.kind === "index" ? "Index points" : "INR / shares"}
          </p>
        </div>
        <label className="sr-only" htmlFor="intelligence-symbol">
          Intelligence instrument
        </label>
        <select
          id="intelligence-symbol"
          className="lens-select"
          value={instrument.symbol}
          onChange={event => select(event.target.value)}
        >
          {INSTRUMENTS.map(item => (
            <option key={item.symbol} value={item.symbol}>
              {item.symbol}
            </option>
          ))}
        </select>
        <FeedBadge state={live ? "live" : state === "live" ? "stale" : state} />
      </section>

      <section
        className={`lens-card intel-verdict ${live ? "qualified" : "withheld"}`}
        aria-labelledby="intel-verdict-heading"
      >
        <div className="intel-verdict-copy">
          <div className="eyebrow">EVIDENCE BEFORE INFERENCE</div>
          <h2 id="intel-verdict-heading">
            {live
              ? "Verified inputs. No promised outcome."
              : "Abstaining until evidence qualifies."}
          </h2>
          <p>
            {live
              ? "Only current, verified observations are shown. Deterministic rules are not forecasts, execution guarantees or a recommendation."
              : "No delayed, historical or simulated market values appear here. Access, session and freshness checks must all pass."}
          </p>
        </div>
        <div className="intel-coverage">
          <span className="eyebrow">EVIDENCE COVERAGE</span>
          <strong>
            {qualified}
            <span> / {applicable}</span>
          </strong>
          <small>applicable input groups · not confidence</small>
          <div className="intel-coverage-segments" aria-hidden="true">
            {Array.from({ length: applicable }, (_, i) => (
              <i key={i} className={i < qualified ? "filled" : ""} />
            ))}
          </div>
        </div>
        <div className="intel-probability">
          <LockKeyhole size={16} />
          <strong>Win probability unavailable</strong>
          <p>
            No qualified labels or calibrated model. Coverage is not a success
            rate.
          </p>
        </div>
        <p className="intel-coverage-definition">
          {instrument.kind === "index"
            ? "Applicable group: verified index price only. Equity volume, book and studies are not applicable."
            : "Six groups: qualified trade · provider-reported session volume · displayed book · completed close · complete EMA / RSI / ATR set · relative minute volume. Candle-dependent groups expire independently of quotes."}
        </p>
      </section>

      <div className="intel-two-column">
        <section
          className="lens-card intel-panel"
          aria-labelledby="intel-observation-heading"
        >
          <div className="intel-panel-heading">
            <span className="section-icon">
              <Database size={17} />
            </span>
            <div>
              <h2 id="intel-observation-heading">Verified observations</h2>
              <p>{current?.source ?? "NSE / Upstox V3"} · no fallback values</p>
            </div>
          </div>
          <dl className="intel-readings">
            <Reading
              label={
                instrument.kind === "index"
                  ? "Index value"
                  : "Last traded price"
              }
              value={
                current?.price == null
                  ? "—"
                  : instrument.kind === "index"
                    ? price(current.price)
                    : money(current.price)
              }
              note={
                instrument.kind === "index"
                  ? "Index points, not an executable share price"
                  : "INR · verified last trade"
              }
            />
            <Reading
              label="Cumulative traded volume"
              value={
                instrument.kind === "index"
                  ? "Not applicable"
                  : shares(current?.cumulativeVolume)
              }
              note="Provider count as supplied · distinct from minute volume"
            />
          </dl>
          <div className="intel-subheading">
            <Clock3 size={14} />
            <h3>Evidence clocks</h3>
          </div>
          <dl className="intel-clocks">
            <div>
              <dt>Last trade / index update · provider</dt>
              <dd>{timestamp(trade?.lastTradeAt)}</dd>
            </div>
            <div>
              <dt>Provider packet</dt>
              <dd>{timestamp(trade?.packetAt)}</dd>
            </div>
            <div>
              <dt>Server receipt</dt>
              <dd>{timestamp(trade?.receiptAt)}</dd>
            </div>
            <div>
              <dt>Confirmed candle close</dt>
              <dd>{timestamp(features?.closeAt)}</dd>
            </div>
            <div>
              <dt>Candle confirmation</dt>
              <dd>{timestamp(features?.confirmedAt)}</dd>
            </div>
            <div>
              <dt>Evidence expires</dt>
              <dd>{timestamp(current?.validUntil)}</dd>
            </div>
          </dl>
          <p className="intel-footnote">
            The packet timestamp is for the envelope, not a depth timestamp.
            Last trade time is supplied by the broker, not an independently
            verified exchange clock. Candle confirmation is this app’s first
            qualifying observation after close, not a provider final flag.
          </p>
        </section>

        <section
          className="lens-card intel-panel"
          aria-labelledby="intel-book-heading"
        >
          <div className="intel-panel-heading">
            <span className="section-icon">
              <Layers3 size={17} />
            </span>
            <div>
              <h2 id="intel-book-heading">Displayed depth only</h2>
              <p>
                {instrument.kind === "index"
                  ? "Not applicable to this index feed"
                  : "Visible book observations · not hidden liquidity"}
              </p>
            </div>
          </div>
          <dl className="intel-readings intel-book-readings">
            <Reading
              label="Displayed bid quantity"
              value={shares(book?.bidShares)}
              note="Shares across supplied levels"
            />
            <Reading
              label="Displayed ask quantity"
              value={shares(book?.askShares)}
              note="Shares across supplied levels"
            />
            <Reading
              label="Displayed spread"
              value={number(book?.spreadBps, " bps")}
            />
            <Reading
              label="Displayed imbalance"
              value={number(book?.imbalancePct, "%")}
            />
          </dl>
          <div className="intel-table-wrap">
            <table className="intel-depth-table">
              <caption className="sr-only">
                Verified displayed NSE bid and ask depth
              </caption>
              <thead>
                <tr>
                  <th scope="col">Bid qty · shares</th>
                  <th scope="col">Bid · INR</th>
                  <th scope="col">Ask · INR</th>
                  <th scope="col">Ask qty · shares</th>
                </tr>
              </thead>
              <tbody>
                {book?.levels.length ? (
                  book.levels.map((level, i) => (
                    <tr key={i}>
                      <td>{shares(level.bidQty)}</td>
                      <td>{money(level.bid)}</td>
                      <td>{money(level.ask)}</td>
                      <td>{shares(level.askQty)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="intel-table-empty">
                      {instrument.kind === "index"
                        ? "No equity depth for indices"
                        : "No qualified displayed depth"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="intel-footnote">
            Imbalance describes only displayed quantities. It does not reveal
            hidden orders, total market demand, queue priority or a guaranteed
            fill.
          </p>
        </section>
      </div>

      <section
        className="lens-card intel-panel"
        aria-labelledby="intel-features-heading"
      >
        <div className="intel-panel-heading">
          <span className="section-icon">
            <Activity size={17} />
          </span>
          <div>
            <h2 id="intel-features-heading">Completed-candle evidence</h2>
            <p>Confirmed 1-minute bars only · no forming-candle inference</p>
          </div>
          <span className="lens-chip plain-chip">
            {features ? "FRESH SAMPLE" : "WARM-UP / WITHHELD"}
          </span>
        </div>
        <dl className="intel-feature-grid">
          <Reading
            label="EMA 9"
            value={number(features?.ema9)}
            note={instrument.kind === "index" ? "Index points" : "INR"}
          />
          <Reading
            label="EMA 21"
            value={number(features?.ema21)}
            note={instrument.kind === "index" ? "Index points" : "INR"}
          />
          <Reading
            label="RSI 14"
            value={number(features?.rsi14)}
            note="Oscillator · 0–100"
          />
          <Reading
            label="ATR 14"
            value={number(features?.atr14)}
            note={instrument.kind === "index" ? "Index points" : "INR"}
          />
          <Reading
            label="Relative minute volume"
            value={number(features?.relativeVolume20, "×")}
            note="As reported vs. 20 prior bars · not a trade input"
          />
          <Reading
            label="Completed sample"
            value={
              features
                ? `${shares(features.sampleBars)} bars`
                : "Awaiting fresh sample"
            }
            note="Warm-up differs by indicator / rule"
          />
        </dl>
        <p className="intel-footnote">
          A dash means unavailable or not warmed up, never zero. EMA needs its
          seed sample; trend-cross rules need 22 bars, breakout 21 and reversion
          20. No retained indicator survives its candle freshness window.
        </p>
      </section>

      <section
        className="intel-rule-section"
        aria-labelledby="intel-rule-heading"
      >
        <div className="intel-section-heading">
          <div>
            <div className="eyebrow">DETERMINISTIC / EXPLAINABLE</div>
            <h2 id="intel-rule-heading">Rule state &amp; reason</h2>
          </div>
          <span>Not an order. Not a prediction.</span>
        </div>
        <SignalLab
          instrument={instrument}
          select={select}
          signals={signals}
          continuous={features?.sampleBars ?? 0}
        />
      </section>

      <MacroContext
        key={ownerId ?? "locked"}
        signedIn={signedIn}
        ownerId={ownerId}
      />

      <section
        className="lens-card intel-panel"
        aria-labelledby="intel-sources-heading"
      >
        <div className="intel-panel-heading">
          <span className="section-icon">
            <Database size={17} />
          </span>
          <div>
            <h2 id="intel-sources-heading">Source &amp; entitlement ledger</h2>
            <p>Different venues, units and clocks are not interchangeable.</p>
          </div>
        </div>
        <div className="intel-table-wrap">
          <table className="intel-source-table">
            <caption className="sr-only">
              Source availability, cadence, measurement units and clock
              definitions
            </caption>
            <thead>
              <tr>
                <th scope="col">Source / venue</th>
                <th scope="col">Units / clock</th>
                <th scope="col">Cadence</th>
                <th scope="col">Availability / limitation</th>
              </tr>
            </thead>
            <tbody>
              {SOURCE_CATALOG.map(source => (
                <tr key={source.id}>
                  <td>
                    <strong>{source.label}</strong>
                    <small>{source.venue}</small>
                  </td>
                  <td>
                    <strong>{source.units}</strong>
                    <small>{source.clock}</small>
                  </td>
                  <td>
                    <span className="intel-cadence">{source.cadence}</span>
                  </td>
                  <td>
                    <span
                      className={`intel-source-status ${source.status === "nse" && live ? "available" : ""}`}
                    >
                      <i />
                      {source.status === "nse"
                        ? stateName[
                            live ? "live" : state === "live" ? "stale" : state
                          ]
                        : source.status === "entitlement"
                          ? "Entitlement required · not connected"
                          : source.status === "on-request"
                            ? "Release context on request"
                            : "Not connected"}
                    </span>
                    <small>{source.detail}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="intel-quality-notes">
          <div>
            <strong>News &amp; sentiment</strong>
            <p>
              No licensed publication feed, provenance verification or validated
              sentiment model is connected. Headlines and inferred tone are not
              trade evidence; redistribution rights must be checked.
            </p>
          </div>
          <div>
            <strong>Macro &amp; on-chain</strong>
            <p>
              The release panel is read on demand and separate from price
              evidence. Future chain observations need network-specific finality
              and their own asset units. Neither can substitute for NSE market
              data.
            </p>
          </div>
        </div>
      </section>

      <div className="intel-two-column intel-bottom">
        <section
          className="lens-card intel-panel"
          aria-labelledby="intel-abstention-heading"
        >
          <div className="intel-panel-heading">
            <span className="section-icon">
              <ShieldCheck size={17} />
            </span>
            <div>
              <h2 id="intel-abstention-heading">Abstention ledger</h2>
              <p>Missing evidence is a reason to stop, not to invent.</p>
            </div>
          </div>
          <ul className="intel-abstentions">
            {abstentions.map(reason => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </section>
        <section className="lens-card intel-panel intel-next">
          <div className="eyebrow">YOUR NEXT STEP</div>
          <h2>Connect privately. Inspect first.</h2>
          <p>
            Use the configured owner account and a read-only entitled feed. The
            Agent Desk remains a separate paper-only workflow; evidence here
            never submits an order.
          </p>
          <div className="intel-actions">
            {!signedIn && (
              <button
                className="lens-btn primary"
                type="button"
                onClick={signIn}
              >
                <LockKeyhole size={15} /> Private sign-in{" "}
                <ArrowUpRight size={14} />
              </button>
            )}
            <button
              className={`lens-btn ${signedIn ? "primary" : ""}`}
              type="button"
              onClick={openSetup}
            >
              Feed setup <ArrowUpRight size={14} />
            </button>
            <Link
              href={`/agent?symbol=${encodeURIComponent(instrument.symbol)}`}
              className="lens-btn"
            >
              Open Agent Desk <ArrowUpRight size={14} />
            </Link>
          </div>
          <small>
            Research and paper simulation only. No guaranteed returns.
          </small>
        </section>
      </div>
    </div>
  );
}
