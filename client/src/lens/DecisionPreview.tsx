import { useState } from "react";
import { ArrowDownRight, BookOpen, Eye, Radio, Wallet } from "lucide-react";
import { AGENT_UNIVERSE } from "@shared/lensAgent";
import { LIVE_AGENT_CAPS } from "@shared/liveExecution";
import { STRATEGIES, type Signal, type StrategyId } from "@shared/lensStrategy";
import {
  capOnlyQuantity,
  readPreviewCap,
  readPreviewMarket,
  type PreviewAccess,
  type PreviewMarket,
} from "./decisionPreviewModel";
import { dayTime, decimal, money } from "./format";
import "./decisionPreview.css";

const ruleLabel: Record<Signal["status"], string> = {
  enter: "Entry condition met",
  exit: "Exit condition met",
  wait: "No condition met",
  warming: "Rule warming up",
  unavailable: "Rule unavailable",
};
const ist = (at: number) => `${dayTime.format(at)} IST`;

export default function DecisionPreview({
  access,
  market,
  selectSymbol,
}: {
  access: PreviewAccess;
  market: PreviewMarket;
  selectSymbol: (symbol: string) => void;
}) {
  const [strategy, setStrategy] = useState<StrategyId>("trend");
  const [capText, setCapText] = useState("2000");
  const rule = STRATEGIES.find(item => item.id === strategy)!;
  const reading = readPreviewMarket(market, access, strategy);
  const observation = reading.kind === "observed" ? reading : null;
  const signal = observation?.signal;
  const cap = readPreviewCap(capText);
  const quantity = capOnlyQuantity(cap, observation?.book?.askPaise ?? null);

  return (
    <section
      className="lens-card decision-preview"
      id="decision-preview"
      aria-labelledby="preview-heading"
    >
      <div className="preview-heading">
        <div>
          <span className="eyebrow">LIVE AGENT / RULE WALKTHROUGH</span>
          <h3 id="preview-heading">Decision Preview</h3>
          <p>
            Choose a stock, a fixed rule and a budget to see what the agent
            checks. This panel never starts a run or places an order.
          </p>
        </div>
        <span className="preview-mode">
          <Eye size={14} aria-hidden="true" /> READ ONLY
        </span>
      </div>

      <div
        className="preview-controls"
        role="group"
        aria-label="Decision Preview settings"
        aria-describedby="preview-settings-note"
      >
        <label htmlFor="preview-symbol">
          NSE cash stock
          <select
            id="preview-symbol"
            className="lens-select"
            value={market.symbol}
            onChange={event => selectSymbol(event.target.value)}
          >
            {AGENT_UNIVERSE.map(item => (
              <option key={item.symbol} value={item.symbol}>
                {item.symbol} · {item.name}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="preview-strategy">
          Fixed strategy
          <select
            id="preview-strategy"
            className="lens-select"
            value={strategy}
            onChange={event => setStrategy(event.target.value as StrategyId)}
          >
            {STRATEGIES.map(item => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.caption}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="preview-cap">
          Preview order cap · ₹
          <input
            id="preview-cap"
            type="number"
            min={1}
            max={LIVE_AGENT_CAPS.maxOrderRupees}
            step={1}
            value={capText}
            aria-invalid={cap === null}
            aria-describedby="preview-settings-note preview-cap-detail"
            onChange={event => setCapText(event.target.value)}
          />
        </label>
      </div>
      <p className="preview-settings-note" id="preview-settings-note">
        Preview settings are separate from real-run settings. The cap is not a
        deposit, balance, or maximum loss.
      </p>

      <ol className="preview-stages" aria-label="Decision checks">
        <li>
          <h4>
            <Radio size={15} aria-hidden="true" /> <span>01</span> Observe NSE
          </h4>
          {reading.kind === "observed" ? (
            <>
              <strong className="preview-primary">
                {money(reading.price)} <small>last trade</small>
              </strong>
              <p>
                {reading.source} · {ist(reading.trade.lastTradeAt)}
                <br />
                Provider-reported trade time
              </p>
              {reading.book ? (
                <p>
                  Bid {money(reading.book.bidPaise / 100)} · Ask{" "}
                  {money(reading.book.askPaise / 100)}
                  <br />
                  Spread {decimal.format(reading.book.spreadBps)} bps ·
                  displayed book only
                </p>
              ) : (
                <p>
                  No verified two-sided book. Last trade alone cannot support an
                  order.
                </p>
              )}
              <details className="preview-clocks">
                <summary>Input timestamps</summary>
                <p>
                  Provider packet: {ist(reading.trade.packetAt)}
                  <br />
                  Server receipt: {ist(reading.trade.receiptAt)}
                </p>
              </details>
            </>
          ) : (
            <>
              <strong className="preview-primary">{reading.label}</strong>
              <p>{reading.reason}</p>
            </>
          )}
        </li>
        <li>
          <h4>
            <BookOpen size={15} aria-hidden="true" /> <span>02</span> Read the
            rule
          </h4>
          <strong className="preview-primary">
            {signal ? ruleLabel[signal.status] : rule.name}
          </strong>
          {signal ? (
            <p>
              {signal.reason}
              <br />
              Close: {money(signal.close)} · {ist(signal.closeAt)}
              <br />
              {signal.sampleBars} contiguous completed minutes available
            </p>
          ) : (
            <p>
              {observation
                ? "Waiting for a current, confirmed one-minute close. No rule result shown."
                : "No current rule result. Here is the rule the agent uses."}
            </p>
          )}
          <p className="preview-rule">{rule.description}</p>
        </li>
        <li>
          <h4>
            <Wallet size={15} aria-hidden="true" /> <span>03</span> Check the
            cap
          </h4>
          <strong className="preview-primary">
            {quantity === null
              ? cap === null
                ? "Cap unavailable"
                : `${money(cap)} cap`
              : quantity === 0
                ? "No whole share fits"
                : `${quantity} whole ${quantity === 1 ? "share" : "shares"} at most`}
          </strong>
          <p id="preview-cap-detail">
            {cap === null
              ? `Enter a whole-rupee cap from ₹1 to ${money(LIVE_AGENT_CAPS.maxOrderRupees)}.`
              : quantity === null
                ? `No current ask. With one, this shows the cap-only ceiling, up to ${LIVE_AGENT_CAPS.maxQuantity} shares.`
                : `At the displayed ask under a ${money(cap)} cap. This is a ceiling, not an order size.`}
          </p>
          <p className="preview-rule">
            A real order also needs enough broker cash for the order and cost
            reserve, remaining loss budget and sufficient displayed depth. A low
            cap can mean no trade.
          </p>
        </li>
      </ol>

      <div className="preview-transition">
        <div>
          <strong>A rule result is not an order.</strong>
          <p>
            Only an approved live run can act. A rule-based order needs a
            completed minute wholly after Start. The server rechecks the book,
            broker and risk limits before placing an order. It can wait, buy or
            attempt to exit only positions backed by its own confirmed fills.
          </p>
        </div>
        <nav aria-label="Real run receipts">
          <a href="#live-decision-receipt">
            Actual decisions <ArrowDownRight size={13} aria-hidden="true" />
          </a>
          <a href="#live-broker-receipts">
            Broker receipts <ArrowDownRight size={13} aria-hidden="true" />
          </a>
        </nav>
      </div>

      <details className="preview-coverage">
        <summary>
          <strong>What can it trade?</strong>
          <span>
            NSE cash delivery only · Options and futures not supported
          </span>
        </summary>
        <div className="preview-coverage-content">
          <p>
            <strong>Implemented, activation required.</strong> Cash-funded,
            whole-share delivery limit orders on one allowlisted NSE stock per
            run. No leverage, intraday product, short selling, ETF, or other
            venue routing.
          </p>
          <p>
            <strong>Not implemented.</strong> NSE options and futures, currency
            and commodity contracts, gold, U.S. stocks and crypto. The agent
            also cannot invent or activate new strategies by itself.
          </p>
          <p>
            <strong>About ₹2,000 and options.</strong> One bought lot costs the
            live premium per unit × the specific contract’s lot size plus
            charges. ₹2,000 does not guarantee an affordable contract; a cheap
            premium is not a reason to trade. Futures and option writing require
            margin. Stock options can have delivery obligations at expiry.{" "}
            <a
              href="https://www.nseindia.com/products-services/equity-derivatives-individual-securities"
              target="_blank"
              rel="noreferrer"
            >
              NSE contract specs
            </a>{" "}
            ·{" "}
            <a
              href="https://upstox.com/futures-and-options-trading/"
              target="_blank"
              rel="noreferrer"
            >
              Upstox margin and risks
            </a>
          </p>
        </div>
      </details>
    </section>
  );
}
