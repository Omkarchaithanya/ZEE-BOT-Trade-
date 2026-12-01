import { useState } from "react";
import { trpc } from "@/lib/trpc";
import type {
  RobustnessInput,
  RobustnessResult,
} from "../../../server/lens/robustness";

export type RobustnessLabProps = {
  /** Null until the shared legacy form has valid metadata and owner attestation. */
  input:
    | (Omit<RobustnessInput, "dataset"> & {
        dataset: Omit<RobustnessInput["dataset"], "timestampBasis">;
      })
    | null;
};
const percent = (value: number | null) =>
  value === null ? "Withheld: unresolved exposure" : `${value.toFixed(3)}%`;
const money = (paise: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(paise / 100);

export default function RobustnessLab({ input }: RobustnessLabProps) {
  const [openStamped, setOpenStamped] = useState(false);
  const mutation = trpc.lens.robustness.useMutation();
  const result: RobustnessResult | undefined = mutation.data;
  return (
    <section className="lens-card bt-config" aria-labelledby="robustness-title">
      <div className="lens-section-title">03 / Historical robustness · V2</div>
      <h3 id="robustness-title">
        Disjoint sessions. Dated costs. No invented closing fills.
      </h3>
      <p className="lens-note">
        Uses the same CSV, selected fixed rule, metadata and real-data
        attestation above—no second upload. Only unadjusted 1m or 5m NSE cash
        history is supported. Supply at least 12 weekday sessions.
        Normal-session open timestamps must align from 09:15 through 15:30 IST;
        special sessions are unsupported. Legacy flat-fee controls do not affect
        this separate run.
      </p>
      <p className="lens-note">
        Predeclared session split: 40% development context, 20% / 20%
        independent forward blocks, remainder final reserved block, with one
        supplied embargo session between blocks. Indicators reset each session
        and on flat-position gaps. ₹100,000 reset capital per session; at most
        ₹10,000 per entry including charges. Fixed six-bar risk cap and
        scheduled 15:00 exit decisions need a later contiguous open to fill.
        Unresolved positions are never force-liquidated.
      </p>
      <label className="bt-attestation" htmlFor="robustness-open-stamped">
        <input
          id="robustness-open-stamped"
          type="checkbox"
          checked={openStamped}
          disabled={!input || mutation.isPending}
          onChange={e => {
            setOpenStamped(e.target.checked);
            mutation.reset();
          }}
        />
        I confirm these timestamps denote bar opens; each completed candle
        becomes available only at its close.
      </label>
      {!input && (
        <p className="lens-note" role="status">
          Awaiting an authorized real CSV, complete metadata, unadjusted
          intraday scope and the shared owner attestation above.
        </p>
      )}
      <div className="bt-run-row">
        <button
          type="button"
          className="lens-btn primary"
          disabled={!input || !openStamped || mutation.isPending}
          onClick={() => {
            if (input && openStamped)
              mutation.mutate({
                ...input,
                dataset: { ...input.dataset, timestampBasis: "open" },
              });
          }}
        >
          {mutation.isPending
            ? "Evaluating chronological robustness…"
            : "Run robustness research"}
        </button>
        <span className="lens-note">
          Frozen dated charges + separate wider-spread, slippage and
          one-bar-delay stress. Research only; no live scores or orders.
        </span>
      </div>
      {mutation.isPending && (
        <p className="lens-note" role="status" aria-live="polite">
          Processing the supplied history. No sample prices or substitute data
          are used.
        </p>
      )}
      {mutation.error && (
        <p className="bt-error" role="alert">
          {mutation.error.message}
        </p>
      )}
      {!result && !mutation.isPending && !mutation.error && (
        <p className="lens-note">
          No robustness result yet. Missing data stays missing; nothing is
          fetched or populated as an example.
        </p>
      )}
      {result && (
        <div aria-live="polite">
          <h4>
            {result.assessment.status === "inconclusive"
              ? "Inconclusive / insufficient evidence"
              : "Descriptive research only—not an edge validation"}
          </h4>
          <p className="lens-note">
            {result.assessment.explanation} {result.assessment.finalBlockPolicy}
          </p>
          <p className="lens-note">
            {result.coverage.rawRows} raw rows ·{" "}
            {result.coverage.suppliedSessions} supplied sessions ·{" "}
            {result.coverage.usefulSuppliedSessions} useful sessions before
            embargo · {result.coverage.rawCoveragePct.toFixed(1)}% of expected
            bars across supplied sessions only ·{" "}
            {result.coverage.sessionsWithGaps} sessions with internal gaps.
            Missing whole exchange sessions are not detected. Embargo dates:{" "}
            {result.coverage.embargoSessions.join(", ")}.
          </p>
          {result.scenarios.map(scenario => (
            <section key={scenario.id} aria-label={scenario.label}>
              <h4>{scenario.label}</h4>
              <p className="lens-note">
                Full spread {scenario.fullSpreadBps} bps (half per side) +{" "}
                {scenario.slippageBps} bps incremental slippage per side;{" "}
                {scenario.latencyBars} additional bar delay. Fees are separate
                dated-helper estimates on impacted notional.
              </p>
              <div className="bt-table-scroll">
                <table>
                  <caption>
                    Chronological blocks · returns use independent reset-session
                    capital, not compounding
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Block / dates</th>
                      <th scope="col">Useful / total sessions</th>
                      <th scope="col">Closed trades / unresolved sessions</th>
                      <th scope="col">Mean net session return</th>
                      <th scope="col">Worst session drawdown</th>
                      <th scope="col">
                        Paid charges / completed-trade P&amp;L
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {scenario.folds.map(fold => (
                      <tr key={fold.id}>
                        <th scope="row">
                          {fold.label}
                          <br />
                          {fold.startSession} → {fold.endSession}
                        </th>
                        <td>
                          {fold.metrics.usefulIndependentSessions} /{" "}
                          {fold.metrics.sessions}
                          <br />
                          {fold.metrics.sampleStatus}
                        </td>
                        <td>
                          {fold.metrics.completedTrades} /{" "}
                          {fold.metrics.unresolvedSessions}
                        </td>
                        <td>
                          {percent(fold.metrics.meanSessionReturnPct)}
                          <br />
                          No-trade baseline 0%
                        </td>
                        <td>{percent(fold.metrics.worstSessionDrawdownPct)}</td>
                        <td>
                          {money(fold.metrics.totalPaidChargesPaise)} /{" "}
                          {money(fold.metrics.closedPnlPaise)}
                          <br />
                          Closed P&amp;L excludes unresolved exposure
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="lens-note">
                Forward + final:{" "}
                {scenario.independentMetrics.usefulIndependentSessions} useful
                resolved sessions; {scenario.independentMetrics.completedTrades}{" "}
                closed trades;{" "}
                {scenario.independentMetrics.eligibleOpportunities} eligible
                flat-position entry opportunities;{" "}
                {scenario.independentMetrics.skippedOrders} skipped orders. Mean
                return{" "}
                {percent(scenario.independentMetrics.meanSessionReturnPct)}. Net
                per eligible opportunity:{" "}
                {scenario.independentMetrics.netPaisePerEligibleOpportunity ===
                null
                  ? "unavailable"
                  : money(
                      scenario.independentMetrics.netPaisePerEligibleOpportunity
                    )}
                .
              </p>
              <details className="bt-trades">
                <summary>
                  Inspect session evidence and unresolved exposure
                </summary>
                {scenario.folds.map(fold => (
                  <div key={fold.id}>
                    <h5>{fold.label}</h5>
                    {fold.sessions.map(session => (
                      <details key={session.date}>
                        <summary>
                          {session.date}: {session.completedTrades} closed
                          trades;{" "}
                          {session.unresolved
                            ? "UNRESOLVED exposure"
                            : "resolved"}
                          ; {session.coveragePct}% raw coverage
                        </summary>
                        {session.unresolved && (
                          <p className="bt-error">
                            {session.unresolved.reason}{" "}
                            {session.unresolved.quantity} shares remain
                            unresolved. Last observed gross marked value{" "}
                            {money(session.unresolved.grossMarkedValuePaise)};
                            this is not cash or a fill.
                          </p>
                        )}
                        <pre
                          style={{
                            whiteSpace: "pre-wrap",
                            overflowWrap: "anywhere",
                          }}
                        >
                          {JSON.stringify(session, null, 2)}
                        </pre>
                      </details>
                    ))}
                  </div>
                ))}
              </details>
            </section>
          ))}
          <details className="bt-format">
            <summary>
              Reproducibility, exact dated fee estimates and modeled risks
            </summary>
            <p className="lens-note">
              Case SHA-256{" "}
              <code style={{ overflowWrap: "anywhere" }}>
                {result.researchCase.caseSha256}
              </code>
              <br />
              Dataset SHA-256{" "}
              <code style={{ overflowWrap: "anywhere" }}>
                {result.researchCase.datasetSha256}
              </code>
            </p>
            <p className="lens-note">
              {result.researchCase.config.policyVersion} /{" "}
              {result.researchCase.config.rulesetVersion} /{" "}
              {result.researchCase.config.costVersion}.{" "}
              {result.researchCase.fingerprintBasis}
            </p>
            <ul>
              {result.modeledRisks.map(risk => (
                <li key={risk}>{risk}</li>
              ))}
            </ul>
            <p className="lens-note">
              Exact helper estimates below use ₹10,000 notional per side for
              dated coverage, not an additional charge. Per-fill helper outputs
              are in session evidence. Effective-from / reviewed-on /
              after-review fields are preserved as returned.
            </p>
            <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {JSON.stringify(result.coverage.datedCostCoverage, null, 2)}
            </pre>
          </details>
        </div>
      )}
    </section>
  );
}
