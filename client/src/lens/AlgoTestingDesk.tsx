import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  FlaskConical,
  Play,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Swords,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";
import {
  ALGO_INDICATOR_META,
  ALGO_OPERATORS,
  type AlgoArenaResult,
  type AlgoBacktestResult,
  type AlgoCondition,
  type AlgoDiagnosisReport,
  type AlgoIndicatorType,
  type AlgoOperator,
  type AlgoRiskConfig,
  type AlgoStrategySpec,
  type ParsedTraderAlgoResult,
} from "../../../shared/algoLab";

type TabId = "backtest" | "import" | "arena" | "improve";

const QUICK_SYMBOLS = [
  "RELIANCE",
  "TCS",
  "HDFCBANK",
  "ICICIBANK",
  "SBIN",
  "NIFTY",
  "BANKNIFTY",
  "NVDA",
  "BTC-USD",
];

const TIMEFRAME_PRESETS: Array<{
  label: string;
  range: "5d" | "1mo" | "3mo" | "6mo" | "1y" | "2y" | "5y";
  interval: "5m" | "15m" | "1h" | "1d" | "1wk";
}> = [
  { label: "1Y · Daily", range: "1y", interval: "1d" },
  { label: "2Y · Daily", range: "2y", interval: "1d" },
  { label: "5Y · Daily", range: "5y", interval: "1d" },
  { label: "6M · Daily", range: "6mo", interval: "1d" },
  { label: "1M · 15m", range: "1mo", interval: "15m" },
  { label: "5D · 5m", range: "5d", interval: "5m" },
];

const ARENA_COLORS = [
  "var(--accent)",
  "#10b981",
  "#f59e0b",
  "#f43f5e",
  "#38bdf8",
  "#a3e635",
];

const SAMPLE_TRADER_ALGOS = [
  {
    trader: "Vikram (NSE F&O Scalper)",
    label: "Supertrend + VWAP + ADX",
    text: "Buy when price crosses above Supertrend and Close is above VWAP and ADX > 22 with high volume. Exit when price crosses below Supertrend. Stop loss 1.5 ATR, target 3R with trailing stop.",
  },
  {
    trader: "TradingView Pine Script",
    label: "EMA(8)/EMA(21) + RSI Pullback",
    text: "fast = ta.ema(close, 8)\nslow = ta.ema(close, 21)\nlongCond = ta.crossover(fast, slow) and ta.rsi(close, 14) > 54\nshortCond = ta.crossunder(fast, slow)\n// SL 2%, Target 1:2.5 RR",
  },
  {
    trader: "Smart Money Trader",
    label: "Order Block + VWAP + RVOL",
    text: "Enter long on Bullish Order Block retest when price is above VWAP and RVOL volume spike confirms institutional participation. Stop loss 1 ATR and take profit 2.5R.",
  },
];

const DEFAULT_RISK: AlgoRiskConfig = {
  initialCapital: 1_000_000,
  positionSizePct: 100,
  stopLossType: "ATR",
  stopLossValue: 1.5,
  takeProfitType: "RR",
  takeProfitValue: 2.5,
  trailingStopAtr: 0,
  maxHoldBars: 0,
  costModel: "INDIA_NSE_INTRADAY",
  customRoundTripBps: 5,
  slippageBps: 3,
};

const LOCAL_STORE_KEY = "zeebot_custom_algos_v1";

function fmtMoney(v: number, currency = "INR"): string {
  if (!Number.isFinite(v)) return "—";
  const p = currency === "INR" ? "₹" : currency === "USD" ? "$" : `${currency} `;
  return `${p}${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function fmtPct(v: number): string {
  if (!Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function fmtOp(op: AlgoOperator): string {
  switch (op) {
    case "GT":
      return ">";
    case "GTE":
      return "≥";
    case "LT":
      return "<";
    case "LTE":
      return "≤";
    case "CROSSES_ABOVE":
      return "crosses ↑";
    case "CROSSES_BELOW":
      return "crosses ↓";
  }
}

function fmtDate(ms: number): string {
  const d = new Date(ms + 330 * 60_000);
  return d.toISOString().slice(0, 16).replace("T", " ");
}

export default function AlgoTestingDesk() {
  const [, setLocation] = useLocation();
  const [tab, setTab] = useState<TabId>("backtest");
  const [symbol, setSymbol] = useState("RELIANCE");
  const [tfIdx, setTfIdx] = useState(0); // 1Y · Daily
  const [costModel, setCostModel] =
    useState<AlgoRiskConfig["costModel"]>("INDIA_NSE_INTRADAY");

  const [localAlgos, setLocalAlgos] = useState<AlgoStrategySpec[]>(() => {
    try {
      const raw = localStorage.getItem(LOCAL_STORE_KEY);
      return raw ? (JSON.parse(raw) as AlgoStrategySpec[]) : [];
    } catch {
      return [];
    }
  });

  const presetsQuery = trpc.algolab.presets.useQuery(undefined, {
    staleTime: 60_000,
  });
  const saveAlgoMut = trpc.algolab.saveAlgo.useMutation({
    onSuccess: () => presetsQuery.refetch(),
  });
  const deleteAlgoMut = trpc.algolab.deleteAlgo.useMutation({
    onSuccess: () => presetsQuery.refetch(),
  });

  const allStrategies = useMemo(() => {
    const map = new Map<string, AlgoStrategySpec>();
    for (const p of presetsQuery.data?.presets ?? []) map.set(p.id, p);
    for (const c of presetsQuery.data?.custom ?? []) map.set(c.id, c);
    for (const l of localAlgos) {
      if (!map.has(l.id)) map.set(l.id, l);
    }
    return Array.from(map.values());
  }, [presetsQuery.data, localAlgos]);

  const [activeStrategy, setActiveStrategy] = useState<AlgoStrategySpec | null>(
    null
  );
  const [risk, setRisk] = useState<AlgoRiskConfig>(DEFAULT_RISK);
  const [showRuleEditor, setShowRuleEditor] = useState(false);

  // Results state
  const [btResult, setBtResult] = useState<AlgoBacktestResult | null>(null);
  const [arenaResult, setArenaResult] = useState<AlgoArenaResult | null>(null);
  const [diagResult, setDiagResult] = useState<AlgoDiagnosisReport | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Import tab state
  const [importTraderName, setImportTraderName] = useState("External Trader");
  const [importText, setImportText] = useState(SAMPLE_TRADER_ALGOS[0].text);
  const [parsedImport, setParsedImport] =
    useState<ParsedTraderAlgoResult | null>(null);

  // Arena selection state
  const [arenaIds, setArenaIds] = useState<string[]>([
    "preset-ema-rsi-momentum",
    "preset-supertrend-adx",
    "preset-orderblock-retest",
    "preset-donchian-turtle",
  ]);

  const runBacktestMut = trpc.algolab.runBacktest.useMutation({
    onSuccess: data => {
      setBtResult(data);
      setStatusMsg(null);
    },
    onError: err => setStatusMsg(err.message),
  });

  const compareMut = trpc.algolab.compare.useMutation({
    onSuccess: data => {
      setArenaResult(data);
      setStatusMsg(null);
    },
    onError: err => setStatusMsg(err.message),
  });

  const parseMut = trpc.algolab.parseTraderAlgo.useMutation({
    onSuccess: data => {
      setParsedImport(data);
      setStatusMsg(null);
    },
    onError: err => setStatusMsg(err.message),
  });

  const diagnoseMut = trpc.algolab.diagnoseAndImprove.useMutation({
    onSuccess: data => {
      setDiagResult(data);
      setStatusMsg(null);
    },
    onError: err => setStatusMsg(err.message),
  });

  // Select first preset on initial load and auto-run a live backtest
  useEffect(() => {
    if (!activeStrategy && allStrategies.length > 0) {
      const first = allStrategies[0];
      setActiveStrategy(first);
      const mergedRisk: AlgoRiskConfig = {
        ...DEFAULT_RISK,
        ...(first.defaultRisk ?? {}),
        costModel,
      };
      setRisk(mergedRisk);
      const tf = TIMEFRAME_PRESETS[tfIdx];
      runBacktestMut.mutate({
        symbol,
        range: tf.range,
        interval: tf.interval,
        strategy: first,
        risk: mergedRisk,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allStrategies.length]);

  const tf = TIMEFRAME_PRESETS[tfIdx];

  const selectStrategy = (s: AlgoStrategySpec) => {
    setActiveStrategy(s);
    setRisk(prev => ({
      ...prev,
      ...(s.defaultRisk ?? {}),
      costModel,
    }));
  };

  const triggerBacktest = (
    overrideStrategy?: AlgoStrategySpec,
    overrideRisk?: AlgoRiskConfig,
    overrideSymbol?: string
  ) => {
    const strat = overrideStrategy ?? activeStrategy;
    if (!strat) return;
    const rk = { ...(overrideRisk ?? risk), costModel };
    runBacktestMut.mutate({
      symbol: (overrideSymbol ?? symbol).trim() || "RELIANCE",
      range: tf.range,
      interval: tf.interval,
      strategy: strat,
      risk: rk,
    });
  };

  const persistAlgo = (spec: AlgoStrategySpec) => {
    const clean: AlgoStrategySpec = {
      ...spec,
      isCustom: true,
      createdAt: Date.now(),
    };
    const nextLocal = [
      clean,
      ...localAlgos.filter(a => a.id !== clean.id),
    ].slice(0, 40);
    setLocalAlgos(nextLocal);
    try {
      localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(nextLocal));
    } catch {
      // ignore quota
    }
    saveAlgoMut.mutate(clean);
    setStatusMsg(`Saved "${clean.name}" to your Strategy Library.`);
  };

  const removeCustomAlgo = (id: string) => {
    const nextLocal = localAlgos.filter(a => a.id !== id);
    setLocalAlgos(nextLocal);
    try {
      localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(nextLocal));
    } catch {
      // ignore
    }
    deleteAlgoMut.mutate({ id });
  };

  const exportStrategyJson = (spec: AlgoStrategySpec) => {
    const blob = new Blob([JSON.stringify(spec, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${spec.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const updateLongCondition = (
    idx: number,
    patch: Partial<AlgoCondition>
  ) => {
    if (!activeStrategy?.longEntry) return;
    const conds = activeStrategy.longEntry.conditions.map((c, i) =>
      i === idx ? { ...c, ...patch } : c
    );
    setActiveStrategy({
      ...activeStrategy,
      longEntry: { ...activeStrategy.longEntry, conditions: conds },
    });
  };

  const addLongCondition = () => {
    if (!activeStrategy) return;
    const existing = activeStrategy.longEntry?.conditions ?? [];
    const nextCond: AlgoCondition = {
      left: { indicator: "RSI", period: 14 },
      op: "GT",
      right: { indicator: "CONST", value: 50 },
    };
    setActiveStrategy({
      ...activeStrategy,
      longEntry: {
        mode: activeStrategy.longEntry?.mode ?? "ALL",
        conditions: [...existing, nextCond],
      },
    });
  };

  const removeLongCondition = (idx: number) => {
    if (!activeStrategy?.longEntry) return;
    const conds = activeStrategy.longEntry.conditions.filter((_, i) => i !== idx);
    if (conds.length === 0) return;
    setActiveStrategy({
      ...activeStrategy,
      longEntry: { ...activeStrategy.longEntry, conditions: conds },
    });
  };

  const triggerArena = () => {
    const chosen = allStrategies.filter(s => arenaIds.includes(s.id)).slice(0, 6);
    if (chosen.length < 2) {
      setStatusMsg("Select at least 2 strategies to run a Head-to-Head Arena.");
      return;
    }
    compareMut.mutate({
      symbol: symbol.trim() || "RELIANCE",
      range: tf.range,
      interval: tf.interval,
      strategies: chosen,
      risk: { ...risk, costModel },
    });
  };

  const triggerDiagnose = () => {
    if (!activeStrategy) return;
    diagnoseMut.mutate({
      symbol: symbol.trim() || "RELIANCE",
      range: tf.range,
      interval: tf.interval,
      strategy: activeStrategy,
      risk: { ...risk, costModel },
    });
  };

  const toggleArenaId = (id: string) => {
    setArenaIds(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id);
      if (prev.length >= 6) return prev;
      return [...prev, id];
    });
  };

  return (
    <div className="algo-desk">
      {/* Top Toolbar */}
      <div className="lens-card algo-toolbar">
        <div className="algo-bar-row">
          <div className="algo-symbol-group">
            <input
              className="algo-sym-input mono"
              value={symbol}
              onChange={e => setSymbol(e.target.value.toUpperCase())}
              onKeyDown={e => {
                if (e.key === "Enter") triggerBacktest();
              }}
              placeholder="NSE / Global symbol (e.g. RELIANCE)"
              aria-label="Backtest symbol"
            />
            <select
              className="algo-select mono"
              value={tfIdx}
              onChange={e => setTfIdx(Number(e.target.value))}
              aria-label="Timeframe"
            >
              {TIMEFRAME_PRESETS.map((p, idx) => (
                <option key={p.label} value={idx}>
                  {p.label}
                </option>
              ))}
            </select>
            <select
              className="algo-select mono"
              value={costModel}
              onChange={e =>
                setCostModel(e.target.value as AlgoRiskConfig["costModel"])
              }
              aria-label="India Cost Model"
            >
              <option value="INDIA_NSE_INTRADAY">NSE Intraday (0.05% RT)</option>
              <option value="INDIA_NSE_DELIVERY">NSE Delivery (0.25% RT)</option>
              <option value="ZERO_COST">Zero Cost (Raw Edge)</option>
            </select>
            <button
              type="button"
              className="lens-btn-primary"
              onClick={() =>
                tab === "arena"
                  ? triggerArena()
                  : tab === "improve"
                    ? triggerDiagnose()
                    : triggerBacktest()
              }
              disabled={
                runBacktestMut.isPending ||
                compareMut.isPending ||
                diagnoseMut.isPending
              }
            >
              <Play size={13} />{" "}
              {runBacktestMut.isPending ||
              compareMut.isPending ||
              diagnoseMut.isPending
                ? "Running…"
                : "Run Live Test"}
            </button>
          </div>

          <span className="ob-meta-chip ob-safe-chip">
            <ShieldAlert size={13} /> Hypothetical Backtest · Zero Live Orders
          </span>
        </div>

        <div className="algo-quick-chips">
          {QUICK_SYMBOLS.map(s => (
            <button
              key={s}
              type="button"
              className={`algo-chip mono ${symbol === s ? "active" : ""}`}
              onClick={() => {
                setSymbol(s);
                if (tab === "backtest") triggerBacktest(undefined, undefined, s);
              }}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="ob-tabs">
          <button
            type="button"
            className={`ob-tab ${tab === "backtest" ? "active" : ""}`}
            onClick={() => setTab("backtest")}
          >
            <FlaskConical size={13} /> Backtest &amp; Stress Test
          </button>
          <button
            type="button"
            className={`ob-tab ${tab === "import" ? "active" : ""}`}
            onClick={() => setTab("import")}
          >
            <Upload size={13} /> Import Trader&apos;s Algo
          </button>
          <button
            type="button"
            className={`ob-tab ${tab === "arena" ? "active" : ""}`}
            onClick={() => setTab("arena")}
          >
            <Swords size={13} /> Head-to-Head Arena ({arenaIds.length})
          </button>
          <button
            type="button"
            className={`ob-tab ${tab === "improve" ? "active" : ""}`}
            onClick={() => {
              setTab("improve");
              if (!diagResult && activeStrategy) triggerDiagnose();
            }}
          >
            <Sparkles size={13} /> Diagnose &amp; Improve
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="lens-card algo-banner">
          <Activity size={14} /> <span>{statusMsg}</span>
        </div>
      )}

      {/* TAB 1: BACKTEST & STRESS TEST */}
      {tab === "backtest" && (
        <div className="algo-main-split">
          {/* Left Rail: Strategy Library + Inline Rule & Risk Editor */}
          <div className="algo-left-col">
            <div className="lens-card algo-panel">
              <div className="algo-panel-head">
                <h3>Trader Strategy Library</h3>
                <span className="mono">{allStrategies.length} algos</span>
              </div>
              <div className="algo-strat-list">
                {allStrategies.map(s => {
                  const isSel = activeStrategy?.id === s.id;
                  return (
                    <div
                      key={s.id}
                      className={`algo-strat-item ${isSel ? "active" : ""}`}
                    >
                      <button
                        type="button"
                        className="algo-strat-btn"
                        onClick={() => {
                          selectStrategy(s);
                          triggerBacktest(s, {
                            ...risk,
                            ...(s.defaultRisk ?? {}),
                            costModel,
                          });
                        }}
                      >
                        <div className="algo-strat-top">
                          <strong>{s.name}</strong>
                          <span className="ob-sector-tag">{s.category}</span>
                        </div>
                        <small>
                          by {s.author} · {s.direction} · {s.timeframeHint}
                        </small>
                      </button>
                      {s.isCustom && (
                        <button
                          type="button"
                          className="algo-icon-btn"
                          title="Delete custom algo"
                          onClick={() => removeCustomAlgo(s.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {activeStrategy && (
              <div className="lens-card algo-panel">
                <div className="algo-panel-head">
                  <h3>Risk &amp; Rule Controls</h3>
                  <button
                    type="button"
                    className="lens-btn-ghost"
                    onClick={() => setShowRuleEditor(v => !v)}
                  >
                    {showRuleEditor ? "Hide Rules" : "Edit Rules"}
                  </button>
                </div>

                <p className="ob-sub-copy">{activeStrategy.description}</p>

                <div className="algo-risk-grid">
                  <label>
                    <span>Direction</span>
                    <select
                      value={activeStrategy.direction}
                      onChange={e =>
                        setActiveStrategy({
                          ...activeStrategy,
                          direction: e.target.value as
                            | "LONG"
                            | "SHORT"
                            | "BOTH",
                        })
                      }
                    >
                      <option value="LONG">LONG only</option>
                      <option value="SHORT">SHORT only</option>
                      <option value="BOTH">LONG + SHORT</option>
                    </select>
                  </label>
                  <label>
                    <span>Capital (₹)</span>
                    <input
                      type="number"
                      min={10000}
                      step={50000}
                      value={risk.initialCapital}
                      onChange={e =>
                        setRisk({
                          ...risk,
                          initialCapital: Math.max(10000, Number(e.target.value)),
                        })
                      }
                    />
                  </label>
                  <label>
                    <span>Stop-Loss ({risk.stopLossType})</span>
                    <div className="algo-inline-pair">
                      <select
                        value={risk.stopLossType}
                        onChange={e =>
                          setRisk({
                            ...risk,
                            stopLossType: e.target.value as
                              | "ATR"
                              | "PERCENT"
                              | "NONE",
                          })
                        }
                      >
                        <option value="ATR">ATR×</option>
                        <option value="PERCENT">%</option>
                        <option value="NONE">Off</option>
                      </select>
                      <input
                        type="number"
                        step="0.25"
                        min="0.2"
                        max="25"
                        value={risk.stopLossValue}
                        onChange={e =>
                          setRisk({
                            ...risk,
                            stopLossValue: Number(e.target.value) || 1.5,
                          })
                        }
                      />
                    </div>
                  </label>
                  <label>
                    <span>Take-Profit ({risk.takeProfitType})</span>
                    <div className="algo-inline-pair">
                      <select
                        value={risk.takeProfitType}
                        onChange={e =>
                          setRisk({
                            ...risk,
                            takeProfitType: e.target.value as
                              | "RR"
                              | "PERCENT"
                              | "NONE",
                          })
                        }
                      >
                        <option value="RR">R-Mult</option>
                        <option value="PERCENT">%</option>
                        <option value="NONE">Signal</option>
                      </select>
                      <input
                        type="number"
                        step="0.25"
                        min="0.5"
                        max="25"
                        value={risk.takeProfitValue}
                        onChange={e =>
                          setRisk({
                            ...risk,
                            takeProfitValue: Number(e.target.value) || 2.5,
                          })
                        }
                      />
                    </div>
                  </label>
                  <label>
                    <span>Trailing Stop (ATR×)</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="10"
                      value={risk.trailingStopAtr}
                      onChange={e =>
                        setRisk({
                          ...risk,
                          trailingStopAtr: Math.max(0, Number(e.target.value)),
                        })
                      }
                    />
                  </label>
                  <label>
                    <span>Slippage (bps/side)</span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="50"
                      value={risk.slippageBps}
                      onChange={e =>
                        setRisk({
                          ...risk,
                          slippageBps: Math.max(0, Number(e.target.value)),
                        })
                      }
                    />
                  </label>
                </div>

                {showRuleEditor && activeStrategy.longEntry && (
                  <div className="algo-rule-box">
                    <div className="algo-panel-head">
                      <small className="mono">LONG ENTRY CONDITIONS (ALL MUST PASS)</small>
                      <button
                        type="button"
                        className="lens-btn-ghost"
                        onClick={addLongCondition}
                      >
                        <Plus size={12} /> Add Rule
                      </button>
                    </div>
                    {activeStrategy.longEntry.conditions.map((cond, idx) => (
                      <div key={idx} className="algo-cond-row">
                        <select
                          value={cond.left.indicator}
                          onChange={e =>
                            updateLongCondition(idx, {
                              left: {
                                ...cond.left,
                                indicator: e.target.value as AlgoIndicatorType,
                              },
                            })
                          }
                        >
                          {ALGO_INDICATOR_META.map(m => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                        {ALGO_INDICATOR_META.find(
                          m => m.id === cond.left.indicator
                        )?.needsPeriod && (
                          <input
                            type="number"
                            className="algo-tiny-num"
                            value={cond.left.period ?? 14}
                            onChange={e =>
                              updateLongCondition(idx, {
                                left: {
                                  ...cond.left,
                                  period: Math.max(1, Number(e.target.value)),
                                },
                              })
                            }
                          />
                        )}
                        <select
                          value={cond.op}
                          onChange={e =>
                            updateLongCondition(idx, {
                              op: e.target.value as AlgoOperator,
                            })
                          }
                        >
                          {ALGO_OPERATORS.map(o => (
                            <option key={o} value={o}>
                              {fmtOp(o)}
                            </option>
                          ))}
                        </select>
                        <select
                          value={cond.right.indicator}
                          onChange={e =>
                            updateLongCondition(idx, {
                              right: {
                                ...cond.right,
                                indicator: e.target.value as AlgoIndicatorType,
                                value:
                                  e.target.value === "CONST"
                                    ? cond.right.value ?? 50
                                    : undefined,
                              },
                            })
                          }
                        >
                          {ALGO_INDICATOR_META.map(m => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                        {cond.right.indicator === "CONST" ? (
                          <input
                            type="number"
                            step="0.5"
                            className="algo-tiny-num"
                            value={cond.right.value ?? 0}
                            onChange={e =>
                              updateLongCondition(idx, {
                                right: {
                                  indicator: "CONST",
                                  value: Number(e.target.value),
                                },
                              })
                            }
                          />
                        ) : ALGO_INDICATOR_META.find(
                            m => m.id === cond.right.indicator
                          )?.needsPeriod ? (
                          <input
                            type="number"
                            className="algo-tiny-num"
                            value={cond.right.period ?? 21}
                            onChange={e =>
                              updateLongCondition(idx, {
                                right: {
                                  ...cond.right,
                                  period: Math.max(1, Number(e.target.value)),
                                },
                              })
                            }
                          />
                        ) : null}
                        <button
                          type="button"
                          className="algo-icon-btn"
                          onClick={() => removeLongCondition(idx)}
                          title="Remove rule"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="algo-action-row">
                  <button
                    type="button"
                    className="lens-btn-primary"
                    onClick={() => triggerBacktest()}
                    disabled={runBacktestMut.isPending}
                  >
                    <Play size={13} /> Run Backtest
                  </button>
                  <button
                    type="button"
                    className="lens-btn-ghost"
                    onClick={() =>
                      persistAlgo({
                        ...activeStrategy,
                        id: activeStrategy.isCustom
                          ? activeStrategy.id
                          : `custom-${activeStrategy.id}-${Date.now().toString(36)}`,
                        defaultRisk: risk,
                      })
                    }
                  >
                    <Save size={13} /> Save to Library
                  </button>
                  <button
                    type="button"
                    className="lens-btn-ghost"
                    onClick={() => exportStrategyJson(activeStrategy)}
                  >
                    <Download size={13} /> JSON
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right Canvas: Live Backtest Telemetry & Stress Tests */}
          <div className="algo-right-col">
            {runBacktestMut.isPending && !btResult ? (
              <div className="lens-card fin-empty-box">
                Running live causal backtest, 70/30 Walk-Forward, 250-run Monte Carlo &amp; Sensitivity Grid…
              </div>
            ) : btResult ? (
              <>
                <div className="lens-card algo-panel">
                  <div className="algo-panel-head">
                    <div>
                      <h3>
                        {btResult.strategy.name} ·{" "}
                        <span className="mono">{btResult.symbol}</span>
                      </h3>
                      <p className="ob-sub-copy">
                        {btResult.displayName} · {btResult.barsCount} bars (
                        {btResult.range}/{btResult.interval}) · Next-Open causal fills ·{" "}
                        {btResult.dataSource}
                      </p>
                    </div>
                    <div className="algo-action-row">
                      <button
                        type="button"
                        className="lens-btn-ghost"
                        onClick={() => {
                          setTab("improve");
                          triggerDiagnose();
                        }}
                      >
                        <Sparkles size={13} /> Auto-Improve This Algo
                      </button>
                      <button
                        type="button"
                        className="lens-btn-ghost"
                        onClick={() => setLocation("/paper")}
                      >
                        Open Paper Desk
                      </button>
                    </div>
                  </div>

                  {/* Institutional KPI Strip */}
                  <div className="algo-kpi-grid">
                    <div>
                      <small>Net Return (vs B&amp;H)</small>
                      <strong
                        className={`mono ${btResult.metrics.netReturnPct >= 0 ? "val-up" : "val-down"}`}
                      >
                        {fmtPct(btResult.metrics.netReturnPct)}
                      </strong>
                      <span className="mono">
                        B&amp;H {fmtPct(btResult.metrics.buyHoldReturnPct)} · α{" "}
                        {fmtPct(btResult.metrics.alphaPct)}
                      </span>
                    </div>
                    <div>
                      <small>Sharpe / Sortino</small>
                      <strong className="mono">
                        {btResult.metrics.sharpeRatio} / {btResult.metrics.sortinoRatio}
                      </strong>
                      <span className="mono">
                        Calmar {btResult.metrics.calmarRatio} · CAGR{" "}
                        {fmtPct(btResult.metrics.cagrPct)}
                      </span>
                    </div>
                    <div>
                      <small>Profit Factor / Payoff</small>
                      <strong className="mono">
                        {btResult.metrics.profitFactor}× /{" "}
                        {btResult.metrics.payoffRatio}×
                      </strong>
                      <span className="mono">
                        Exp {btResult.metrics.expectancyR >= 0 ? "+" : ""}
                        {btResult.metrics.expectancyR}R (
                        {fmtMoney(btResult.metrics.expectancyValue, btResult.currency)})
                      </span>
                    </div>
                    <div>
                      <small>Win Rate &amp; Trades</small>
                      <strong className="mono">
                        {btResult.metrics.winRatePct}% ({btResult.metrics.totalTrades})
                      </strong>
                      <span className="mono">
                        {btResult.metrics.winningTrades}W /{" "}
                        {btResult.metrics.losingTrades}L · Avg{" "}
                        {btResult.metrics.avgHoldBars} bars
                      </span>
                    </div>
                    <div>
                      <small>Max Drawdown</small>
                      <strong className="mono val-down">
                        -{btResult.metrics.maxDrawdownPct}%
                      </strong>
                      <span className="mono">
                        Recovery {btResult.metrics.recoveryFactor}× ·{" "}
                        {btResult.metrics.maxDrawdownBars} bars
                      </span>
                    </div>
                    <div>
                      <small>Final Equity &amp; Costs</small>
                      <strong className="mono">
                        {fmtMoney(btResult.metrics.finalEquity, btResult.currency)}
                      </strong>
                      <span className="mono">
                        Costs {fmtMoney(btResult.metrics.totalCostsPaid, btResult.currency)}{" "}
                        ({btResult.metrics.costDragPct}% drag)
                      </span>
                    </div>
                  </div>

                  {/* Equity vs Buy & Hold Chart */}
                  <div className="ob-chart-box">
                    <div className="ob-subhead">
                      <span>Equity Curve vs. Buy &amp; Hold ({btResult.currency})</span>
                      <span className="mono">
                        Capital {fmtMoney(btResult.risk.initialCapital, btResult.currency)}
                      </span>
                    </div>
                    <ResponsiveContainer width="100%" height={235}>
                      <AreaChart
                        data={btResult.equityCurve}
                        margin={{ top: 8, right: 10, left: 0, bottom: 0 }}
                      >
                        <CartesianGrid stroke="#1d2436" strokeDasharray="3 3" />
                        <XAxis
                          dataKey="label"
                          tick={{ fill: "#8e99b5", fontSize: 10 }}
                          minTickGap={28}
                        />
                        <YAxis
                          domain={["auto", "auto"]}
                          tick={{ fill: "#8e99b5", fontSize: 10 }}
                          width={64}
                        />
                        <Tooltip
                          contentStyle={{
                            background: "#0f1422",
                            border: "1px solid #283149",
                            fontSize: 11,
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Area
                          type="monotone"
                          dataKey="equity"
                          name={btResult.strategy.name}
                          stroke="var(--accent)"
                          fill="var(--accent)"
                          fillOpacity={0.14}
                          strokeWidth={2}
                          dot={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="buyHoldEquity"
                          name="Buy & Hold"
                          stroke="#6cd7bd"
                          strokeDasharray="4 4"
                          strokeWidth={1.6}
                          dot={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Drawdown Curve */}
                  <div className="ob-chart-box">
                    <div className="ob-subhead">
                      <span>Underwater Drawdown Curve (%)</span>
                      <span className="mono val-down">
                        Worst -{btResult.metrics.maxDrawdownPct}%
                      </span>
                    </div>
                    <ResponsiveContainer width="100%" height={115}>
                      <AreaChart
                        data={btResult.equityCurve}
                        margin={{ top: 4, right: 10, left: 0, bottom: 0 }}
                      >
                        <CartesianGrid stroke="#1d2436" strokeDasharray="3 3" />
                        <XAxis
                          dataKey="label"
                          tick={{ fill: "#8e99b5", fontSize: 10 }}
                          minTickGap={30}
                        />
                        <YAxis
                          tick={{ fill: "#8e99b5", fontSize: 10 }}
                          width={46}
                        />
                        <Tooltip
                          contentStyle={{
                            background: "#0f1422",
                            border: "1px solid #283149",
                            fontSize: 11,
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="drawdownPct"
                          name="Drawdown %"
                          stroke="#f3a4b4"
                          fill="#f3a4b4"
                          fillOpacity={0.22}
                          strokeWidth={1.5}
                          dot={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Walk-Forward + Monte Carlo Stress Suite */}
                <div className="ob-two-col">
                  <div className="lens-card algo-panel">
                    <div className="algo-panel-head">
                      <h3>Walk-Forward 70/30 Split</h3>
                      <span
                        className={`algo-risk-pill risk-${btResult.walkForward.overfitRisk.toLowerCase()}`}
                      >
                        Overfit Risk: {btResult.walkForward.overfitRisk}
                      </span>
                    </div>
                    <div className="fin-table-wrap">
                      <table className="fin-table">
                        <thead>
                          <tr>
                            <th>Window</th>
                            <th>Trades</th>
                            <th>Return</th>
                            <th>Win%</th>
                            <th>PF</th>
                            <th>Sharpe</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td>In-Sample (70%)</td>
                            <td className="mono">{btResult.walkForward.inSample.trades}</td>
                            <td
                              className={`mono ${btResult.walkForward.inSample.netReturnPct >= 0 ? "val-up" : "val-down"}`}
                            >
                              {fmtPct(btResult.walkForward.inSample.netReturnPct)}
                            </td>
                            <td className="mono">
                              {btResult.walkForward.inSample.winRatePct}%
                            </td>
                            <td className="mono">
                              {btResult.walkForward.inSample.profitFactor}
                            </td>
                            <td className="mono">
                              {btResult.walkForward.inSample.sharpeRatio}
                            </td>
                          </tr>
                          <tr>
                            <td>Out-of-Sample (30%)</td>
                            <td className="mono">
                              {btResult.walkForward.outOfSample.trades}
                            </td>
                            <td
                              className={`mono ${btResult.walkForward.outOfSample.netReturnPct >= 0 ? "val-up" : "val-down"}`}
                            >
                              {fmtPct(btResult.walkForward.outOfSample.netReturnPct)}
                            </td>
                            <td className="mono">
                              {btResult.walkForward.outOfSample.winRatePct}%
                            </td>
                            <td className="mono">
                              {btResult.walkForward.outOfSample.profitFactor}
                            </td>
                            <td className="mono">
                              {btResult.walkForward.outOfSample.sharpeRatio}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    {btResult.walkForward.notes.map((n, i) => (
                      <p key={i} className="ob-sub-copy">
                        {n}
                      </p>
                    ))}
                  </div>

                  <div className="lens-card algo-panel">
                    <div className="algo-panel-head">
                      <h3>Monte Carlo Robustness ({btResult.monteCarlo.runs} Runs)</h3>
                      <span className="mono">
                        Prob. Profit: {btResult.monteCarlo.probProfitPct}%
                      </span>
                    </div>
                    <div className="algo-mc-grid">
                      <div>
                        <small>5th Percentile (Unlucky)</small>
                        <strong
                          className={`mono ${btResult.monteCarlo.p5ReturnPct >= 0 ? "val-up" : "val-down"}`}
                        >
                          {fmtPct(btResult.monteCarlo.p5ReturnPct)}
                        </strong>
                        <span className="mono">
                          {fmtMoney(btResult.monteCarlo.p5FinalEquity, btResult.currency)}
                        </span>
                      </div>
                      <div>
                        <small>50th Percentile (Median)</small>
                        <strong
                          className={`mono ${btResult.monteCarlo.p50ReturnPct >= 0 ? "val-up" : "val-down"}`}
                        >
                          {fmtPct(btResult.monteCarlo.p50ReturnPct)}
                        </strong>
                        <span className="mono">
                          {fmtMoney(btResult.monteCarlo.p50FinalEquity, btResult.currency)}
                        </span>
                      </div>
                      <div>
                        <small>95th Percentile (Lucky)</small>
                        <strong className="mono val-up">
                          {fmtPct(btResult.monteCarlo.p95ReturnPct)}
                        </strong>
                        <span className="mono">
                          {fmtMoney(btResult.monteCarlo.p95FinalEquity, btResult.currency)}
                        </span>
                      </div>
                      <div>
                        <small>95th Worst Drawdown</small>
                        <strong className="mono val-down">
                          -{btResult.monteCarlo.p95MaxDrawdownPct}%
                        </strong>
                        <span className="mono">
                          Median DD -{btResult.monteCarlo.medianMaxDrawdownPct}%
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Parameter Sensitivity Grid */}
                <div className="lens-card algo-panel">
                  <div className="algo-panel-head">
                    <h3>Stop-Loss × Take-Profit Sensitivity Stress Grid</h3>
                    <span className="mono">
                      Stability Score: {btResult.sensitivity.stabilityScore}/100 ·{" "}
                      {btResult.sensitivity.profitableCellsPct}% cells profitable
                    </span>
                  </div>
                  <div className="algo-sens-grid">
                    {btResult.sensitivity.cells.map((c, idx) => (
                      <div
                        key={idx}
                        className={`algo-sens-cell ${c.netReturnPct > 0 ? "is-pos" : "is-neg"} ${c.stopMult === 1 && c.targetMult === 1 ? "is-base" : ""}`}
                      >
                        <small className="mono">
                          SL {c.stopValue} / TP {c.targetValue}
                        </small>
                        <strong className="mono">{fmtPct(c.netReturnPct)}</strong>
                        <span className="mono">
                          PF {c.profitFactor} · S {c.sharpeRatio}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Trade Ledger */}
                <div className="lens-card algo-panel">
                  <div className="algo-panel-head">
                    <h3>Trade-by-Trade Ledger ({btResult.trades.length})</h3>
                    <span className="mono">
                      Exits:{" "}
                      {Object.entries(btResult.metrics.exitBreakdown)
                        .map(([k, v]) => `${k}:${v}`)
                        .join(" · ") || "None"}
                    </span>
                  </div>
                  {btResult.trades.length === 0 ? (
                    <p className="ob-sub-copy">
                      No trades fired on this ticker/timeframe. Try switching to 2Y Daily or loosening entry conditions.
                    </p>
                  ) : (
                    <div className="fin-table-wrap">
                      <table className="fin-table">
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>Side</th>
                            <th>Entry IST</th>
                            <th>Entry ₹</th>
                            <th>Exit ₹</th>
                            <th>Hold</th>
                            <th>Net PnL</th>
                            <th>Ret%</th>
                            <th>R</th>
                            <th>Exit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {btResult.trades.slice(-50).reverse().map(t => (
                            <tr key={t.id}>
                              <td className="mono">{t.id}</td>
                              <td
                                className={`mono ${t.side === "LONG" ? "val-up" : "val-down"}`}
                              >
                                {t.side}
                              </td>
                              <td className="mono">{fmtDate(t.entryAt)}</td>
                              <td className="mono">{t.entryPrice}</td>
                              <td className="mono">{t.exitPrice}</td>
                              <td className="mono">{t.holdBars}b</td>
                              <td
                                className={`mono ${t.netPnl >= 0 ? "val-up" : "val-down"}`}
                              >
                                {fmtMoney(t.netPnl, btResult.currency)}
                              </td>
                              <td
                                className={`mono ${t.returnPct >= 0 ? "val-up" : "val-down"}`}
                              >
                                {fmtPct(t.returnPct)}
                              </td>
                              <td className="mono">
                                {t.rMultiple >= 0 ? "+" : ""}
                                {t.rMultiple}R
                              </td>
                              <td className="mono">{t.exitReason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* TAB 2: IMPORT ANOTHER TRADER'S ALGO */}
      {tab === "import" && (
        <div className="ob-two-col">
          <div className="lens-card algo-panel">
            <div className="algo-panel-head">
              <h3>Import &amp; Parse Another Trader&apos;s Strategy</h3>
              <span className="mono">Plain English · Pine Script · JSON</span>
            </div>
            <p className="ob-sub-copy">
              Paste any trader&apos;s rules from YouTube, Telegram, TradingView Pine Script, or exported JSON. ZEE-BOT translates it into a safe, zero-lookahead declarative strategy so you can verify their claims on real NSE/global market data before trusting it.
            </p>

            <div className="algo-quick-chips">
              {SAMPLE_TRADER_ALGOS.map(sample => (
                <button
                  key={sample.label}
                  type="button"
                  className="algo-chip"
                  onClick={() => {
                    setImportTraderName(sample.trader);
                    setImportText(sample.text);
                  }}
                >
                  Load Example: {sample.label}
                </button>
              ))}
            </div>

            <label className="algo-field">
              <span>Trader / Source Name</span>
              <input
                value={importTraderName}
                onChange={e => setImportTraderName(e.target.value)}
                placeholder="e.g. Rohit's Intraday Setup"
              />
            </label>

            <label className="algo-field">
              <span>Strategy Description, Pine Script Snippet, or JSON Spec</span>
              <textarea
                rows={8}
                value={importText}
                onChange={e => setImportText(e.target.value)}
                placeholder="Example: Buy when EMA(9) crosses above EMA(21) and RSI(14) > 55 and ADX > 20. Exit when EMA(9) crosses below EMA(21). Stop loss 1.5 ATR, target 3R."
              />
            </label>

            <button
              type="button"
              className="lens-btn-primary"
              onClick={() =>
                parseMut.mutate({
                  rawText: importText,
                  traderName: importTraderName,
                })
              }
              disabled={parseMut.isPending || importText.trim().length < 5}
            >
              <Wand2 size={14} />{" "}
              {parseMut.isPending
                ? "Translating Rules…"
                : "Parse Trader's Algo"}
            </button>
          </div>

          <div className="lens-card algo-panel">
            <div className="algo-panel-head">
              <h3>Parsed Deterministic Strategy Preview</h3>
              {parsedImport && (
                <span className="ob-sector-tag">
                  Mode: {parsedImport.parseMode}
                </span>
              )}
            </div>

            {!parsedImport ? (
              <p className="ob-sub-copy">
                Click <strong>Parse Trader&apos;s Algo</strong> to convert the text on the left into auditable indicator rules, risk parameters, and assumptions.
              </p>
            ) : (
              <>
                <div className="algo-parsed-card">
                  <h4>{parsedImport.strategy.name}</h4>
                  <small>
                    Author: {parsedImport.strategy.author} · Direction:{" "}
                    {parsedImport.strategy.direction} · Category:{" "}
                    {parsedImport.strategy.category}
                  </small>
                  <p>{parsedImport.explanation}</p>

                  {parsedImport.strategy.longEntry && (
                    <div className="algo-rule-preview">
                      <strong className="mono">LONG ENTRY ({parsedImport.strategy.longEntry.mode}):</strong>
                      <ul>
                        {parsedImport.strategy.longEntry.conditions.map((c, i) => (
                          <li key={i} className="mono">
                            {c.left.indicator}
                            {c.left.period ? `(${c.left.period})` : ""} {fmtOp(c.op)}{" "}
                            {c.right.indicator === "CONST"
                              ? c.right.value
                              : `${c.right.indicator}${c.right.period ? `(${c.right.period})` : ""}`}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="algo-rule-preview mono">
                    <strong>RISK:</strong> SL {parsedImport.risk.stopLossValue}{" "}
                    {parsedImport.risk.stopLossType} · TP{" "}
                    {parsedImport.risk.takeProfitValue}{" "}
                    {parsedImport.risk.takeProfitType}
                    {parsedImport.risk.trailingStopAtr > 0
                      ? ` · Trail ${parsedImport.risk.trailingStopAtr}× ATR`
                      : ""}
                  </div>

                  {parsedImport.assumptions.length > 0 && (
                    <div className="algo-assumptions">
                      <strong>Assumptions applied:</strong>
                      <ul>
                        {parsedImport.assumptions.map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="algo-action-row">
                  <button
                    type="button"
                    className="lens-btn-primary"
                    onClick={() => {
                      persistAlgo(parsedImport.strategy);
                      setActiveStrategy(parsedImport.strategy);
                      setRisk({ ...parsedImport.risk, costModel });
                      setTab("backtest");
                      triggerBacktest(parsedImport.strategy, {
                        ...parsedImport.risk,
                        costModel,
                      });
                    }}
                  >
                    <Play size={13} /> Save &amp; Backtest Now
                  </button>
                  <button
                    type="button"
                    className="lens-btn-ghost"
                    onClick={() => {
                      persistAlgo(parsedImport.strategy);
                      if (!arenaIds.includes(parsedImport.strategy.id)) {
                        setArenaIds(prev =>
                          [parsedImport.strategy.id, ...prev].slice(0, 6)
                        );
                      }
                      setTab("arena");
                    }}
                  >
                    <Swords size={13} /> Add to Arena
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: HEAD-TO-HEAD ALGO ARENA */}
      {tab === "arena" && (
        <div className="lens-card algo-panel">
          <div className="algo-panel-head">
            <div>
              <h3>Head-to-Head Multi-Algo Arena</h3>
              <p className="ob-sub-copy">
                Benchmark 2 to 6 traders&apos; strategies on the exact same live ticker, timeframe, and Indian brokerage/slippage model to see which algo truly outperforms Buy &amp; Hold.
              </p>
            </div>
            <button
              type="button"
              className="lens-btn-primary"
              onClick={triggerArena}
              disabled={compareMut.isPending}
            >
              <Swords size={14} />{" "}
              {compareMut.isPending ? "Benchmarking…" : "Run Head-to-Head Arena"}
            </button>
          </div>

          <div className="algo-arena-picker">
            {allStrategies.map(s => {
              const checked = arenaIds.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`algo-pick-pill ${checked ? "active" : ""}`}
                  onClick={() => toggleArenaId(s.id)}
                >
                  <span>{checked ? "✓" : "+"}</span> {s.name}
                  <small>{s.author}</small>
                </button>
              );
            })}
          </div>

          {arenaResult && (
            <>
              <div className="algo-winner-banner">
                <CheckCircle2 size={16} />
                <span>{arenaResult.winnerSummary}</span>
              </div>

              <div className="ob-chart-box">
                <div className="ob-subhead">
                  <span>
                    Overlaid Cumulative Return (%) · {arenaResult.symbol} (
                    {arenaResult.range}/{arenaResult.interval})
                  </span>
                  <span className="mono">
                    Buy &amp; Hold: {fmtPct(arenaResult.buyHoldReturnPct)}
                  </span>
                </div>
                <ResponsiveContainer width="100%" height={260}>
                  <LineChart
                    data={arenaResult.equityOverlay}
                    margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid stroke="#1d2436" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: "#8e99b5", fontSize: 10 }}
                      minTickGap={28}
                    />
                    <YAxis
                      tick={{ fill: "#8e99b5", fontSize: 10 }}
                      width={48}
                      unit="%"
                    />
                    <Tooltip
                      contentStyle={{
                        background: "#0f1422",
                        border: "1px solid #283149",
                        fontSize: 11,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line
                      type="monotone"
                      dataKey="buyHold"
                      name="Buy & Hold"
                      stroke="#8e99b5"
                      strokeDasharray="4 4"
                      strokeWidth={1.6}
                      dot={false}
                    />
                    {arenaResult.entries.map((e, idx) => (
                      <Line
                        key={e.strategyId}
                        type="monotone"
                        dataKey={e.strategyId}
                        name={`#${e.rank} ${e.name}`}
                        stroke={ARENA_COLORS[idx % ARENA_COLORS.length]}
                        strokeWidth={idx === 0 ? 2.4 : 1.7}
                        dot={false}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className="fin-table-wrap">
                <table className="fin-table">
                  <thead>
                    <tr>
                      <th>Rank</th>
                      <th>Strategy &amp; Trader</th>
                      <th>Score</th>
                      <th>Net Ret</th>
                      <th>Alpha</th>
                      <th>Sharpe</th>
                      <th>PF</th>
                      <th>Win%</th>
                      <th>Max DD</th>
                      <th>OOS Ret</th>
                      <th>Overfit</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {arenaResult.entries.map(e => (
                      <tr key={e.strategyId}>
                        <td className="mono">#{e.rank}</td>
                        <td>
                          <strong>{e.name}</strong>
                          <div className="algo-tbl-sub">{e.author}</div>
                        </td>
                        <td className="mono">{e.compositeScore}</td>
                        <td
                          className={`mono ${e.metrics.netReturnPct >= 0 ? "val-up" : "val-down"}`}
                        >
                          {fmtPct(e.metrics.netReturnPct)}
                        </td>
                        <td
                          className={`mono ${e.metrics.alphaPct >= 0 ? "val-up" : "val-down"}`}
                        >
                          {fmtPct(e.metrics.alphaPct)}
                        </td>
                        <td className="mono">{e.metrics.sharpeRatio}</td>
                        <td className="mono">{e.metrics.profitFactor}</td>
                        <td className="mono">
                          {e.metrics.winRatePct}% ({e.metrics.totalTrades})
                        </td>
                        <td className="mono val-down">
                          -{e.metrics.maxDrawdownPct}%
                        </td>
                        <td
                          className={`mono ${e.oosReturnPct >= 0 ? "val-up" : "val-down"}`}
                        >
                          {fmtPct(e.oosReturnPct)}
                        </td>
                        <td>
                          <span
                            className={`algo-risk-pill risk-${e.walkForwardRisk.toLowerCase()}`}
                          >
                            {e.walkForwardRisk}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="lens-btn-ghost"
                            onClick={() => {
                              const found = allStrategies.find(
                                s => s.id === e.strategyId
                              );
                              if (found) {
                                selectStrategy(found);
                                setTab("backtest");
                                triggerBacktest(found);
                              }
                            }}
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 4: AUTO-DIAGNOSE & IMPROVE */}
      {tab === "improve" && (
        <div className="lens-card algo-panel">
          <div className="algo-panel-head">
            <div>
              <h3>
                Diagnose &amp; Improve:{" "}
                <span className="mono">{activeStrategy?.name ?? "Select a strategy"}</span>
              </h3>
              <p className="ob-sub-copy">
                Inspects real losing trades, stop-out ratios, Indian cost drag, and out-of-sample degradation, then automatically backtests 4 upgraded variants on {symbol} ({tf.range}/{tf.interval}) so you only keep improvements backed by numbers.
              </p>
            </div>
            <button
              type="button"
              className="lens-btn-primary"
              onClick={triggerDiagnose}
              disabled={diagnoseMut.isPending || !activeStrategy}
            >
              <Sparkles size={14} />{" "}
              {diagnoseMut.isPending
                ? "Diagnosing & Testing Variants…"
                : "Run Diagnosis & Test Improvements"}
            </button>
          </div>

          {diagResult && (
            <>
              {diagResult.aiCommentary && (
                <div className="algo-ai-box">
                  <Sparkles size={15} />
                  <div>
                    <strong>AI Quant Review</strong>
                    <p>{diagResult.aiCommentary}</p>
                  </div>
                </div>
              )}

              <div className="algo-findings-grid">
                {diagResult.findings.map((f, idx) => (
                  <div
                    key={idx}
                    className={`algo-finding-card sev-${f.severity.toLowerCase()}`}
                  >
                    <div className="algo-finding-head">
                      <AlertTriangle size={14} />
                      <strong>{f.title}</strong>
                      <span className="mono">{f.severity}</span>
                    </div>
                    <p>{f.detail}</p>
                    <small>Fix: {f.recommendation}</small>
                  </div>
                ))}
              </div>

              <h4 className="algo-sub-title">
                Backtested Improved Variants (Before vs. After on {diagResult.symbol})
              </h4>
              <div className="algo-variants-grid">
                {diagResult.variants.map(v => (
                  <div
                    key={v.id}
                    className={`algo-variant-card ${v.improved ? "is-improved" : ""}`}
                  >
                    <div className="algo-panel-head">
                      <strong>{v.label}</strong>
                      <span
                        className={`algo-risk-pill ${v.improved ? "risk-low" : "risk-moderate"}`}
                      >
                        {v.improved ? "IMPROVED" : "MIXED"}
                      </span>
                    </div>
                    <p className="ob-sub-copy">{v.changeSummary}</p>

                    <div className="algo-delta-grid mono">
                      <div>
                        <small>Net Return</small>
                        <strong
                          className={v.metrics.netReturnPct >= 0 ? "val-up" : "val-down"}
                        >
                          {fmtPct(v.metrics.netReturnPct)}
                        </strong>
                        <span
                          className={v.deltaReturnPct >= 0 ? "val-up" : "val-down"}
                        >
                          Δ {fmtPct(v.deltaReturnPct)}
                        </span>
                      </div>
                      <div>
                        <small>Sharpe</small>
                        <strong>{v.metrics.sharpeRatio}</strong>
                        <span
                          className={v.deltaSharpe >= 0 ? "val-up" : "val-down"}
                        >
                          Δ {v.deltaSharpe >= 0 ? "+" : ""}
                          {v.deltaSharpe}
                        </span>
                      </div>
                      <div>
                        <small>Max DD</small>
                        <strong className="val-down">
                          -{v.metrics.maxDrawdownPct}%
                        </strong>
                        <span
                          className={v.deltaMaxDrawdownPct <= 0 ? "val-up" : "val-down"}
                        >
                          Δ {v.deltaMaxDrawdownPct >= 0 ? "+" : ""}
                          {v.deltaMaxDrawdownPct}%
                        </span>
                      </div>
                      <div>
                        <small>Profit Factor</small>
                        <strong>{v.metrics.profitFactor}×</strong>
                        <span>{v.metrics.totalTrades} trades</span>
                      </div>
                    </div>

                    <div className="algo-action-row">
                      <button
                        type="button"
                        className="lens-btn-primary"
                        onClick={() => {
                          setActiveStrategy(v.strategy);
                          setRisk({ ...v.risk, costModel });
                          setTab("backtest");
                          triggerBacktest(v.strategy, { ...v.risk, costModel });
                        }}
                      >
                        <Play size={12} /> Adopt &amp; Backtest
                      </button>
                      <button
                        type="button"
                        className="lens-btn-ghost"
                        onClick={() =>
                          persistAlgo({
                            ...v.strategy,
                            id: `improved-${Date.now().toString(36)}-${v.id}`,
                            defaultRisk: v.risk,
                          })
                        }
                      >
                        <Save size={12} /> Save Improved Algo
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
