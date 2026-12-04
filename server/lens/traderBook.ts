import type { AgentDecision } from "../../shared/lensAgent";
import type { DisclosureGuardReceipt } from "../../shared/lensDisclosures";
import {
  TRADER_BOOK_VERSION,
  PAPER_TRADER_BOOK_VERSION,
  TRADER_WORKFLOW_STEPS,
  type TraderCheck,
  type TraderWorkflowStep,
  type TraderBlocker,
  type TraderPlaybook,
  type TraderScanEvidence,
} from "../../shared/traderPlaybook";
import { cashChargeEstimate } from "./cashCosts";
import { modelUnitPricePaise } from "./paper";

const unknownScan: TraderScanEvidence["checks"] = {
  niftyRegime: "unknown",
  indiaVix: "unknown",
  ruleStates: "unknown",
  relativeVolume: "unknown",
  displayedBook: "unknown",
  fiveMinute: "unknown",
};

/** An admitted paper scan is inside its owner's session window. This projection
 * reuses the locked scan's scanner and cached filing results, never a source read. */
export function startTraderBook(
  evidence: TraderScanEvidence | undefined,
  guarded: boolean,
  workflow?: TraderWorkflowInput
): TraderPlaybook {
  return {
    version: workflow ? PAPER_TRADER_BOOK_VERSION : TRADER_BOOK_VERSION,
    ...(workflow && { workflow: makeTraderWorkflow(evidence, workflow) }),
    checks: {
      sessionWindow: "pass",
      ...(evidence?.checks ?? unknownScan),
      ...(guarded && { filingGuard: "unknown" }),
    },
    firstBlocker: null,
    vix: evidence?.vix ?? null,
    relativeVolume: evidence?.relativeVolume ?? null,
    spreadBps: evidence?.spreadBps ?? null,
    validUntil: evidence?.validUntil ?? null,
    feeNote: "no-fill",
  };
}

export function recordTraderFiling(
  book: TraderPlaybook | undefined,
  filing: DisclosureGuardReceipt
) {
  if (!book || book.checks.filingGuard === undefined) return;
  if (filing.status === "recent-filing") book.checks.filingGuard = "block";
  else if (filing.status === "no-recent-filing-in-response")
    book.checks.filingGuard = "pass";
}

/** Only finalize newly produced rows. The scanner, then the reducer's actual
 * stopping stage, identify the first gate hit; a normal no-signal wait isn't a veto. */
export function finishTraderBook(
  row: AgentDecision,
  scannerBlocker: TraderBlocker | null,
  heldBefore: boolean
) {
  const book = row.playbook;
  if (!book) return;
  if (book.workflow) finishTraderWorkflow(row, heldBefore);
  if (row.action === "buy" || row.action === "sell") {
    book.firstBlocker = null;
    book.feeNote = "modeled-cash-delivery";
    return;
  }
  if (book.firstBlocker !== null) return;
  switch (row.stage) {
    case "quote":
      book.firstBlocker = "marketEvidence";
      break;
    case "candle":
      book.firstBlocker =
        row.barAt === null && scannerBlocker !== "marketEvidence"
          ? "completedMinute"
          : (scannerBlocker ?? "completedMinute");
      break;
    case "timing":
      book.firstBlocker = "evidenceTiming";
      break;
    case "rule":
      book.firstBlocker = scannerBlocker;
      break;
    case "cadence":
      book.firstBlocker = "cadence";
      break;
    case "book":
      book.checks.displayedBook = "block";
      book.firstBlocker = "displayedBook";
      break;
    case "filings":
      book.firstBlocker = "filingGuard";
      break;
    case "risk":
      book.firstBlocker = "risk";
      break;
    case "analyst":
      book.firstBlocker = "analyst";
      break;
  }
}

export type TraderWorkflowInput = {
  symbol: string;
  entrySymbol: string;
  now: number;
  sessionCurrent: boolean;
  premiseCurrent: boolean;
  signalStatus: string;
  signalReason: string;
  fiveMinuteState: string;
  held: boolean;
  executableBook: boolean;
  qualifiedAsk?: number;
  savedInvalidation: number | null;
};

/** One share at the completed close and original level. Full dated delivery/DP
 * charges on both modeled sides, plus adverse slippage; never a profitability claim. */
export function traderCostPerShare(
  close: number,
  invalidation: number,
  at: number,
  ask = close
) {
  if (
    ![close, invalidation, ask].every(
      n =>
        Number.isFinite(n) && n > 0 && Number.isSafeInteger(Math.ceil(n * 100))
    ) ||
    invalidation >= close
  )
    return null;
  const buy = modelUnitPricePaise("buy", Math.max(close, ask));
  const sell = modelUnitPricePaise("sell", invalidation);
  const entry = cashChargeEstimate(buy, "buy", "delivery", at);
  const exit = cashChargeEstimate(sell, "sell", "delivery", at);
  if (!entry || !exit || sell <= 0) return null;
  const cost =
    entry.totalPaise +
    exit.totalPaise +
    Math.max(0, buy - Math.floor(close * 100)) +
    Math.max(0, Math.ceil(invalidation * 100) - sell);
  return Number.isSafeInteger(cost) && cost > 0 ? cost / 100 : null;
}

function makeTraderWorkflow(
  evidence: TraderScanEvidence | undefined,
  input: TraderWorkflowInput
): NonNullable<TraderPlaybook["workflow"]> {
  const checks = evidence?.checks ?? unknownScan;
  const step = (status: TraderCheck, reason: string) => ({ status, reason });
  const context =
    checks.niftyRegime === "unknown" || checks.indiaVix === "unknown"
      ? "unknown"
      : checks.niftyRegime === "block" || checks.indiaVix === "block"
        ? "block"
        : "pass";
  const premise = input.premiseCurrent ? evidence?.premise : undefined;
  const level = premise?.invalidationPrice;
  const invalidationPrice =
    level != null &&
    Number.isFinite(level) &&
    level > 0 &&
    premise &&
    level < premise.close
      ? level
      : null;
  const originalLevel =
    input.savedInvalidation !== null &&
    Number.isFinite(input.savedInvalidation) &&
    input.savedInvalidation > 0
      ? input.savedInvalidation
      : null;
  const costPerShare =
    invalidationPrice !== null && premise
      ? traderCostPerShare(
          premise.close,
          invalidationPrice,
          premise.at,
          input.qualifiedAsk
        )
      : null;
  const setup =
    !premise ||
    input.signalStatus === "warming" ||
    input.signalStatus === "unavailable" ||
    checks.fiveMinute === "unknown" ||
    input.fiveMinuteState === "warming"
      ? "unknown"
      : input.signalStatus === "enter" &&
          checks.fiveMinute === "pass" &&
          input.fiveMinuteState !== "bearish" &&
          checks.relativeVolume === "pass"
        ? "pass"
        : "block";
  return {
    steps: {
      session: step(
        input.sessionCurrent ? "pass" : "unknown",
        input.sessionCurrent
          ? "Regular NSE cash session and fresh post-Start market clocks verified."
          : "Regular cash window and fresh connected post-Start market evidence required."
      ),
      context: step(
        context,
        context === "pass"
          ? "Existing Nifty regime and India VIX entry checks pass."
          : "Existing Nifty regime or India VIX entry check did not pass."
      ),
      scan: step(
        input.symbol === input.entrySymbol ? "pass" : "block",
        input.symbol === input.entrySymbol
          ? "Frozen owner-selected allowlisted equity."
          : `Skipped: ${input.entrySymbol} is the frozen new-entry equity; inspection does not switch it.`
      ),
      setup: step(
        setup,
        setup === "pass"
          ? "Selected v2 rule enters on the qualified completed minute; existing volume and closed five-minute checks pass."
          : input.signalReason
      ),
      invalidation: step(
        invalidationPrice === null ? "unknown" : "pass",
        invalidationPrice === null
          ? "Qualified rule invalidation must be positive and strictly below the completed close."
          : "Existing rule invalidation is below the qualified completed close."
      ),
      cost: step(
        costPerShare === null ? "block" : "pass",
        costPerShare === null
          ? "Dated delivery round-trip charges and adverse slippage are not computable."
          : "Hypothetical one-share dated delivery charges, DP, adverse slippage and any qualified ask premium."
      ),
      book: step(
        checks.displayedBook,
        checks.displayedBook === "pass"
          ? "Existing spread and displayed-depth entry gates pass."
          : "Existing spread and displayed-depth entry gates did not pass."
      ),
      policy: step(
        input.held ? "block" : "pass",
        input.held
          ? "Already holding; no pyramid. Held risk is reviewed before entries."
          : "No position in this equity; frozen filing and paper-risk policy still apply."
      ),
      action: step("unknown", "Awaiting the locked worker's actual action."),
      watch: step(
        input.held ? (input.executableBook ? "pass" : "unknown") : "pass",
        input.held
          ? !input.executableBook
            ? "Missing current valid executable book: Hypothetical mark withheld; reductions await a fresh eligible bid."
            : originalLevel === null
              ? "Pre-upgrade inventory: no invented invalidation; existing reference and v2 exit safeguards remain."
              : "Watch original saved invalidation on qualified completed closes, v2 exits and daily-loss latch; fresh eligible bids required."
          : "No open hypothetical position to reduce."
      ),
    },
    invalidationPrice,
    costPerShare,
    journalInvalidation: input.held
      ? originalLevel === null
        ? null
        : { price: originalLevel, basis: "original-filled-entry" }
      : invalidationPrice === null
        ? null
        : { price: invalidationPrice, basis: "candidate" },
    entryBlocker: null,
  };
}

export function firstTraderWorkflowBlocker(book: TraderPlaybook) {
  const steps = book.workflow?.steps;
  return steps
    ? ((Object.keys(TRADER_WORKFLOW_STEPS) as TraderWorkflowStep[]).find(
        key =>
          key !== "action" && key !== "watch" && steps[key].status !== "pass"
      ) ?? null)
    : null;
}

function finishTraderWorkflow(row: AgentDecision, heldBefore: boolean) {
  const book = row.playbook!;
  const workflow = book.workflow!;
  const steps = workflow.steps;
  if (row.stage === "quote")
    steps.session = { status: "unknown", reason: row.reason };
  else if (row.stage === "candle" || row.stage === "timing")
    steps.setup = { status: "unknown", reason: row.reason };
  else if (row.stage === "book")
    steps.book = { status: "block", reason: row.risk ?? row.reason };
  else if (
    ["filings", "risk", "analyst", "cadence"].includes(row.stage ?? "") &&
    row.action !== "buy" &&
    row.action !== "sell"
  )
    steps.policy = {
      status: "block",
      reason: row.stage === "analyst" ? row.reason : (row.risk ?? row.reason),
    };
  const filled = row.action === "buy" || row.action === "sell";
  const first = firstTraderWorkflowBlocker(book);
  const selected = steps.scan.status === "pass";
  const entryCandidate = selected && row.side !== "sell" && !heldBefore;
  workflow.entryBlocker = !filled && entryCandidate ? first : null;
  if (!filled) book.firstBlocker = first;
  steps.action = {
    status: filled ? "pass" : "block",
    reason:
      row.action === "buy"
        ? "Recorded Hypothetical buy from the selected v2 rule and paper gates."
        : row.action === "sell"
          ? `Recorded Hypothetical sell · ${row.reason}`
          : !entryCandidate
            ? `Wait: ${row.risk ?? row.reason}`
            : first
              ? `Wait: ${steps[first].reason}`
              : row.reason,
  };
  if (row.action === "buy" && workflow.invalidationPrice !== null) {
    workflow.journalInvalidation = {
      price: workflow.invalidationPrice,
      basis: "original-filled-entry",
    };
    steps.watch = {
      status: "pass",
      reason:
        "Original filled-entry invalidation saved; watch qualified closes, v2 exits and daily-loss latch.",
    };
  }
}
