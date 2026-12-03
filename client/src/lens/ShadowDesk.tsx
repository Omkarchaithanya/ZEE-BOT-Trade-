import React, { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock3,
  Database,
  FileCheck2,
  Fingerprint,
  FlaskConical,
  GitCompareArrows,
  LockKeyhole,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Square,
  Workflow,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { STRATEGIES, type StrategyId } from "@shared/lensStrategy";
import type { AgentDecision } from "@shared/lensAgent";
import type {
  ShadowCoverageRow,
  ShadowPaperSummary,
  ShadowRun,
  ShadowSymbolReceipt,
} from "@shared/lensShadow";
import {
  SHADOW_SCAN_MS,
  SHADOW_HEARTBEAT_MS,
  SHADOW_WIND_DOWN_MS,
} from "@shared/lensShadow";
import { dayTime, money, price } from "./format";
import { useReceiptAge } from "./receiptClock";
import "./shadow.css";

const stamp = (at: number | null | undefined) =>
  at == null ? "Not recorded" : `${dayTime.format(at)} IST`;
const duration = (ms: number | null | undefined) =>
  ms == null ? "—" : `${(ms / 1000).toFixed(2)}s`;
type ShadowDeskProps = {
  ownerId?: number;
  signedIn: boolean;
  signIn: () => void;
  openSetup: () => void;
  now: number;
};

export default function ShadowDesk(props: ShadowDeskProps) {
  if (!props.signedIn || props.ownerId === undefined)
    return (
      <section className="lens-card access-card">
        <LockKeyhole size={24} />
        <h2>Private hypothetical Shadow Desk</h2>
        <p>
          Owner verification is required. No sampled quotes, virtual positions
          or hypothetical returns are shown.
        </p>
        <button
          type="button"
          className="lens-btn primary"
          onClick={props.signedIn ? props.openSetup : props.signIn}
        >
          {props.signedIn ? "Verify owner access" : "Sign in as owner"}
        </button>
      </section>
    );
  return <OwnerShadowDesk key={props.ownerId} {...props} />;
}

const strategyName = (id: StrategyId) =>
  STRATEGIES.find(item => item.id === id)?.name ?? id;

function PaperOutcome({ paper }: { paper: ShadowPaperSummary }) {
  return (
    <article className="shadow-outcome">
      <div className="shadow-outcome-title">
        <span className="shadow-mono">
          {paper.mode === "market-only" ? "A / MARKET ONLY" : "B / GUARDED"}
        </span>
        <ShieldCheck size={16} />
      </div>
      <h3>
        {paper.mode === "market-only" ? "Market only" : "With filing guard"}
      </h3>
      <p>
        {paper.mode === "market-only"
          ? "Market evidence and risk checks. No filing veto."
          : "Same market rules, with a separate issuer-filing entry veto."}
      </p>
      <dl className="shadow-outcome-stats">
        <div>
          <dt>Planned entries · intent</dt>
          <dd>{paper.plannedEntries}</dd>
        </div>
        <div>
          <dt>Modeled buys / sells</dt>
          <dd>
            {paper.modeledBuys} / {paper.modeledSells}
          </dd>
        </div>
        <div>
          <dt>Partial fills / blocked</dt>
          <dd>
            {paper.modeledPartial} / {paper.blocked}
          </dd>
        </div>
        <div>
          <dt>Missed / working intents</dt>
          <dd>
            {paper.missed} / {paper.workingIntents}
          </dd>
        </div>
        <div>
          <dt>Hypothetical realized P&L · modeled net</dt>
          <dd>{money(paper.realizedPnl)}</dd>
        </div>
        <div>
          <dt>Hypothetical marked P&L · last sample</dt>
          <dd>{money(paper.markedPnl)}</dd>
        </div>
        <div>
          <dt>Hypothetical modeled charges</dt>
          <dd>{money(paper.modeledFees)}</dd>
        </div>
        <div>
          <dt>Gross modeled turnover</dt>
          <dd>{money(paper.turnover)}</dd>
        </div>
        <div>
          <dt>Observed drawdown</dt>
          <dd>
            {paper.maxObservedDrawdownPct == null
              ? "—"
              : `${paper.maxObservedDrawdownPct.toFixed(2)}%`}
          </dd>
        </div>
        <div>
          <dt>Unpriced scans</dt>
          <dd>{paper.unpricedScans}</dd>
        </div>
      </dl>
      <div className="shadow-position-note">
        {paper.openPositions.length ? (
          <>
            <strong>Unresolved virtual positions</strong>
            {paper.openPositions.map(position => (
              <span key={position.symbol}>
                {position.symbol} · {position.quantity} shares · sampled mark{" "}
                {money(position.mark)}
              </span>
            ))}
          </>
        ) : (
          <span>No open virtual positions in this sampled ledger.</span>
        )}
      </div>
    </article>
  );
}

function SampledBook({ row }: { row: ShadowCoverageRow }) {
  const book = row.lastQualifiedBook;
  return (
    <details className="shadow-book">
      <summary>
        {row.symbol}
        <span>
          {row.qualifiedBooks} / {row.scans} qualified books{" "}
          <ChevronDown size={13} />
        </span>
      </summary>
      <div className="shadow-book-body">
        <p>
          Last verified sampled book · historical as-of, not a current
          executable quote.
        </p>
        {book ? (
          <>
            <dl className="shadow-clocks">
              <div>
                <dt>Source trade</dt>
                <dd>{stamp(book.tradeAt)}</dd>
              </div>
              <div>
                <dt>Provider packet</dt>
                <dd>{stamp(book.packetAt)}</dd>
              </div>
              <div>
                <dt>Server receipt</dt>
                <dd>{stamp(book.receiptAt)}</dd>
              </div>
              <div>
                <dt>Scanned / as-of</dt>
                <dd>{stamp(book.sampledAt)}</dd>
              </div>
            </dl>
            <div className="table-scroll">
              <table className="lens-table">
                <caption className="sr-only">
                  {row.symbol} last qualified sampled depth
                </caption>
                <thead>
                  <tr>
                    <th>Bid shares</th>
                    <th>Bid · INR</th>
                    <th>Ask · INR</th>
                    <th>Ask shares</th>
                  </tr>
                </thead>
                <tbody>
                  {book.levels.map((level, i) => (
                    <tr key={i}>
                      <td>{level.bidQty ?? "—"}</td>
                      <td>{price(level.bid)}</td>
                      <td>{price(level.ask)}</td>
                      <td>{level.askQty ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <small>
              Adapter epoch: {book.streamEpoch ?? "Not available"}. Not an
              exchange sequence or proof of gap-free coverage.
            </small>
          </>
        ) : (
          <div className="shadow-empty">
            No qualified book was captured for this symbol.
          </div>
        )}
        <div className="shadow-book-counts">
          <span>
            Qualified bars <b>{row.qualifiedBars}</b>
          </span>
          <span>
            Stale scans <b>{row.staleScans}</b>
          </span>
          <span>
            Unavailable <b>{row.unavailableScans}</b>
          </span>
          <span>
            Discontinuities <b>{row.discontinuities}</b>
          </span>
        </div>
      </div>
    </details>
  );
}

function DecisionReceipt({
  decision,
  label,
}: {
  decision: AgentDecision | null;
  label: string;
}) {
  if (!decision)
    return (
      <div className="shadow-decision">
        <h4>{label}</h4>
        <p>No decision captured in this frame.</p>
      </div>
    );
  const filing = decision.disclosureGuard;
  return (
    <div className="shadow-decision">
      <h4>
        {label} <span>{decision.action}</span>
      </h4>
      <p>{decision.reason}</p>
      <dl className="shadow-clocks">
        <div>
          <dt>Rule / stage</dt>
          <dd>
            {decision.rule} / {decision.stage ?? "Not recorded"}
          </dd>
        </div>
        <div>
          <dt>Risk notes</dt>
          <dd>{decision.risk ?? "No additional risk note recorded"}</dd>
        </div>
        <div>
          <dt>Decision scanned at</dt>
          <dd>{stamp(decision.at)}</dd>
        </div>
        <div>
          <dt>Proposed shares</dt>
          <dd>
            {decision.execution?.requestedShares ?? decision.quantity ?? "—"}
          </dd>
        </div>
        <div>
          <dt>Modeled result · not intent</dt>
          <dd>
            {decision.execution
              ? `${decision.execution.filledShares} filled / ${decision.execution.unfilledShares ?? "unknown"} unfilled · ${decision.execution.outcome}`
              : "No execution simulation recorded"}
          </dd>
        </div>
        <div>
          <dt>Modeled fill / charges</dt>
          <dd>
            {money(decision.fillPrice)} / {money(decision.fee)}
          </dd>
        </div>
      </dl>
      {filing && (
        <div className="shadow-filing">
          <FileCheck2 size={14} />
          <div>
            <strong>Filing check · {filing.status.replaceAll("-", " ")}</strong>
            <span>
              Source checked {stamp(filing.fetchedAt)} · evaluated{" "}
              {stamp(filing.evaluatedAt)}
            </span>
            {filing.filingId && (
              <>
                <span>
                  Matched filing {filing.filingId} · revision{" "}
                  {filing.revisionId ?? "unknown"}
                </span>
                <span>
                  Published {stamp(filing.publishedAt)} · first seen{" "}
                  {stamp(filing.revisionFirstSeenAt)} · hold until{" "}
                  {stamp(filing.holdUntil)}
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SymbolInspection({
  item,
  scannedAt,
}: {
  item: ShadowSymbolReceipt;
  scannedAt: number;
}) {
  return (
    <details className="shadow-symbol">
      <summary>
        <strong>{item.symbol}</strong>
        <span>
          {item.marketState} · signal {item.signal.status}
          <ChevronDown size={14} />
        </span>
      </summary>
      <div className="shadow-symbol-body">
        <p className="shadow-mono">
          {item.instrumentKey} · adapter epoch{" "}
          {item.streamEpoch ?? "unavailable"}
        </p>
        <dl className="shadow-clocks">
          <div>
            <dt>Source trade time</dt>
            <dd>{stamp(item.quote?.exchangeAt)}</dd>
          </div>
          <div>
            <dt>Provider packet time</dt>
            <dd>{stamp(item.quote?.providerAt)}</dd>
          </div>
          <div>
            <dt>Server receipt time</dt>
            <dd>{stamp(item.quote?.receivedAt)}</dd>
          </div>
          <div>
            <dt>Sample scanned at</dt>
            <dd>{stamp(scannedAt)}</dd>
          </div>
          <div>
            <dt>Captured quote age · trade</dt>
            <dd>
              {item.quote?.exchangeAt == null
                ? "—"
                : duration(Math.max(0, scannedAt - item.quote.exchangeAt))}
            </dd>
          </div>
          <div>
            <dt>Spread / mean range</dt>
            <dd>
              {item.quote?.spreadBps?.toFixed(2) ?? "—"} /{" "}
              {item.meanRangeBps?.toFixed(2) ?? "—"} bps
            </dd>
          </div>
          <div>
            <dt>Completed bar start</dt>
            <dd>{stamp(item.completedBar?.startAt)}</dd>
          </div>
          <div>
            <dt>Bar available at</dt>
            <dd>{stamp(item.completedBar?.availableAt)}</dd>
          </div>
          <div>
            <dt>Confirmation / contiguous bars</dt>
            <dd>
              {stamp(item.confirmedAt)} / {item.contiguousBars}
            </dd>
          </div>
          <div>
            <dt>Last price / session volume</dt>
            <dd>
              {price(item.quote?.price)} /{" "}
              {item.quote?.volume?.toLocaleString("en-IN") ?? "—"}
            </dd>
          </div>
          <div>
            <dt>Recorded O / H / L / C</dt>
            <dd>
              {price(item.completedBar?.open)} /{" "}
              {price(item.completedBar?.high)} / {price(item.completedBar?.low)}{" "}
              / {price(item.completedBar?.close)}
            </dd>
          </div>
          <div>
            <dt>Minute volume / relative volume</dt>
            <dd>
              {item.completedBar?.volume?.toLocaleString("en-IN") ?? "—"} /{" "}
              {item.indicators?.relativeVolume20?.toFixed(2) ?? "—"}
            </dd>
          </div>
          <div>
            <dt>EMA 9 / 21 · RSI / ATR bps</dt>
            <dd>
              {price(item.indicators?.ema9)} / {price(item.indicators?.ema21)} ·{" "}
              {item.indicators?.rsi14?.toFixed(2) ?? "—"} /{" "}
              {item.indicators?.atrBps?.toFixed(2) ?? "—"}
            </dd>
          </div>
        </dl>
        <div className="shadow-signal">
          <span className="shadow-mono">
            OPPORTUNITY / {item.signal.status.toUpperCase()}
          </span>
          <strong>{item.signal.rule}</strong>
          <p>{item.signal.reason}</p>
        </div>
        <details className="shadow-inspect-book">
          <summary>Captured sampled book · as-of {stamp(scannedAt)}</summary>
          {item.quote?.depth.length ? (
            <div className="table-scroll">
              <table className="lens-table">
                <caption className="sr-only">
                  Captured {item.symbol} depth at scan
                </caption>
                <thead>
                  <tr>
                    <th>Bid shares</th>
                    <th>Bid · INR</th>
                    <th>Ask · INR</th>
                    <th>Ask shares</th>
                  </tr>
                </thead>
                <tbody>
                  {item.quote.depth.map((level, i) => (
                    <tr key={i}>
                      <td>{level.bidQty ?? "—"}</td>
                      <td>{price(level.bid)}</td>
                      <td>{price(level.ask)}</td>
                      <td>{level.askQty ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No depth captured. No quote is substituted.</p>
          )}
        </details>
        <div className="shadow-decision-pair">
          <DecisionReceipt label="Market only" decision={item.marketOnly} />
          <DecisionReceipt label="Guarded" decision={item.guarded} />
        </div>
      </div>
    </details>
  );
}

function RunReview({
  run,
  ownerId,
  now,
}: {
  run: ShadowRun;
  ownerId: number;
  now: number;
}) {
  const [mountedAt] = useState(Date.now);
  const [before, setBefore] = useState<number | undefined>();
  const [sequence, setSequence] = useState<number | null>(null);
  const detail = trpc.lens.shadowSession.useQuery(
    { runId: run.id },
    {
      retry: false,
      gcTime: 0,
      staleTime: 0,
      refetchOnMount: "always",
      refetchInterval: run.state === "running" ? SHADOW_SCAN_MS : false,
    }
  );
  const frames = trpc.lens.shadowFrames.useQuery(
    { runId: run.id, before },
    {
      retry: false,
      gcTime: 0,
      staleTime: 0,
      refetchOnMount: "always",
      refetchInterval:
        run.state === "running" && before === undefined
          ? SHADOW_SCAN_MS
          : false,
    }
  );
  const inspect = trpc.lens.shadowInspect.useQuery(
    { runId: run.id, sequence: sequence ?? 0 },
    {
      enabled: sequence !== null,
      retry: false,
      gcTime: 0,
      staleTime: 0,
      refetchOnMount: "always",
    }
  );
  const replay = trpc.lens.shadowReplay.useMutation();
  const report =
    !detail.isError &&
    !detail.isPlaceholderData &&
    detail.dataUpdatedAt >= mountedAt &&
    detail.data?.ownerId === ownerId &&
    detail.data.run.id === run.id
      ? detail.data.report
      : undefined;
  const page =
    !frames.isError &&
    !frames.isPlaceholderData &&
    frames.dataUpdatedAt >= mountedAt &&
    frames.data?.ownerId === ownerId &&
    frames.data.runId === run.id
      ? frames.data
      : undefined;
  const inspection =
    !inspect.isError &&
    !inspect.isPlaceholderData &&
    inspect.dataUpdatedAt >= mountedAt &&
    inspect.data?.ownerId === ownerId &&
    inspect.data.runId === run.id &&
    inspect.data.receipt.sequence === sequence
      ? inspect.data
      : undefined;
  const replayResult =
    replay.data?.ownerId === ownerId && replay.data.runId === run.id
      ? replay.data
      : undefined;
  const currentRun =
    detail.data?.ownerId === ownerId && !detail.isError ? detail.data.run : run;
  const reviewAccessLost = [
    detail.error,
    frames.error,
    inspect.error,
    replay.error,
  ].some(
    error =>
      error?.data?.code === "UNAUTHORIZED" || error?.data?.code === "FORBIDDEN"
  );
  if (reviewAccessLost) {
    return (
      <div className="shadow-alert" role="alert">
        <LockKeyhole size={16} />
        <p>
          Private evidence access could not be verified. Session records are
          withheld; verify owner access before continuing.
        </p>
      </div>
    );
  }
  return (
    <div className="shadow-review">
      <div className="shadow-review-meta">
        <span>
          {strategyName(run.strategy)} ·{" "}
          {currentRun.state === "running"
            ? "last reported running · historical receipt"
            : currentRun.state}
        </span>
        <span>Started {stamp(run.startedAt)}</span>
        <span>
          {currentRun.endedAt
            ? `Ended ${stamp(currentRun.endedAt)}`
            : `Deadline ${stamp(run.expiresAt)}`}
        </span>
        <span>Paper marks / report as-of {stamp(currentRun.lastFrameAt)}</span>
      </div>
      <details className="shadow-version">
        <summary>
          <Fingerprint size={13} /> Frozen run versions and identity
        </summary>
        <p>{run.id}</p>
        <p>
          Journal {run.format} · strategy {run.ruleset} · risk {run.riskVersion}{" "}
          · costs {run.costVersion}
        </p>
      </details>
      {detail.isPending ? (
        <div className="shadow-empty" role="status">
          Reading retained session evidence…
        </div>
      ) : detail.isError ? (
        <div className="shadow-alert" role="alert">
          Session evidence could not be verified.{" "}
          <button type="button" onClick={() => void detail.refetch()}>
            Retry session
          </button>
        </div>
      ) : null}
      {report && (
        <>
          <div className="shadow-metrics">
            <div>
              <span>Captured scans</span>
              <strong>{report.scans}</strong>
              <small>
                {report.lateScans} late · max gap{" "}
                {duration(report.maxScanGapMs)}
              </small>
            </div>
            <div>
              <span>Quote age · p95</span>
              <strong>{duration(report.quoteAgeP95Ms)}</strong>
              <small>
                {report.quoteAgeSamples} samples · upper {report.ageBucketMs}ms
                bin
              </small>
            </div>
            <div>
              <span>Receipt → scan · p95</span>
              <strong>{duration(report.receiptToScanP95Ms)}</strong>
              <small>Application delay, not broker latency</small>
            </div>
            <div>
              <span>Matched filing vetoes</span>
              <strong>
                {report.pairedGuardBlocks} / {report.sameEntrySignals}
              </strong>
              <small>
                {report.pairedRecentFilingBlocks} recent filing ·{" "}
                {report.pairedSourceBlocks} source unavailable
              </small>
            </div>
          </div>
          <div className="shadow-section-head">
            <div>
              <span className="shadow-kicker">02 / MATCHED PAPER POLICIES</span>
              <h3>Hypothetical outcomes. Same sampled inputs.</h3>
            </div>
            <GitCompareArrows size={20} />
          </div>
          <p className="shadow-section-note">
            Entry intent is not a fill. A veto can alter later portfolio paths;
            matched candidates and whole-ledger results answer different
            questions. Small samples are inconclusive, not proof of an edge.
          </p>
          <p className="shadow-section-note">
            Frozen dated delivery-cost estimate, including modeled statutory and
            applicable depository charges — not a verified broker contract note.
            Fill attempts require a later, strictly newer qualified book; no
            same-scan fill is assumed. New-risk wind-down begins{" "}
            {SHADOW_WIND_DOWN_MS / 60_000} minutes before the deadline;
            remaining exits may be partial, missed or unpriced.
          </p>
          <div className="shadow-counterfactual">
            <strong>Matched veto counterfactual · modeled outcomes only</strong>
            <p>
              {report.pairedModeledWinsMissed} profitable opportunities missed ·{" "}
              {report.pairedModeledLossesAvoided} losses avoided ·{" "}
              {report.pairedModeledEven} even · net counterfactual{" "}
              {money(report.pairedNetCounterfactual)}. These sampled matched
              outcomes are not the guard’s whole-portfolio benefit or a causal
              performance claim.
            </p>
          </div>
          <div className="shadow-outcome-grid">
            {report.paper.map(paper => (
              <PaperOutcome key={paper.mode} paper={paper} />
            ))}
          </div>
          {currentRun.state !== "running" && (
            <div className="shadow-alert">
              <ShieldCheck size={16} />
              <p>
                <strong>End-of-run accounting is not liquidation.</strong>{" "}
                {report.paper.some(paper => paper.openPositions.length > 0)
                  ? "Unresolved virtual positions remain in the ledgers above. A stop, deadline or interruption does not create an exit fill or guarantee proceeds."
                  : "The report does not infer exit fills from the session ending."}{" "}
                {currentRun.reason && `End reason: ${currentRun.reason}.`}
              </p>
            </div>
          )}
          <div className="shadow-section-head">
            <div>
              <span className="shadow-kicker">03 / SAMPLED COVERAGE</span>
              <h3>Inspect the gaps, not just the signal.</h3>
            </div>
            <Database size={19} />
          </div>
          <p className="shadow-section-note">
            Qualified books / captured scans, by symbol. These normalized
            samples are not tick-complete exchange history. Displayed depth
            cannot establish queue position; adapter epochs are not exchange
            sequence numbers.
          </p>
          <div className="shadow-books">
            {report.coverage.map(row => (
              <SampledBook key={row.symbol} row={row} />
            ))}
          </div>
        </>
      )}
      <div className="shadow-section-head">
        <div>
          <span className="shadow-kicker">04 / DECISION RECEIPTS</span>
          <h3>What was actually known at the scan.</h3>
        </div>
        <FileCheck2 size={19} />
      </div>
      <p className="shadow-section-note">
        Historical captured inputs, never a current quote. Select a receipt to
        inspect source, receipt and scan clocks, the opportunity, risk verdict
        and both policy decisions.
      </p>
      {frames.isPending ? (
        <div className="shadow-empty" role="status">
          Loading receipt page…
        </div>
      ) : frames.isError ? (
        <div className="shadow-alert" role="alert">
          Receipts unavailable.{" "}
          <button type="button" onClick={() => void frames.refetch()}>
            Retry receipts
          </button>
        </div>
      ) : page?.frames.length ? (
        <div className="shadow-receipt-list">
          {page.frames.map(frame => (
            <button
              type="button"
              key={frame.sequence}
              className={sequence === frame.sequence ? "selected" : ""}
              onClick={() => setSequence(frame.sequence)}
              aria-pressed={sequence === frame.sequence}
            >
              <span className="shadow-receipt-id">
                #{frame.sequence}
                <small>{frame.timing}</small>
              </span>
              <span>
                <strong>{stamp(frame.at)}</strong>
                <small>
                  {frame.qualifiedBooks}/{frame.sampledSymbols} books ·{" "}
                  {frame.qualifiedBars} bars · {frame.candidates} candidates ·{" "}
                  {frame.guardBlocks} vetoes · {frame.modeledFills} modeled
                  fills
                </small>
              </span>
              <ArrowUpRight size={15} />
            </button>
          ))}
        </div>
      ) : (
        <div className="shadow-empty">
          No receipt has been captured in this session. Waiting is a valid
          outcome.
        </div>
      )}
      <div className="shadow-pagination">
        {before !== undefined && (
          <button
            className="lens-btn"
            type="button"
            onClick={() => {
              setBefore(undefined);
              setSequence(null);
            }}
          >
            Newest receipts
          </button>
        )}
        {page?.nextBefore != null && (
          <button
            className="lens-btn"
            type="button"
            onClick={() => {
              setBefore(page.nextBefore!);
              setSequence(null);
            }}
          >
            Older receipts <ArrowRight size={13} />
          </button>
        )}
      </div>
      {sequence !== null && (
        <section
          className="shadow-inspection"
          aria-label={`Inspection for receipt ${sequence}`}
        >
          <div className="shadow-section-head">
            <h3>Receipt #{sequence}</h3>
            <button
              type="button"
              className="shadow-text-btn"
              onClick={() => setSequence(null)}
            >
              Close inspection
            </button>
          </div>
          {inspect.isPending ? (
            <div className="shadow-empty" role="status">
              Loading captured evidence…
            </div>
          ) : inspect.isError ? (
            <div className="shadow-alert" role="alert">
              Could not verify this receipt.{" "}
              <button type="button" onClick={() => void inspect.refetch()}>
                Retry inspection
              </button>
            </div>
          ) : inspection ? (
            <>
              <p className="shadow-section-note">
                Scanned {stamp(inspection.receipt.at)} · filing source{" "}
                {inspection.disclosureStatus} · digest{" "}
                {inspection.receipt.digest}
              </p>
              {inspection.symbols.map(item => (
                <SymbolInspection
                  key={item.symbol}
                  item={item}
                  scannedAt={inspection.receipt.at}
                />
              ))}
              <div className="shadow-captured-execution">
                <h4>Proposed intents · not fills</h4>
                {inspection.intents.length ? (
                  inspection.intents.map((intent, index) => (
                    <article key={`${intent.mode}-${intent.symbol}-${index}`}>
                      <strong>
                        {intent.mode === "market-only"
                          ? "Market only"
                          : "Guarded"}{" "}
                        / {intent.symbol} / proposed {intent.side}{" "}
                        {intent.shares} shares
                      </strong>
                      <p>
                        {intent.disposition.replaceAll("-", " ")} · intent{" "}
                        {stamp(intent.at)} · expires {stamp(intent.deadline)}
                      </p>
                      <p>
                        {intent.side === "buy" ? "Maximum" : "Minimum"} modeled
                        price {money(intent.priceBound)}
                      </p>
                    </article>
                  ))
                ) : (
                  <p>No new virtual intent captured in this scan.</p>
                )}
                <h4>Later-book modeled fills · separate receipts</h4>
                {inspection.fills.length ? (
                  inspection.fills.map((fill, index) => (
                    <article key={`${fill.mode}-${fill.symbol}-${index}`}>
                      <strong>
                        {fill.mode === "market-only"
                          ? "Market only"
                          : "Guarded"}{" "}
                        / {fill.symbol} / {fill.side} / {fill.outcome}
                      </strong>
                      <p>
                        {fill.shares} / {fill.requested} shares · modeled price{" "}
                        {money(fill.price)} · charges {money(fill.fee)}
                      </p>
                      <p>
                        Intent {stamp(fill.intentAt)} → later sample{" "}
                        {stamp(fill.at)}
                      </p>
                      <p>
                        Spread estimate {money(fill.spreadCost)} · slippage
                        estimate {money(fill.slippageCost)}
                      </p>
                      {fill.charges && (
                        <details>
                          <summary>Dated delivery cost breakdown</summary>
                          <p>
                            Brokerage {money(fill.charges.brokeragePaise / 100)}{" "}
                            · STT {money(fill.charges.sttPaise / 100)} · stamp
                            duty {money(fill.charges.stampPaise / 100)} ·
                            exchange {money(fill.charges.exchangePaise / 100)} ·
                            IPFT {money(fill.charges.ipftPaise / 100)} · SEBI{" "}
                            {money(fill.charges.sebiPaise / 100)} · DP{" "}
                            {money(fill.charges.dpPaise / 100)} · GST{" "}
                            {money(fill.charges.gstPaise / 100)}
                          </p>
                          <p>
                            Schedule since {fill.charges.effectiveFrom} ·
                            checked {fill.charges.reviewedOn}
                            {fill.charges.afterReview
                              ? " · later-date estimate using frozen rates"
                              : ""}
                          </p>
                        </details>
                      )}
                      <p>{fill.reason}</p>
                    </article>
                  ))
                ) : (
                  <p>
                    No later-book fill outcome captured in this scan. A proposed
                    intent alone does not imply execution.
                  </p>
                )}
              </div>
            </>
          ) : (
            <div className="shadow-empty">
              Owner-matched receipt unavailable.
            </div>
          )}
        </section>
      )}
      <section className="shadow-replay">
        <div>
          <span className="shadow-kicker">05 / DETERMINISTIC REPLAY</span>
          <h3>Check the receipt, not a new forecast.</h3>
          <p>
            Replay uses retained normalized inputs and frozen versions. Parity
            checks reproducibility, not feed completeness, actual fill quality
            or future returns.
          </p>
        </div>
        <button
          type="button"
          className="lens-btn"
          disabled={
            currentRun.state === "running" ||
            replay.isPending ||
            now < run.startedAt
          }
          onClick={() => replay.mutate({ runId: run.id })}
        >
          <RefreshCw size={14} className={replay.isPending ? "spin" : ""} />
          {replay.isPending
            ? "Checking parity…"
            : currentRun.state === "running"
              ? "Stop run before replay"
              : "Check replay parity"}
        </button>
        {replay.isError && (
          <p className="shadow-alert" role="alert">
            Replay could not complete. No parity result is claimed. Retry when
            the service is available.
          </p>
        )}
        {replayResult && !replay.isError && (
          <div className="shadow-replay-result">
            <strong>
              {replayResult.status === "match"
                ? "Recorded decisions match"
                : replayResult.status.replaceAll("-", " ")}
            </strong>
            <span>
              {replayResult.checkedFrames} frames checked
              {replayResult.firstMismatch != null
                ? ` · first mismatch #${replayResult.firstMismatch}`
                : ""}
            </span>
            <small>Digest {replayResult.digest ?? "not available"}</small>
          </div>
        )}
      </section>
    </div>
  );
}

function OwnerShadowDesk({
  ownerId,
  signedIn,
  signIn,
  openSetup,
  now,
}: {
  ownerId?: number;
  signedIn: boolean;
  signIn: () => void;
  openSetup: () => void;
  now: number;
}) {
  const allowed = signedIn && ownerId !== undefined;
  const mountedAt = useRef(Date.now());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const status = trpc.lens.shadowStatus.useQuery(undefined, {
    enabled: allowed,
    gcTime: 0,
    retry: false,
    refetchInterval: SHADOW_SCAN_MS,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const start = trpc.lens.shadowStart.useMutation();
  const stop = trpc.lens.shadowStop.useMutation();
  const [strategy, setStrategy] = useState<StrategyId>("trend");
  const [attested, setAttested] = useState(false);
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const [olderBefore, setOlderBefore] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingControl, setPendingControl] = useState<{
    kind: "start" | "stop";
    revision: number;
  } | null>(null);
  const busy = useRef(false);
  const receiptAge = useReceiptAge(status.dataUpdatedAt, now);
  const accessLost = [status.error, start.error, stop.error].some(
    error =>
      error?.data?.code === "UNAUTHORIZED" || error?.data?.code === "FORBIDDEN"
  );
  const current =
    allowed &&
    !accessLost &&
    status.data?.ownerId === ownerId &&
    !status.isPlaceholderData &&
    status.dataUpdatedAt >= mountedAt.current
      ? status.data
      : undefined;
  const fresh = Boolean(current && !status.isError && receiptAge < 12_000);
  const estimatedNow = current
    ? Math.max(now, current.serverAt + receiptAge)
    : now;
  const active = current?.active;
  const running = Boolean(
    fresh &&
      current?.cashWindow &&
      active?.state === "running" &&
      estimatedNow < active.expiresAt &&
      estimatedNow >= active.startedAt &&
      estimatedNow - (active.lastFrameAt ?? active.startedAt) <
        SHADOW_HEARTBEAT_MS
  );
  const canStart = Boolean(
    fresh &&
      current?.feedConfigured &&
      current.capturePermitted &&
      current.storageReady &&
      current.cashWindow &&
      !active &&
      !pendingControl &&
      attested &&
      !start.isPending &&
      !stop.isPending
  );
  const canStop = Boolean(
    allowed &&
      !accessLost &&
      current &&
      !stop.isPending &&
      !start.isPending &&
      (active || pendingControl || !fresh)
  );
  const archiveAvailable = Boolean(fresh && current?.capturePermitted);
  const olderPage = trpc.lens.shadowRuns.useQuery(
    { beforeRunId: olderBefore ?? "" },
    {
      enabled: archiveAvailable && olderBefore !== null,
      retry: false,
      gcTime: 0,
      staleTime: 0,
      refetchOnMount: "always",
    }
  );
  const older =
    archiveAvailable &&
    olderBefore !== null &&
    !olderPage.isError &&
    olderPage.dataUpdatedAt >= mountedAt.current &&
    olderPage.data?.ownerId === ownerId &&
    olderPage.data?.beforeRunId === olderBefore
      ? olderPage.data
      : undefined;
  const runs = !archiveAvailable
    ? []
    : olderBefore
      ? (older?.runs ?? [])
      : current
        ? [
            ...(current.active ? [current.active] : []),
            ...current.recent.filter(run => run.id !== current.active?.id),
          ]
        : [];
  const nextOlder = olderBefore
    ? older?.nextBeforeRunId
    : current?.nextBeforeRunId;
  const reviewRun = runs.find(run => run.id === selectedRun) ?? runs[0];
  useEffect(() => {
    if (
      !fresh ||
      !current ||
      !pendingControl ||
      current.revision <= pendingControl.revision
    )
      return;
    if (pendingControl.kind === "stop" && current.active) return;
    if (pendingControl.kind === "start" && !current.active) return;
    setNotice(
      pendingControl.kind === "stop"
        ? "Stop confirmed by a fresh server receipt. Retained evidence remains available; no virtual positions were forcibly closed."
        : "Start confirmed by a fresh server receipt. Capture is limited to sampled authorized inputs; no broker orders are sent."
    );
    setPendingControl(null);
    setAttested(false);
  }, [current, fresh, pendingControl]);
  async function control(kind: "start" | "stop") {
    if (
      !allowed ||
      !current ||
      busy.current ||
      (kind === "start" && !canStart) ||
      (kind === "stop" && !canStop)
    )
      return;
    busy.current = true;
    setPendingControl({ kind, revision: current.revision });
    setNotice(
      `${kind === "start" ? "Start" : "Stop"} requested. Waiting for a fresh authoritative server receipt; an acknowledgement alone is not confirmation.`
    );
    try {
      if (kind === "start")
        await start.mutateAsync({
          strategy,
          expectedRevision: current.revision,
          attested: true,
        });
      else await stop.mutateAsync({ expectedRevision: current.revision });
      if (mounted.current) await status.refetch();
    } catch {
      if (mounted.current) {
        setNotice(
          kind === "stop"
            ? "Stop is unconfirmed. The server may still be capturing. Refresh status and retry Stop; do not assume the run ended."
            : "Start outcome is unconfirmed. Do not start again blindly. Refresh status or use Stop to establish a confirmed safe state."
        );
        void status.refetch();
      }
    } finally {
      busy.current = false;
    }
  }
  const label =
    !allowed || accessLost
      ? "OWNER ACCESS REQUIRED"
      : pendingControl
        ? `${pendingControl.kind.toUpperCase()} UNCONFIRMED`
        : !current
          ? status.isError
            ? "STATUS UNAVAILABLE"
            : "CHECKING STATUS"
          : !fresh
            ? "RECEIPT EXPIRED / UNVERIFIED"
            : running
              ? "CAPTURING SAMPLED EVIDENCE"
              : active
                ? "WORKER STATE NEEDS CONFIRMATION"
                : !current.feedConfigured
                  ? "READ-ONLY FEED NOT CONNECTED"
                  : !current.capturePermitted
                    ? "CAPTURE PERMISSION REQUIRED"
                    : !current.storageReady
                      ? "JOURNAL STORAGE UNAVAILABLE"
                      : !current.cashWindow
                        ? "OUTSIDE CASH WINDOW"
                        : "READY / NOT RECORDING";
  return (
    <div className="shadow-desk">
      <section className="shadow-hero">
        <div className="shadow-hero-copy">
          <div className="shadow-kicker">
            <span className="shadow-live-dot" /> HYPOTHETICAL / OBSERVE /
            EXPLAIN / REPLAY
          </div>
          <h2>
            Evidence first.
            <br />
            <em>Every decision accountable.</em>
          </h2>
          <p>
            A private, read-only record of what your strategy could see — and
            what two paper policies would do with it. No invented quotes. No
            real-money orders.
          </p>
          <div className="shadow-tags">
            <span>
              <ShieldCheck size={13} /> HYPOTHETICAL ONLY
            </span>
            <span>8 NSE cash equities</span>
            <span>Owner-only journal</span>
          </div>
          <Link href="/market" className="shadow-hero-link">
            Open the Market Terminal <ArrowUpRight size={14} />
          </Link>
        </div>
        <div className="shadow-pipeline" aria-label="Evidence workflow">
          <div className="shadow-pipeline-head">
            <Workflow size={16} />
            <span>THE EVIDENCE PATH</span>
            <LockKeyhole size={13} />
          </div>
          {[
            {
              icon: Radio,
              title: "Authorized live inputs",
              text: "Read-only feed + entitled owner",
            },
            {
              icon: Database,
              title: "Sampled decision receipts",
              text: "Source → receipt → scanned clock",
            },
            {
              icon: GitCompareArrows,
              title: "Two separate paper ledgers",
              text: "Market only / With filing guard",
            },
            {
              icon: Fingerprint,
              title: "Replay the same evidence",
              text: "Frozen rules, risks and cost version",
            },
          ].map(({ icon: Icon, title, text }, index) => (
            <div className="shadow-pipeline-step" key={title}>
              <span className="shadow-step-icon">
                <Icon size={17} />
              </span>
              <div>
                <small>0{index + 1}</small>
                <strong>{title}</strong>
                <p>{text}</p>
              </div>
              {index < 3 && <span className="shadow-step-line" />}
            </div>
          ))}
        </div>
      </section>
      <section
        className="shadow-control"
        aria-labelledby="shadow-control-heading"
      >
        <div className="shadow-control-top">
          <div>
            <span className="shadow-kicker">01 / CAPTURE CONTROL</span>
            <h3 id="shadow-control-heading">
              A deliberate start. Never an automatic resume.
            </h3>
          </div>
          <span
            className={`shadow-status ${running && !pendingControl ? "verified" : ""}`}
          >
            <i />
            {label}
          </span>
        </div>
        <p className="shadow-section-note">
          Opening this desk only checks status. Recording requires a connected
          read-only feed, verified owner access, journal availability and
          capture permission. Runs are bounded to 90 minutes or the session
          cutoff, and do not re-arm after interruption.
        </p>
        {!allowed || accessLost ? (
          <div className="shadow-locked">
            <LockKeyhole size={23} />
            <div>
              <strong>
                {signedIn
                  ? "This journal belongs to the configured owner."
                  : "Your evidence stays private."}
              </strong>
              <p>
                {signedIn
                  ? "Verify the owner configuration to unlock session records and capture controls."
                  : "Sign in as the configured owner to review or record an authorized session. The structure is visible here; private market data is not."}
              </p>
            </div>
            <button
              type="button"
              className="lens-btn primary"
              onClick={signedIn ? openSetup : signIn}
            >
              {signedIn ? "Owner setup" : "Sign in to unlock"}
              <ArrowRight size={14} />
            </button>
          </div>
        ) : (
          <>
            <div className="shadow-control-form">
              <label className="shadow-select-label">
                Frozen strategy for next run
                <select
                  value={strategy}
                  disabled={
                    !fresh ||
                    Boolean(active) ||
                    Boolean(pendingControl) ||
                    start.isPending ||
                    stop.isPending
                  }
                  onChange={event => {
                    const value = event.target.value;
                    if (
                      value === "trend" ||
                      value === "breakout" ||
                      value === "reversion"
                    )
                      setStrategy(value);
                  }}
                >
                  {STRATEGIES.map(item => (
                    <option value={item.id} key={item.id}>
                      {item.name} · {item.caption}
                    </option>
                  ))}
                </select>
              </label>
              <div className="shadow-control-buttons">
                <button
                  type="button"
                  className="lens-btn primary"
                  disabled={!canStart}
                  onClick={() => void control("start")}
                >
                  <Play size={14} />
                  {start.isPending ? "Requesting…" : "Start capture + shadow"}
                </button>
                <button
                  type="button"
                  className="lens-btn shadow-stop"
                  disabled={!canStop}
                  onClick={() => void control("stop")}
                >
                  <Square size={13} />
                  {stop.isPending ? "Requesting stop…" : "Stop capture"}
                </button>
                <button
                  type="button"
                  className="lens-btn shadow-refresh"
                  aria-label="Refresh authoritative shadow status"
                  disabled={status.isFetching}
                  onClick={() => void status.refetch()}
                >
                  <RefreshCw
                    size={14}
                    className={status.isFetching ? "spin" : ""}
                  />
                </button>
              </div>
            </div>
            <label className="shadow-attestation">
              <input
                type="checkbox"
                checked={attested}
                disabled={Boolean(active) || Boolean(pendingControl)}
                onChange={event => setAttested(event.target.checked)}
              />
              <span>
                I have verified that my feed terms and account permissions allow
                private retention and research of these normalized sampled
                inputs. This attestation does not grant provider permission or
                enable trading.
              </span>
            </label>
            <div className="shadow-control-facts">
              <span>
                <Clock3 size={12} />
                Server receipt{" "}
                {current ? stamp(current.serverAt) : "awaiting verification"}
                {fresh ? " · verified" : " · not current"}
              </span>
              <span>
                Reported deadline{" "}
                {active ? stamp(active.expiresAt) : "no armed run verified"}
              </span>
            </div>
            {fresh &&
              current &&
              (!current.capturePermitted ||
                !current.feedConfigured ||
                !current.storageReady) && (
                <div className="shadow-alert">
                  <p>
                    {!current.capturePermitted
                      ? "Capture is disabled on the server. The owner must verify retention rights and enable capture permission; ticking the attestation alone is insufficient."
                      : !current.feedConfigured
                        ? "No read-only feed is configured. No market observations, candidates or fills will be generated."
                        : "Journal storage is unavailable. Start remains blocked; no ephemeral capture is presented as retained evidence."}{" "}
                    <button type="button" onClick={openSetup}>
                      Review setup
                    </button>
                  </p>
                </div>
              )}
            {status.isError && (
              <div className="shadow-alert" role="alert">
                Status could not be verified. Active labels are withheld. Stop
                remains available when a prior owner receipt supplies its
                revision.
              </div>
            )}
          </>
        )}
        {allowed && notice && (
          <div className="shadow-alert" role="status" aria-live="polite">
            <ShieldCheck size={15} />
            <p>{notice}</p>
          </div>
        )}
        <div className="shadow-runtime">
          <Clock3 size={14} />
          <p>
            Runtime must remain awake. Closing the tab or signing out is not
            Stop. Stop ends capture, not virtual holdings; it sends no cancel,
            exit or broker order.
          </p>
        </div>
      </section>
      {allowed && !accessLost && archiveAvailable ? (
        <section className="shadow-session">
          <div className="shadow-section-head">
            <div>
              <span className="shadow-kicker">
                RETAINED SESSIONS / PRIVATE JOURNAL
              </span>
              <h3>Review the record.</h3>
            </div>
            {runs.length > 0 && (
              <label className="shadow-run-select">
                <span className="sr-only">Select retained session</span>
                <select
                  value={reviewRun?.id ?? ""}
                  onChange={event => setSelectedRun(event.target.value)}
                >
                  {runs.map(run => (
                    <option key={run.id} value={run.id}>
                      {stamp(run.startedAt)} · {strategyName(run.strategy)} ·{" "}
                      {run.state === "running"
                        ? "last reported running"
                        : run.state}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {(olderBefore || nextOlder) && (
            <div
              className="shadow-archive-controls"
              aria-label="Session archive pages"
            >
              {olderBefore && (
                <button
                  type="button"
                  className="lens-btn"
                  onClick={() => {
                    setOlderBefore(null);
                    setSelectedRun(null);
                  }}
                >
                  Newest sessions
                </button>
              )}
              {nextOlder && (
                <button
                  type="button"
                  className="lens-btn"
                  onClick={() => {
                    setOlderBefore(nextOlder);
                    setSelectedRun(null);
                  }}
                >
                  Older sessions
                </button>
              )}
            </div>
          )}
          {reviewRun ? (
            <RunReview
              key={`${ownerId}-${reviewRun.id}`}
              run={reviewRun}
              ownerId={ownerId!}
              now={now}
            />
          ) : olderBefore ? (
            <div className="shadow-journal-empty" role="status">
              {olderPage.isError
                ? "That archive page could not be verified."
                : older
                  ? "No more retained sessions."
                  : "Reading older owner receipts…"}
            </div>
          ) : (
            <div className="shadow-journal-empty">
              <Database size={30} />
              <h3>No captured session yet.</h3>
              <p>
                A session begins only after your explicit Start and a successful
                server confirmation. No demo observations, synthetic prices or
                sample profits are added here.
              </p>
              <div>
                <span>
                  <Check size={13} /> Source and receipt clocks
                </span>
                <span>
                  <Check size={13} /> Opportunity and risk notes
                </span>
                <span>
                  <Check size={13} /> Matched paper outcomes
                </span>
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className="shadow-preview">
          <div className="shadow-section-head">
            <div>
              <span className="shadow-kicker">YOUR REVIEW WORKSPACE</span>
              <h3>A record you can interrogate.</h3>
            </div>
            <LockKeyhole size={18} />
          </div>
          <div className="shadow-preview-grid">
            <article>
              <Clock3 size={20} />
              <h4>Coverage & freshness</h4>
              <p>
                Per-symbol usable books, stale scans, gaps and quote-age tails.
                No numbers until evidence exists.
              </p>
            </article>
            <article>
              <GitCompareArrows size={20} />
              <h4>Intent ≠ modeled fill</h4>
              <p>
                Candidate size, risk verdict and matched filing vetoes, separate
                from partial fills and paper costs.
              </p>
            </article>
            <article>
              <Fingerprint size={20} />
              <h4>Receipt-level replay</h4>
              <p>
                Captured clocks, sampled depth and frozen rule versions.
                Reproducibility is not profitability.
              </p>
            </article>
          </div>
        </section>
      )}
      <ControlDrills allowed={allowed && !accessLost} ownerId={ownerId} />
      <footer className="shadow-disclaimer">
        <ShieldCheck size={16} />
        <p>
          Research and paper simulation only. Normalized sampled observations
          are not a tick-complete journal, a broker fill or investment advice.
          Historical sampled marks are labeled as-of; no protection, return or
          execution is guaranteed.
        </p>
        <Link href="/agent">
          Live control room (separate) <ArrowUpRight size={13} />
        </Link>
      </footer>
    </div>
  );
}

function ControlDrills({
  allowed,
  ownerId,
}: {
  allowed: boolean;
  ownerId?: number;
}) {
  const drills = trpc.lens.shadowDrills.useMutation();
  const result =
    allowed && !drills.isError && drills.data?.ownerId === ownerId
      ? drills.data
      : undefined;
  return (
    <section className="shadow-drills">
      <div>
        <span className="shadow-kicker">
          <FlaskConical size={13} /> SEPARATE / NETWORK-FREE CONTROL SIMULATOR
        </span>
        <h3>Practice failure handling, not market performance.</h3>
        <p>
          Control drills are isolated from the live journal and paper ledgers.
          They do not connect a provider, submit orders, validate live feed
          quality or demonstrate a trading edge.
        </p>
      </div>
      <button
        type="button"
        className="lens-btn"
        disabled={!allowed || drills.isPending}
        onClick={() => drills.mutate()}
      >
        {!allowed ? <LockKeyhole size={14} /> : <FlaskConical size={14} />}
        {drills.isPending
          ? "Running isolated scenarios…"
          : result
            ? "Run control drills again"
            : "Run control drills"}
      </button>
      {drills.isError && (
        <div className="shadow-alert" role="alert">
          Control simulator unavailable. No test pass is claimed. Use Run
          control drills to retry.
        </div>
      )}
      {result && (
        <div className="shadow-drill-results">
          <p className="shadow-section-note">
            Synthetic control events only — never live evidence or fills.
            Version {result.version} · run at {stamp(result.serverAt)}
          </p>
          <div className="shadow-drill-grid">
            {result.scenarios.map(scenario => (
              <article key={scenario.id}>
                <span
                  className={
                    scenario.passed ? "shadow-drill-pass" : "shadow-drill-fail"
                  }
                >
                  {scenario.passed
                    ? "PASS / CONTROL INVARIANT"
                    : "FAIL / NEEDS REVIEW"}
                </span>
                <h4>{scenario.title}</h4>
                <p>{scenario.detail}</p>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
