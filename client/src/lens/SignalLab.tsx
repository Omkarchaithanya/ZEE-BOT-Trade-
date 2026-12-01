import {
  ArrowUpRight,
  ChartNoAxesCombined,
  CircleDashed,
  FlaskConical,
  LockKeyhole,
  Radio,
  TrendingUp,
  Waves,
  Zap,
} from "lucide-react";
import { INSTRUMENTS, type Instrument } from "@shared/lensMarket";
import { STRATEGIES, type Signal, type StrategyId } from "@shared/lensStrategy";
import { Link } from "wouter";
import { dayTime } from "./format";

const icons = { trend: TrendingUp, breakout: Zap, reversion: Waves };
const labels: Record<Signal["status"], string> = {
  enter: "Entry rule met",
  exit: "Exit rule met",
  wait: "No signal",
  warming: "Warming up",
  unavailable: "Unavailable",
};

export function SignalPreview({
  signal,
  instrument,
}: {
  signal?: Signal;
  instrument: Instrument;
}) {
  return (
    <section
      className="lens-card signal-preview"
      aria-labelledby="signal-preview-heading"
    >
      <div className="panel-title secondary-title">
        <span className="section-icon">
          <TrendingUp size={16} />
        </span>
        <div>
          <h2 id="signal-preview-heading">Trend Signal</h2>
          <p>{instrument.symbol} · completed 1-minute bars</p>
        </div>
        <span
          className={`lens-chip signal-chip signal-${signal?.status ?? "unavailable"}`}
        >
          {labels[signal?.status ?? "unavailable"]}
        </span>
      </div>
      <div className="signal-body">
        <strong>{signal?.rule ?? "Fresh feed required"}</strong>
        <p>
          {signal?.reason ??
            "Waiting for verified live data and completed candles."}
        </p>
        {signal?.asOf && (
          <small className="mono">
            Input closed · {dayTime.format(signal.asOf)} IST
          </small>
        )}
      </div>
      <Link href="/strategies" className="card-link">
        Open Signal Lab <ArrowUpRight size={14} />
      </Link>
    </section>
  );
}

export function SignalLab({
  instrument,
  select,
  signals,
  continuous,
}: {
  instrument: Instrument;
  select: (symbol: string) => void;
  signals?: Record<StrategyId, Signal>;
  continuous: number;
}) {
  return (
    <div className="signal-lab">
      <div className="lens-card lab-context">
        <span className="section-icon">
          <ChartNoAxesCombined size={19} />
        </span>
        <div>
          <strong>{instrument.symbol}</strong>
          <p>
            {instrument.name} · {continuous} consecutive completed 1-minute bars
          </p>
        </div>
        <select
          aria-label="Signal lab instrument"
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
      </div>
      <div className="strategy-grid">
        {STRATEGIES.map((strategy, i) => {
          const Icon = icons[strategy.id];
          const current = signals?.[strategy.id];
          return (
            <section
              className="lens-card strategy-card"
              key={strategy.id}
              aria-label={strategy.name}
            >
              <div className="strategy-top">
                <span className="section-icon">
                  <Icon size={20} />
                </span>
                <span className="eyebrow">
                  RULE {String(i + 1).padStart(2, "0")}
                </span>
              </div>
              <h2>{strategy.name}</h2>
              <p>{strategy.description}</p>
              <div className="strategy-result">
                <span
                  className={`lens-chip signal-chip signal-${current?.status ?? "unavailable"}`}
                >
                  <CircleDashed size={12} />
                  {labels[current?.status ?? "unavailable"]}
                </span>
                <strong>{current?.rule ?? "Fresh feed required"}</strong>
                <p>
                  {current?.reason ??
                    "Waiting for verified live data and completed candles."}
                </p>
                {current?.asOf && (
                  <small>{dayTime.format(current.asOf)} IST</small>
                )}
              </div>
            </section>
          );
        })}
        <section
          className="lens-card strategy-card locked"
          aria-label="LLP disabled"
        >
          <div className="strategy-top">
            <span className="section-icon">
              <LockKeyhole size={19} />
            </span>
            <span className="eyebrow">NOT CONFIGURED</span>
          </div>
          <h2>LLP / Liquidity Levels</h2>
          <p>
            LLP stays disabled until its entry, exit, timeframe, invalidation,
            and liquidity rules are specified.
          </p>
          <div className="strategy-result">
            <span className="lens-chip plain-chip">DISABLED</span>
            <p>
              Displayed quotes are observations, not evidence of hidden orders
              or guaranteed fills.
            </p>
          </div>
        </section>
      </div>
      <div className="lens-card lab-context lab-foot">
        <span className="section-icon">
          <Radio size={18} />
        </span>
        <div>
          <strong>Signals are observations, not orders.</strong>
          <p>
            Only completed in-session bars are used here. For performance
            testing with costs and a later holdout, use the separate historical
            workspace.
          </p>
        </div>
        <Link href="/research" className="lens-btn">
          <FlaskConical size={15} /> Backtest Lab <ArrowUpRight size={14} />
        </Link>
      </div>
    </div>
  );
}
