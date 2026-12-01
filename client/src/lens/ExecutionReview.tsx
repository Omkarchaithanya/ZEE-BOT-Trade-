import { Activity, ChevronRight } from "lucide-react";
import type { AgentDecision } from "@shared/lensAgent";
import type { ExecutionReview as Review } from "@shared/lensEvidence";
import { money, whole } from "./format";

const milliseconds = (ms: number | null) =>
  ms === null ? "Unavailable" : `${whole.format(ms)} ms`;
const quantity = (units: number | null) =>
  units === null ? "Not sized" : whole.format(units);
const preciseStamp = new Intl.DateTimeFormat("en-IN", {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
  hourCycle: "h23",
  timeZone: "Asia/Kolkata",
});
const stamp = (time: number | null | undefined) =>
  time == null ? "Not recorded" : `${preciseStamp.format(time)} IST`;

export function AttemptAudit({ decision }: { decision: AgentDecision }) {
  const audit = decision.execution;
  if (!audit) return <small>Earlier journal entry · no execution audit</small>;
  const outcome =
    audit.outcome === "sliced"
      ? "Simulated size slice"
      : audit.outcome === "rejected"
        ? "Blocked by simulator"
        : "Simulated full fill";
  return (
    <details className="agent-evidence agent-attempt-audit">
      <summary>
        Execution audit · {outcome} <ChevronRight size={12} />
      </summary>
      <dl>
        <div>
          <dt>Demand / modeled fill / remainder · shares</dt>
          <dd>
            {quantity(audit.requestedShares)} / {quantity(audit.filledShares)} /{" "}
            {quantity(audit.unfilledShares)}
          </dd>
        </div>
        <div>
          <dt>
            Displayed {decision.side === "buy" ? "ask" : "bid"} / paper price
          </dt>
          <dd>
            {money(audit.referencePrice)} / {money(decision.fillPrice)}
          </dd>
        </div>
        <div>
          <dt>Spread at decision</dt>
          <dd>
            {decision.spreadBps === null
              ? "Unavailable"
              : `${decision.spreadBps.toFixed(2)} bps`}
          </dd>
        </div>
        <div>
          <dt>Crossing cost vs midpoint</dt>
          <dd>{money(audit.estimatedSpreadCost)}</dd>
        </div>
        <div>
          <dt>Adverse price adjustment</dt>
          <dd>
            {money(audit.estimatedSlippageCost)}
            {audit.estimatedSlippageBps === null
              ? ""
              : ` · ${audit.estimatedSlippageBps} bps assumption plus rounding`}
          </dd>
        </div>
        <div>
          <dt>Estimated fee</dt>
          <dd>{money(audit.estimatedFee)}</dd>
        </div>
        <div>
          <dt>Reference stop / target</dt>
          <dd>
            {money(audit.referenceStop)} / {money(audit.referenceTakeProfit)}
          </dd>
        </div>
        <div>
          <dt>Candle close</dt>
          <dd>{stamp(decision.barAt)}</dd>
        </div>
        <div>
          <dt>First qualifying candle confirmation</dt>
          <dd>{stamp(decision.barConfirmedAt)}</dd>
        </div>
        <div>
          <dt>Last trade · provider</dt>
          <dd>{stamp(decision.quoteAt)}</dd>
        </div>
        <div>
          <dt>Provider packet</dt>
          <dd>{stamp(decision.providerAt)}</dd>
        </div>
        <div>
          <dt>App receipt</dt>
          <dd>{stamp(audit.receiptAt)}</dd>
        </div>
        <div>
          <dt>Paper decision clock</dt>
          <dd>{stamp(decision.at)}</dd>
        </div>
        <div>
          <dt>Packet clock → app receipt</dt>
          <dd>{milliseconds(audit.providerToReceiptMs)}</dd>
        </div>
        <div>
          <dt>Receipt → paper decision</dt>
          <dd>{milliseconds(audit.receiptToDecisionMs)}</dd>
        </div>
        <div>
          <dt>Rules / risk policy</dt>
          <dd>
            {audit.ruleset} · {audit.policy}
          </dd>
        </div>
      </dl>
      <p>
        Historical paper record. A slice leaves virtual demand unfilled; nothing
        was sent. Exchange acknowledgement, rejection and fill timing are
        unavailable.
      </p>
    </details>
  );
}

export function ExecutionReview({ review }: { review?: Review }) {
  return (
    <section
      className="lens-card agent-review"
      aria-labelledby="agent-review-heading"
    >
      <div className="agent-panel-heading">
        <Activity size={17} />
        <div>
          <h2 id="agent-review-heading">Execution quality</h2>
          <p>
            Operational measurements from the retained paper journal, not venue
            performance.
          </p>
        </div>
      </div>
      <dl className="agent-review-grid">
        <div>
          <dt>Audited attempts</dt>
          <dd>{review?.auditedAttempts ?? "—"}</dd>
          <small>Most recent 120 attempts, new policy only</small>
        </div>
        <div>
          <dt>Full / sliced / blocked</dt>
          <dd>
            {review
              ? `${review.modeledFull} / ${review.modeledSliced} / ${review.rejected}`
              : "—"}
          </dd>
          <small>Simulated outcomes, not venue responses</small>
        </div>
        <div>
          <dt>Receipt to decision · P50 / P95</dt>
          <dd>
            {milliseconds(review?.receiptToDecisionP50Ms ?? null)} /{" "}
            {milliseconds(review?.receiptToDecisionP95Ms ?? null)}
          </dd>
          <small>
            {review
              ? `${review.decisionDelaySamples} measured attempts · includes scan wait`
              : "Awaiting owner journal"}
          </small>
        </div>
        <div>
          <dt>Crossing / slippage / fees</dt>
          <dd>
            {money(review?.totalEstimatedSpreadCost)} /{" "}
            {money(review?.totalEstimatedSlippage)} /{" "}
            {money(review?.totalEstimatedFees)}
          </dd>
          <small>
            Crossing is relative to midpoint; slippage is relative to the quoted
            side
          </small>
        </div>
      </dl>
      <p className="agent-review-foot">
        At most one attempt per symbol per clock minute, and only on a newer
        provider packet. No venue latency, real slippage, predictive accuracy or
        calibrated win probability is available.
      </p>
    </section>
  );
}
