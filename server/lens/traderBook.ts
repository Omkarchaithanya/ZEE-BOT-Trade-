import type { AgentDecision } from "../../shared/lensAgent";
import type { DisclosureGuardReceipt } from "../../shared/lensDisclosures";
import {
  TRADER_BOOK_VERSION,
  type TraderBlocker,
  type TraderPlaybook,
  type TraderScanEvidence,
} from "../../shared/traderPlaybook";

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
  guarded: boolean
): TraderPlaybook {
  return {
    version: TRADER_BOOK_VERSION,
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
  scannerBlocker: TraderBlocker | null
) {
  const book = row.playbook;
  if (!book) return;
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
