import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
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
import {
  DISCLOSURE_LIMITS,
  DISCLOSURE_STATUS_LABEL,
  isDisclosureCurrent,
} from "@shared/lensDisclosures";
import DisclosureContext, { type DisclosureView } from "./DisclosureContext";
import MacroContext from "./MacroContext";
import EventAnalyst from "./EventAnalyst";
import { SignalLab } from "./SignalLab";
import { FeedBadge } from "./Shell";
import { decimal, money, price, shares, stateName } from "./format";
import { useReceiptAge } from "./receiptClock";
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

type IntelligenceProps = {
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
};

// Access changes remount local controls and receipts. The global query cache is
// never sufficient evidence of a response to this owner's mounted view.
export default function IntelligenceDesk(props: IntelligenceProps) {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!["issuer-disclosures", "price-evidence", "live-policy"].includes(id))
      return;
    // An SPA Link updates history before this lazy desk mounts. The browser
    // cannot resolve the fragment until the target has actually rendered.
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(id);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  return (
    <IntelligenceDeskSession
      key={`${props.ownerId ?? "locked"}:${props.signedIn}`}
      {...props}
    />
  );
}

function useDisclosures(ownerId: number | undefined, signedIn: boolean) {
  const allowed = signedIn && ownerId !== undefined;
  const [mountedAt] = useState(Date.now);
  const [wallNow, setWallNow] = useState(Date.now);
  const [accessDenied, setAccessDenied] = useState(false);
  const [refreshBarrier, setRefreshBarrier] = useState(0);
  const [manualPending, setManualPending] = useState(false);
  const active = useRef(true);
  const refreshing = useRef(false);
  const knownCooldown = useRef({ until: 0, serverAt: 0, monotonicAt: 0 });
  const utils = trpc.useUtils();
  const query = trpc.lens.disclosureStatus.useQuery(undefined, {
    enabled: allowed && !accessDenied && !manualPending,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchInterval:
      allowed && !accessDenied && !manualPending ? 10_000 : false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const mutation = trpc.lens.disclosureRefresh.useMutation({ retry: false });
  const authError = [query.error, mutation.error].some(
    error =>
      error?.data?.code === "UNAUTHORIZED" || error?.data?.code === "FORBIDDEN"
  );
  useEffect(() => {
    if (authError) setAccessDenied(true);
  }, [authError]);
  useEffect(() => {
    active.current = true;
    const update = () => setWallNow(Date.now());
    const timer = window.setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pageshow", update);
    return () => {
      active.current = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pageshow", update);
    };
  }, []);
  const receiptAge = useReceiptAge(query.dataUpdatedAt, wallNow);
  const authorized = allowed && !accessDenied && !authError;
  const received =
    authorized &&
    !query.isError &&
    !manualPending &&
    query.data?.ownerId === ownerId &&
    query.dataUpdatedAt > mountedAt &&
    query.dataUpdatedAt > refreshBarrier &&
    receiptAge < DISCLOSURE_LIMITS.validMs &&
    Number.isFinite(query.data.serverAt) &&
    query.data.serverAt > 0
      ? query.data
      : null;
  // This endpoint's server clock advances independently of market/Home clocks.
  const disclosureNow = received
    ? Math.max(Date.now(), received.serverAt + receiptAge)
    : wallNow;
  const current =
    received !== null && isDisclosureCurrent(received, disclosureNow);
  if (
    received?.nextReadAt != null &&
    knownCooldown.current.until !== received.nextReadAt
  ) {
    knownCooldown.current = {
      until: received.nextReadAt,
      serverAt: disclosureNow,
      monotonicAt: performance.now(),
    };
  }
  const label = !authorized
    ? "Owner access required"
    : manualPending
      ? "Checking source"
      : !received
        ? query.isError || mutation.isError
          ? "Status unavailable"
          : query.dataUpdatedAt >= mountedAt &&
              receiptAge >= DISCLOSURE_LIMITS.validMs
            ? "Status receipt expired"
            : "Optional · not checked"
        : received.status === "available" && !current
          ? "Response expired"
          : DISCLOSURE_STATUS_LABEL[received.status];
  const cooldownNow = Math.max(
    Date.now(),
    knownCooldown.current.serverAt +
      performance.now() -
      knownCooldown.current.monotonicAt
  );
  const cooldown = authorized && cooldownNow < knownCooldown.current.until;
  const view: DisclosureView = {
    allowed: authorized,
    snapshot: received
      ? { ...received, items: current ? received.items : [] }
      : null,
    label,
    current,
    now: disclosureNow,
    serverAt: received?.serverAt ?? null,
    receivedAt: received ? query.dataUpdatedAt : null,
    polling: authorized && !manualPending && query.isFetching,
    pending: manualPending || received?.status === "checking",
    cooldown,
    canRefresh:
      authorized &&
      !manualPending &&
      !cooldown &&
      received?.status !== "not-configured" &&
      received?.status !== "checking",
    notice: !authorized
      ? "Only the authorized workspace owner can inspect or request this source. Previous owner data is withheld."
      : manualPending
        ? "On-request source check in progress. Previous records are withheld until a new response arrives."
        : !received
          ? "No usable status receipt for this owner view. Cached records are withheld; an unsuccessful check is not evidence of no filings."
          : !current && received.status === "available"
            ? "The complete response has expired. New guarded buys must abstain; old documents are withheld."
            : received.detail,
  };
  async function refresh() {
    if (!view.canRefresh || refreshing.current || !active.current) return;
    refreshing.current = true;
    setManualPending(true);
    setRefreshBarrier(Date.now());
    try {
      // A passive GET started earlier must not overwrite this control receipt.
      await utils.lens.disclosureStatus.cancel();
      if (!active.current) return;
      const data = await mutation.mutateAsync();
      if (!active.current) return;
      if (data.ownerId !== ownerId) {
        setAccessDenied(true);
        return;
      }
      if (!Number.isFinite(data.serverAt) || data.serverAt <= 0) return;
      utils.lens.disclosureStatus.setData(undefined, data);
      setRefreshBarrier(0);
    } catch {
      // Status polling can recover; never fall back to a pre-attempt receipt.
    } finally {
      if (active.current) {
        refreshing.current = false;
        setManualPending(false);
      }
    }
  }
  return { view, refresh };
}

function IntelligenceDeskSession({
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
}: IntelligenceProps) {
  const disclosures = useDisclosures(ownerId, signedIn);
  // Defense in depth: never hand retained evidence to a numeric renderer.
  const live =
    signedIn &&
    ownerId !== undefined &&
    Number.isFinite(serverNow) &&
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
  const priceValid = Boolean(
    trade &&
      current?.price != null &&
      Number.isFinite(current.price) &&
      current.price > 0
  );
  const marketLabel = live
    ? instrument.kind === "index"
      ? "Context only · not tradable"
      : "Inputs checked · not trade permission"
    : state === "live"
      ? "Evidence stale"
      : stateName[state];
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
    "Editorial news, sentiment and on-chain feeds are off. Issuer disclosures can only veto guarded new buys; official RBI/Fed context remains separate from the rules.",
  ];
  return (
    <div className="intelligence-desk">
      <header className="intel-desk-heading">
        <div>
          <div className="eyebrow">PRIVATE RESEARCH / NSE CASH</div>
          <h1>Evidence before action.</h1>
          <p>
            Market observations, issuer context and live entry policy. Three
            distinct checks. No shortcut to a trade.
          </p>
        </div>
        <nav aria-label="Intelligence evidence sections">
          <a href="#price-evidence">Market evidence</a>
          <a href="#issuer-disclosures">Disclosures</a>
          <a href="#live-policy">Live entry policy</a>
        </nav>
      </header>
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
              ? "Observed inputs. Outcomes unmeasured."
              : "Missing evidence is a reason to wait."}
          </h2>
          <p>
            {live
              ? "Current observations qualify separately from entry permission. Rule interpretation is not a forecast, proven return or execution guarantee."
              : "No substitute prices, mock records or simulated observations. Access, venue session and independent freshness checks must pass before market values appear."}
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

      <div
        className="intel-evidence-lanes"
        aria-label="Three independent evidence lanes"
      >
        <section className="lens-card intel-lane">
          <div className="eyebrow">01 / MARKET</div>
          <h2>NSE market evidence</h2>
          <strong className={live ? "intel-lane-ready" : "intel-lane-wait"}>
            {marketLabel}
          </strong>
          <dl className="intel-lane-checks">
            <div>
              <dt>Price</dt>
              <dd>{priceValid ? "Qualified observation" : "Withheld"}</dd>
            </div>
            <div>
              <dt>Displayed book</dt>
              <dd>
                {instrument.kind === "index"
                  ? "Not applicable"
                  : book
                    ? "Depth observed · not fill permission"
                    : "Not verified"}
              </dd>
            </div>
            <div>
              <dt>Completed candle</dt>
              <dd>{features ? "Fresh sample" : "Warm-up / withheld"}</dd>
            </div>
          </dl>
          <p>
            A valid listing snapshot alone does not qualify market data. Price,
            book and candle checks are not interchangeable.
          </p>
          <a href="#price-evidence">
            Inspect market clocks <ArrowUpRight size={13} />
          </a>
        </section>
        <section className="lens-card intel-lane">
          <div className="eyebrow">02 / DISCLOSURES</div>
          <h2>Issuer source context</h2>
          <strong
            className={
              disclosures.view.current ? "intel-lane-ready" : "intel-lane-wait"
            }
          >
            {disclosures.view.label}
          </strong>
          <p>
            Fixed eight-name NSE cash universe. A complete empty response
            differs from a missing, stale, incomplete or rate-limited response.
          </p>
          <p>
            Source status is independent of the quote feed and remains
            inspectable when NSE is closed.
          </p>
          <a href="#issuer-disclosures">
            Inspect source response <ArrowUpRight size={13} />
          </a>
        </section>
        <section
          className="lens-card intel-lane"
          id="live-policy"
          tabIndex={-1}
        >
          <div className="eyebrow">03 / LIVE ENTRY POLICY</div>
          <h2>Guard, never a signal</h2>
          <strong className="intel-lane-wait">
            Policy fixed per authorized run
          </strong>
          <p>
            Guarded new buys need a current complete source response, no older
            than 90 seconds. A matching filing published within 30 minutes
            vetoes a new buy.
          </p>
          <p>
            The guard cannot generate entries or affect exits. Explicit
            market-only is a separate session, never a fallback.
          </p>
          <Link href="/agent">
            Inspect policy in Live Agent <ArrowUpRight size={13} />
          </Link>
        </section>
      </div>
      <DisclosureContext
        instrument={instrument}
        view={disclosures.view}
        refresh={disclosures.refresh}
      />
      <div
        className="intel-section-heading intel-market-heading"
        id="price-evidence"
        tabIndex={-1}
      >
        <div>
          <div className="eyebrow">01 / MARKET DETAIL</div>
          <h2>Price, depth &amp; completed candles</h2>
        </div>
        <span>Qualified separately · never a listing snapshot</span>
      </div>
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
                !priceValid || current?.price == null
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
            <h2 id="intel-rule-heading">
              Rule interpretation, not measured performance
            </h2>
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
      <EventAnalyst signedIn={signedIn} ownerId={ownerId} />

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
                      className={`intel-source-status ${(source.id as string) === "issuer-disclosures" ? (disclosures.view.current ? "available" : "") : source.status === "nse" && live ? "available" : ""}`}
                    >
                      <i />
                      {(source.id as string) === "issuer-disclosures"
                        ? disclosures.view.label
                        : source.status === "nse"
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
            <strong>Editorial &amp; sentiment · off</strong>
            <p>
              Issuer disclosures are a separate optional source, not an
              editorial feed. No licensed broad news feed or validated sentiment
              model is connected. Missing input is not neutral sentiment.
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
            Live Agent is a separate, owner-authorized real-money workflow;
            evidence here never submits an order.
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
              Open Live Agent <ArrowUpRight size={14} />
            </Link>
          </div>
          <small>
            Research is not order permission. Real capital is at risk.
          </small>
        </section>
      </div>
    </div>
  );
}
