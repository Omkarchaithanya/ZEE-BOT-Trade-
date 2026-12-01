import {
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  ClipboardList,
  IndianRupee,
  LoaderCircle,
  LockKeyhole,
  Pause,
  Play,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";
import { INSTRUMENTS, type Quote } from "@shared/lensMarket";
import { PAPER_MAX_SHARES } from "@shared/lensLimits";
import type { PaperEvent, PaperOrderInput } from "../../../server/lens/paper";
import { dayTime, money, percent } from "./format";
import { useReceiptAge } from "./receiptClock";

const equities = INSTRUMENTS.filter(i => i.kind === "equity");

// This key stores only the unresolved paper request ID and ticket inputs, never a
// quote, balance, user email, token or record of a broker order.
function readPending(key: string): PaperOrderInput | null {
  const stored = localStorage.getItem(key);
  if (!stored) return null;
  const ticket = JSON.parse(stored) as PaperOrderInput;
  if (
    !ticket ||
    !equities.some(i => i.symbol === ticket.symbol) ||
    !["buy", "sell"].includes(ticket.side) ||
    !Number.isSafeInteger(ticket.quantity) ||
    ticket.quantity < 1 ||
    ticket.quantity > PAPER_MAX_SHARES ||
    typeof ticket.requestId !== "string" ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(ticket.requestId)
  ) {
    throw new Error("Invalid stored paper ticket");
  }
  return ticket;
}

export function PaperDesk({
  signedIn,
  ownerId,
  signIn,
  openSetup,
  selected,
  quotes,
  now,
}: {
  signedIn: boolean;
  ownerId: number | undefined;
  signIn: () => void;
  openSetup: () => void;
  selected: string;
  quotes: Quote[];
  now: number;
}) {
  const allowed = ownerId !== undefined;
  const storageKey = `nse-lens:paper:pending:${ownerId}`;
  const [pending, setPending] = useState(() => {
    try {
      return allowed ? readPending(storageKey) : null;
    } catch {
      return null;
    }
  });
  const overview = trpc.lens.paper.useQuery(undefined, {
    enabled: allowed,
    retry: false,
    refetchInterval: 5000,
  });
  const cache = trpc.useUtils();
  const order = trpc.lens.paperOrder.useMutation();
  const close = trpc.lens.paperCloseUnresolved.useMutation();
  const pause = trpc.lens.paperPause.useMutation();
  const [formSymbol, setSymbol] = useState(
    equities.some(i => i.symbol === selected) ? selected : "RELIANCE"
  );
  const [formSide, setSide] = useState<"buy" | "sell">("buy");
  const [formQuantity, setQuantity] = useState("1");
  const [feedback, setFeedback] = useState<{
    text: string;
    good: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const current =
    allowed && overview.data?.ownerId === ownerId ? overview.data : undefined;
  const symbol = pending?.symbol ?? formSymbol;
  const side = pending?.side ?? formSide;
  const quantity = pending ? String(pending.quantity) : formQuantity;
  const qty = Number(quantity);
  const activeQuote = quotes.find(q => q.symbol === symbol);
  const paperQuote =
    activeQuote?.state === "live" ? activeQuote.depth[0] : null;

  useEffect(() => {
    if (!allowed) return;
    function sync(event: StorageEvent) {
      if (event.key !== storageKey) return;
      try {
        setPending(readPending(storageKey));
      } catch {
        /* set a visible error before the next submission */
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [allowed, storageKey]);

  const responseAge = useReceiptAge(overview.dataUpdatedAt, now);
  const positions =
    current?.positions.map(position => {
      const estimatedServerNow = Math.max(now, current.valuedAt + responseAge);
      const fresh =
        !overview.isError &&
        responseAge < 7500 &&
        position.markValidUntil !== null &&
        estimatedServerNow < position.markValidUntil &&
        quotes.some(q => q.symbol === position.symbol && q.state === "live");
      return fresh ? position : { ...position, mark: null, unrealized: null };
    }) ?? [];
  const fullyMarked =
    current &&
    !overview.isError &&
    positions.every(position => position.mark !== null);

  async function togglePause() {
    if (!current) return;
    setFeedback(null);
    try {
      const result = await pause.mutateAsync({ paused: !current.paused });
      void cache.lens.paper.invalidate();
      setFeedback({
        text: result.paused
          ? "Paper fills paused."
          : "Paper fills resumed. Other risk checks still apply.",
        good: true,
      });
    } catch {
      setFeedback({
        text: "Could not update Pause. Refresh and check the current setting.",
        good: false,
      });
    }
  }

  async function processTicket(action: "submit" | "check" | "close") {
    if (!allowed || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      let ticket: PaperOrderInput | null;
      try {
        ticket = readPending(storageKey);
      } catch {
        setFeedback({
          text: "This browser could not read the saved paper ticket. Check the journal before proceeding. No new ticket was sent.",
          good: false,
        });
        return;
      }
      if (ticket) setPending(ticket);
      if (pending && ticket?.requestId !== pending.requestId) {
        setPending(ticket);
        void cache.lens.paper.invalidate();
        setFeedback({
          text: "The saved ticket changed in another tab. Review the journal before submitting again.",
          good: false,
        });
        return;
      }
      if (!pending && ticket) {
        setFeedback({
          text: "An earlier ticket needs reconciliation. Check its result or close it without a fill.",
          good: false,
        });
        return;
      }
      if (!ticket) {
        if (
          action !== "submit" ||
          !current ||
          overview.isError ||
          !Number.isInteger(qty) ||
          qty < 1 ||
          qty > PAPER_MAX_SHARES
        )
          return;
        ticket = {
          requestId: crypto.randomUUID(),
          symbol,
          side,
          quantity: qty,
        };
        try {
          localStorage.setItem(storageKey, JSON.stringify(ticket));
        } catch {
          setFeedback({
            text: "This browser could not save a retry ID. No ticket was sent. Enable site storage and try again.",
            good: false,
          });
          return;
        }
        setPending(ticket);
      }
      const result =
        action === "check"
          ? await cache.lens.paperTicket.fetch(
              { requestId: ticket.requestId },
              { staleTime: 0 }
            )
          : action === "close"
            ? await close.mutateAsync(ticket)
            : await order.mutateAsync(ticket);
      if (!result) {
        setFeedback({
          text: "No result is recorded yet. That does not prove the original request stopped. Retry the identical ticket or close it without a fill.",
          good: false,
        });
        return;
      }
      if (
        result.requestId !== ticket.requestId ||
        result.symbol !== ticket.symbol ||
        result.side !== ticket.side ||
        result.quantity !== ticket.quantity
      )
        throw new Error("Ticket result does not match");
      if (readPending(storageKey)?.requestId === ticket.requestId)
        localStorage.removeItem(storageKey);
      setPending(readPending(storageKey));
      showResult(result);
      void cache.lens.paper.invalidate();
    } catch {
      setFeedback({
        text: "The ticket could not be confirmed. Check its status or close this same request ID rather than submitting a new ticket.",
        good: false,
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  function showResult(result: PaperEvent) {
    setFeedback({
      text:
        result.outcome === "filled"
          ? `Simulated ${result.side} · ${result.quantity} ${result.symbol} at ${money(result.price)}. Fee: ${money(result.fee)}.`
          : `Blocked · ${result.reason}`,
      good: result.outcome === "filled",
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void processTicket("submit");
  }

  if (!signedIn || !allowed)
    return (
      <section className="lens-card access-card">
        <span className="section-icon">
          <LockKeyhole size={22} />
        </span>
        <h2>Private paper workspace</h2>
        <p>
          {signedIn
            ? "Only the Manus account configured as the owner can open the paper desk."
            : "Sign in to open your private virtual balance and paper-trade journal."}
        </p>
        <button
          className="lens-btn primary"
          type="button"
          onClick={signedIn ? openSetup : signIn}
        >
          {signedIn ? "See setup" : "Sign in with Manus"}{" "}
          <ArrowUpRight size={14} />
        </button>
      </section>
    );

  return (
    <div className="paper-workspace">
      <div className="benchmarks paper-metrics">
        <div className="lens-card benchmark">
          <span className="benchmark-label">
            <span className="metric-icon">
              <Wallet size={15} />
            </span>{" "}
            VIRTUAL CASH
          </span>
          <div className="benchmark-reading">
            <strong>{money(current?.cash)}</strong>
            <span className="delta">INR</span>
          </div>
        </div>
        <div className="lens-card benchmark">
          <span className="benchmark-label">
            <span className="metric-icon">
              <IndianRupee size={15} />
            </span>{" "}
            MARKED EQUITY
          </span>
          <div className="benchmark-reading">
            <strong>{money(fullyMarked ? current.equity : null)}</strong>
            <span className="delta">
              {current && !fullyMarked ? "MARKS UNAVAILABLE" : "PAPER"}
            </span>
          </div>
        </div>
        <div className="lens-card benchmark">
          <span className="benchmark-label">
            <span className="metric-icon">
              <ArrowUpRight size={15} />
            </span>{" "}
            REALIZED P&L
          </span>
          <div className="benchmark-reading">
            <strong
              className={
                current?.realized
                  ? current.realized > 0
                    ? "positive"
                    : "negative"
                  : ""
              }
            >
              {money(current?.realized)}
            </strong>
            <span className="delta">EST. NET</span>
          </div>
        </div>
      </div>
      {overview.error && (
        <div className="lens-note caution" role="alert">
          The paper ledger is temporarily unavailable.{" "}
          <button type="button" onClick={() => overview.refetch()}>
            Retry
          </button>
        </div>
      )}
      <div className="paper-grid">
        <section
          className="lens-card paper-ticket"
          aria-labelledby="paper-ticket-heading"
        >
          <div className="panel-title secondary-title">
            <span className="section-icon">
              <ClipboardList size={18} />
            </span>
            <div>
              <h2 id="paper-ticket-heading">Paper ticket</h2>
              <p>Virtual cash only · long-only NSE equities</p>
            </div>
            <span className="lens-chip plain-chip">SIMULATION</span>
          </div>
          <form onSubmit={submit} className="ticket-form">
            <div className="side-toggle" role="group" aria-label="Paper side">
              <button
                type="button"
                className={side === "buy" ? "on buy" : ""}
                aria-pressed={side === "buy"}
                disabled={Boolean(pending) || busy}
                onClick={() => {
                  setSide("buy");
                  setFeedback(null);
                }}
              >
                <ArrowUpRight size={15} /> Paper buy
              </button>
              <button
                type="button"
                className={side === "sell" ? "on sell" : ""}
                aria-pressed={side === "sell"}
                disabled={Boolean(pending) || busy}
                onClick={() => {
                  setSide("sell");
                  setFeedback(null);
                }}
              >
                <ArrowDownLeft size={15} /> Paper sell
              </button>
            </div>
            <div className="ticket-fields">
              <label>
                Symbol
                <select
                  className="lens-select"
                  value={symbol}
                  disabled={Boolean(pending) || busy}
                  onChange={e => {
                    setSymbol(e.target.value);
                    setFeedback(null);
                  }}
                >
                  {equities.map(i => (
                    <option key={i.symbol} value={i.symbol}>
                      {i.symbol}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Shares
                <input
                  type="number"
                  min="1"
                  step="1"
                  max={PAPER_MAX_SHARES}
                  value={quantity}
                  disabled={Boolean(pending) || busy}
                  onChange={e => {
                    setQuantity(e.target.value);
                    setFeedback(null);
                  }}
                  required
                />
              </label>
            </div>
            <p className="ticket-market">
              <span>{side === "buy" ? "Displayed ask" : "Displayed bid"}</span>
              <strong>
                {money(
                  paperQuote
                    ? side === "buy"
                      ? paperQuote.ask
                      : paperQuote.bid
                    : null
                )}
              </strong>
            </p>
            {!paperQuote && (
              <p className="lens-note caution">
                <Ban size={15} /> No fresh two-sided book. A new paper fill will
                be blocked.
              </p>
            )}
            {pending && (
              <div className="pending-ticket">
                <p className="lens-note">
                  Unresolved ticket · <code>{pending.requestId}</code>. The
                  price is not locked. A retry can fill at a new quote if the
                  original request did not commit.
                </p>
                <div className="pending-actions">
                  <button
                    className="lens-btn"
                    type="button"
                    disabled={busy}
                    onClick={() => void processTicket("check")}
                  >
                    Check result
                  </button>
                  <button
                    className="lens-btn"
                    type="button"
                    disabled={busy}
                    onClick={() => void processTicket("close")}
                  >
                    Close if not filled
                  </button>
                </div>
              </div>
            )}
            {feedback && (
              <p
                className={`lens-note ${feedback.good ? "ok" : "caution"}`}
                role="status"
              >
                {feedback.text}
              </p>
            )}
            <button
              className="lens-btn primary paper-submit"
              type="submit"
              disabled={
                busy ||
                (!pending &&
                  (!current ||
                    overview.isError ||
                    !Number.isInteger(qty) ||
                    qty < 1 ||
                    qty > PAPER_MAX_SHARES))
              }
            >
              {busy ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <IndianRupee size={16} />
              )}{" "}
              {pending ? "Retry same paper ticket" : "Check & simulate fill"}{" "}
              <ArrowUpRight size={15} />
            </button>
          </form>
        </section>
        <section
          className="lens-card paper-risk"
          aria-labelledby="paper-risk-heading"
        >
          <div className="panel-title secondary-title">
            <span className="section-icon">
              <ShieldCheck size={18} />
            </span>
            <div>
              <h2 id="paper-risk-heading">Risk controls</h2>
              <p>Checked before a hypothetical fill</p>
            </div>
          </div>
          <div className="risk-list">
            <div>
              <span>Per-symbol / gross exposure</span>
              <strong>20% / 50%</strong>
            </div>
            <div>
              <span>Modeled risk per entry</span>
              <strong>0.5%</strong>
            </div>
            <div>
              <span>Daily paper loss threshold</span>
              <strong>2%</strong>
            </div>
            <div>
              <span>Observed daily loss</span>
              <strong>
                {percent(fullyMarked ? current.dayLossPct : null)}
              </strong>
            </div>
            <div>
              <span>Spread / top-level size caps</span>
              <strong>{"<35 bps"} / 10%</strong>
            </div>
            <div>
              <span>Fee / slippage estimates per side</span>
              <strong>15 / 5 bps</strong>
            </div>
          </div>
          <p className="paper-risk-help">
            A daily lock stops new buys; fresh exits may still reduce exposure.
            Pause stops all paper fills. A modeled reference stop is not an
            executed stop.
          </p>
          <button
            className="lens-btn"
            type="button"
            onClick={togglePause}
            disabled={!current || overview.isError || pause.isPending}
          >
            {current?.paused ? <Play size={15} /> : <Pause size={15} />}{" "}
            {current?.paused ? "Resume paper fills" : "Pause paper fills"}
          </button>
          {current?.dayLocked && (
            <p className="lens-note caution" role="status">
              Daily paper loss lock is active.
            </p>
          )}
        </section>
      </div>
      <section className="lens-card paper-ledger">
        <div className="panel-title secondary-title">
          <span className="section-icon">
            <Wallet size={17} />
          </span>
          <div>
            <h2>Paper positions</h2>
            <p>Marked to a fresh displayed bid where available</p>
          </div>
          <span className="lens-chip plain-chip">
            UNREALIZED: {money(fullyMarked ? current.unrealized : null)}
          </span>
        </div>
        {positions.length ? (
          <div className="table-scroll">
            <table className="lens-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th className="num">Shares</th>
                  <th className="num">Average basis</th>
                  <th className="num">Fresh mark</th>
                  <th className="num">Unrealized P&L</th>
                </tr>
              </thead>
              <tbody>
                {positions.map(position => (
                  <tr key={position.symbol}>
                    <td>{position.symbol}</td>
                    <td className="num">{position.quantity}</td>
                    <td className="num">{money(position.avgPrice)}</td>
                    <td className="num">{money(position.mark)}</td>
                    <td className="num">{money(position.unrealized)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ledger-empty">
            {overview.isLoading
              ? "Loading paper positions…"
              : current
                ? "No open paper positions."
                : "Positions unavailable."}
          </div>
        )}
      </section>
      <section className="lens-card paper-ledger">
        <div className="panel-title secondary-title">
          <span className="section-icon">
            <ClipboardList size={17} />
          </span>
          <div>
            <h2>Paper journal</h2>
            <p>Recent simulated fills and risk denials · IST</p>
          </div>
        </div>
        {current?.events.length ? (
          <div className="table-scroll">
            <table className="lens-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Ticket</th>
                  <th>Result</th>
                  <th>Reason</th>
                  <th className="num">Simulated price</th>
                  <th className="num">Fee</th>
                </tr>
              </thead>
              <tbody>
                {current.events.map(event => (
                  <tr key={event.id}>
                    <td className="mono">{dayTime.format(event.at)}</td>
                    <td>
                      {event.side} {event.quantity} {event.symbol}
                      <small className="mono" title={event.requestId}>
                        ID {event.requestId.slice(0, 8)}
                      </small>
                    </td>
                    <td
                      className={
                        event.outcome === "filled" ? "positive" : "negative"
                      }
                    >
                      {event.outcome}
                    </td>
                    <td>
                      {event.reason}
                      {event.quoteAt ? (
                        <small>
                          Quote: {dayTime.format(event.quoteAt)} IST
                        </small>
                      ) : null}
                    </td>
                    <td className="num">{money(event.price)}</td>
                    <td className="num">{money(event.fee)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ledger-empty">
            {overview.isLoading
              ? "Loading the paper journal…"
              : current
                ? "No tickets have been submitted to the simulator."
                : "Journal unavailable."}
          </div>
        )}
      </section>
    </div>
  );
}
