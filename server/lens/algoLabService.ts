import fs from "node:fs";
import path from "node:path";
import { invokeLLM } from "../_core/llm";
import { callDataApi } from "../_core/dataApi";
import { fetchStockChart, type DataApiCaller } from "./financialApi";
import type {
  ChartInterval,
  ChartRange,
} from "../../shared/financialResearch";
import { resolveTicker } from "./tickerResolver";
import {
  ALGO_PRESETS,
  compareAlgos,
  diagnoseAndImproveAlgo,
  runAlgoBacktest,
} from "./algoLabEngine";
import {
  algoRiskConfigSchema,
  algoStrategySpecSchema,
  type AlgoArenaResult,
  type AlgoBacktestResult,
  type AlgoCondition,
  type AlgoDiagnosisReport,
  type AlgoRiskConfig,
  type AlgoStrategySpec,
  type ParsedTraderAlgoResult,
} from "../../shared/algoLab";

const STORE_FILE = path.resolve(
  process.cwd(),
  "server/lens/data/custom-algos.json"
);

function loadCustomAlgos(): AlgoStrategySpec[] {
  try {
    if (!fs.existsSync(STORE_FILE)) return [];
    const raw = JSON.parse(fs.readFileSync(STORE_FILE, "utf8"));
    if (!Array.isArray(raw)) return [];
    const out: AlgoStrategySpec[] = [];
    for (const item of raw) {
      const parsed = algoStrategySpecSchema.safeParse(item);
      if (parsed.success) out.push({ ...parsed.data, isCustom: true });
    }
    return out;
  } catch {
    return [];
  }
}

function writeCustomAlgos(list: AlgoStrategySpec[]): void {
  try {
    fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
    fs.writeFileSync(STORE_FILE, JSON.stringify(list.slice(0, 60), null, 2));
  } catch {
    // Non-fatal in read-only containers; client localStorage also persists custom algos
  }
}

export function getAllAlgos(): {
  presets: AlgoStrategySpec[];
  custom: AlgoStrategySpec[];
} {
  return {
    presets: ALGO_PRESETS,
    custom: loadCustomAlgos(),
  };
}

export function saveCustomAlgo(spec: AlgoStrategySpec): AlgoStrategySpec {
  const clean = algoStrategySpecSchema.parse({
    ...spec,
    isCustom: true,
    createdAt: spec.createdAt ?? Date.now(),
  });
  const list = loadCustomAlgos().filter(a => a.id !== clean.id);
  list.unshift(clean);
  writeCustomAlgos(list);
  return clean;
}

export function deleteCustomAlgo(id: string): { deleted: boolean } {
  const before = loadCustomAlgos();
  const after = before.filter(a => a.id !== id);
  writeCustomAlgos(after);
  return { deleted: after.length < before.length };
}

/* ---------- Live Backtest, Arena, and Auto-Improve Runners ---------- */

async function loadBarsForSymbol(
  symbol: string,
  range: string,
  interval: string,
  caller: DataApiCaller = callDataApi
) {
  const resolved = resolveTicker(symbol);
  const chart = await fetchStockChart(
    resolved.yahooSymbol,
    range as ChartRange,
    interval as ChartInterval,
    caller
  );
  const bars = (chart.bars ?? []).filter(
    b =>
      Number.isFinite(b.open) &&
      Number.isFinite(b.high) &&
      Number.isFinite(b.low) &&
      Number.isFinite(b.close) &&
      b.close > 0
  );
  if (bars.length < 25) {
    throw new Error(
      `Only ${bars.length} valid OHLCV bars returned for ${resolved.yahooSymbol} (${range}/${interval}). Try a wider range such as 1y/1d or 1mo/15m.`
    );
  }
  return {
    symbol: resolved.yahooSymbol,
    displayName: chart.quote.displayName || resolved.yahooSymbol,
    currency: chart.quote.currency || "INR",
    bars,
  };
}

export async function executeLiveAlgoBacktest(params: {
  symbol: string;
  range: string;
  interval: string;
  strategy: AlgoStrategySpec;
  risk?: Partial<AlgoRiskConfig>;
  caller?: DataApiCaller;
}): Promise<AlgoBacktestResult> {
  const data = await loadBarsForSymbol(
    params.symbol,
    params.range,
    params.interval,
    params.caller
  );
  return runAlgoBacktest({
    bars: data.bars,
    symbol: data.symbol,
    displayName: data.displayName,
    currency: data.currency,
    interval: params.interval,
    range: params.range,
    strategy: params.strategy,
    risk: params.risk,
  });
}

export async function executeLiveAlgoArena(params: {
  symbol: string;
  range: string;
  interval: string;
  strategies: AlgoStrategySpec[];
  risk?: Partial<AlgoRiskConfig>;
  caller?: DataApiCaller;
}): Promise<AlgoArenaResult> {
  const data = await loadBarsForSymbol(
    params.symbol,
    params.range,
    params.interval,
    params.caller
  );
  return compareAlgos({
    bars: data.bars,
    symbol: data.symbol,
    displayName: data.displayName,
    currency: data.currency,
    interval: params.interval,
    range: params.range,
    strategies: params.strategies,
    risk: params.risk,
  });
}

export async function executeLiveAlgoDiagnosis(params: {
  symbol: string;
  range: string;
  interval: string;
  strategy: AlgoStrategySpec;
  risk?: Partial<AlgoRiskConfig>;
  caller?: DataApiCaller;
  llmInvoker?: typeof invokeLLM;
}): Promise<AlgoDiagnosisReport> {
  const data = await loadBarsForSymbol(
    params.symbol,
    params.range,
    params.interval,
    params.caller
  );
  const report = diagnoseAndImproveAlgo({
    bars: data.bars,
    symbol: data.symbol,
    interval: params.interval,
    range: params.range,
    strategy: params.strategy,
    risk: params.risk,
  });

  // Optional AI quant commentary summarizing the actual backtested variants (never fabricates numbers)
  try {
    const llm = params.llmInvoker ?? invokeLLM;
    const best = report.variants[0];
    const prompt = [
      `You are a quantitative strategy reviewer for Indian NSE & global markets.`,
      `Strategy: "${params.strategy.name}" on ${data.symbol} (${params.range}/${params.interval}).`,
      `Base Metrics: NetReturn=${report.baseMetrics.netReturnPct}%, Sharpe=${report.baseMetrics.sharpeRatio}, ProfitFactor=${report.baseMetrics.profitFactor}, WinRate=${report.baseMetrics.winRatePct}%, MaxDD=${report.baseMetrics.maxDrawdownPct}%, Trades=${report.baseMetrics.totalTrades}, OOSRisk=${report.baseWalkForward.overfitRisk}.`,
      `Top Tested Variant: "${best?.label}" -> NetReturn=${best?.metrics.netReturnPct}% (delta ${best?.deltaReturnPct}%), Sharpe=${best?.metrics.sharpeRatio} (delta ${best?.deltaSharpe}), MaxDD=${best?.metrics.maxDrawdownPct}% (delta ${best?.deltaMaxDrawdownPct}%).`,
      `Findings: ${report.findings.map(f => `${f.title}: ${f.detail}`).join(" | ")}.`,
      `Write 3 concise, plain-English sentences telling the trader what is hurting this algo and whether the top tested improvement is genuinely worth adopting for paper testing. Cite only the numbers above.`,
    ].join("\n");

    const res = await llm({
      messages: [
        {
          role: "system",
          content:
            "Be brief, objective, and strictly grounded in the provided backtest metrics. Never claim live profitability or execute orders.",
        },
        { role: "user", content: prompt },
      ],
    });
    const text = res.choices?.[0]?.message?.content;
    if (typeof text === "string" && text.trim()) {
      report.aiCommentary = text.trim();
    }
  } catch {
    // Deterministic findings & backtested variants remain complete without LLM
  }

  return report;
}

/* ---------- External Trader Algo Parser (JSON + LLM + Deterministic Fallback) ---------- */

export function parseTraderAlgoHeuristic(
  rawText: string,
  traderName?: string
): ParsedTraderAlgoResult {
  const txt = rawText.trim();
  const lower = txt.toLowerCase();
  const assumptions: string[] = [];
  const longConds: AlgoCondition[] = [];
  const longExitConds: AlgoCondition[] = [];
  const shortConds: AlgoCondition[] = [];
  const shortExitConds: AlgoCondition[] = [];

  // 1. EMA crossover extraction (e.g. "EMA 9 crosses above EMA 21" or "ta.crossover(ema(9), ema(21))")
  const emaNums = Array.from(lower.matchAll(/ema\s*\(?\s*(\d{1,3})\s*\)?/g))
    .map(m => Number(m[1]))
    .filter(n => n >= 2 && n <= 250);
  if (emaNums.length >= 2) {
    const fast = Math.min(emaNums[0], emaNums[1]);
    const slow = Math.max(emaNums[0], emaNums[1]);
    longConds.push({
      left: { indicator: "EMA", period: fast },
      op: "CROSSES_ABOVE",
      right: { indicator: "EMA", period: slow },
    });
    longExitConds.push({
      left: { indicator: "EMA", period: fast },
      op: "CROSSES_BELOW",
      right: { indicator: "EMA", period: slow },
    });
    if (lower.includes("short") || lower.includes("sell")) {
      shortConds.push({
        left: { indicator: "EMA", period: fast },
        op: "CROSSES_BELOW",
        right: { indicator: "EMA", period: slow },
      });
      shortExitConds.push({
        left: { indicator: "EMA", period: fast },
        op: "CROSSES_ABOVE",
        right: { indicator: "EMA", period: slow },
      });
    }
  } else if (emaNums.length === 1) {
    longConds.push({
      left: { indicator: "CLOSE" },
      op: "GT",
      right: { indicator: "EMA", period: emaNums[0] },
    });
  }

  // 2. SMA extraction
  const smaNums = Array.from(lower.matchAll(/sma\s*\(?\s*(\d{1,3})\s*\)?/g))
    .map(m => Number(m[1]))
    .filter(n => n >= 2 && n <= 250);
  if (smaNums.length >= 2 && longConds.length === 0) {
    const fast = Math.min(smaNums[0], smaNums[1]);
    const slow = Math.max(smaNums[0], smaNums[1]);
    longConds.push({
      left: { indicator: "SMA", period: fast },
      op: "CROSSES_ABOVE",
      right: { indicator: "SMA", period: slow },
    });
    longExitConds.push({
      left: { indicator: "SMA", period: fast },
      op: "CROSSES_BELOW",
      right: { indicator: "SMA", period: slow },
    });
  } else if (smaNums.includes(200)) {
    longConds.push({
      left: { indicator: "CLOSE" },
      op: "GT",
      right: { indicator: "SMA", period: 200 },
    });
  }

  // 3. Supertrend
  if (lower.includes("supertrend")) {
    longConds.push({
      left: { indicator: "CLOSE" },
      op: "CROSSES_ABOVE",
      right: { indicator: "SUPERTREND", period: 10, param2: 3 },
    });
    longExitConds.push({
      left: { indicator: "CLOSE" },
      op: "CROSSES_BELOW",
      right: { indicator: "SUPERTREND", period: 10, param2: 3 },
    });
  }

  // 4. VWAP
  if (lower.includes("vwap")) {
    longConds.push({
      left: { indicator: "CLOSE" },
      op: lower.includes("below vwap") ? "LT" : "GT",
      right: { indicator: "VWAP" },
    });
  }

  // 5. Order block
  if (lower.includes("order block") || lower.includes("orderblock") || /\bob\b/.test(lower)) {
    longConds.push({
      left: { indicator: "OB_BULL_ZONE" },
      op: "GTE",
      right: { indicator: "CONST", value: 1 },
    });
  }

  // 6. Opening range breakout
  if (lower.includes("orb") || lower.includes("opening range")) {
    longConds.push({
      left: { indicator: "CLOSE" },
      op: "CROSSES_ABOVE",
      right: { indicator: "ORB_HIGH" },
    });
  }

  // 7. RSI rules (e.g. "RSI < 30" or "RSI > 55")
  const rsiLt = lower.match(/rsi(?:\s*\(?\s*(\d{1,2})\s*\)?)?\s*(?:<|below|under)\s*(\d{1,2})/);
  const rsiGt = lower.match(/rsi(?:\s*\(?\s*(\d{1,2})\s*\)?)?\s*(?:>|above|over)\s*(\d{1,2})/);
  if (rsiLt) {
    const p = rsiLt[1] ? Number(rsiLt[1]) : 14;
    longConds.push({
      left: { indicator: "RSI", period: p },
      op: "LT",
      right: { indicator: "CONST", value: Number(rsiLt[2]) },
    });
  } else if (rsiGt) {
    const p = rsiGt[1] ? Number(rsiGt[1]) : 14;
    longConds.push({
      left: { indicator: "RSI", period: p },
      op: "GT",
      right: { indicator: "CONST", value: Number(rsiGt[2]) },
    });
  }

  // 8. MACD
  if (lower.includes("macd")) {
    longConds.push({
      left: { indicator: "MACD_LINE" },
      op: "CROSSES_ABOVE",
      right: { indicator: "MACD_SIGNAL" },
    });
    longExitConds.push({
      left: { indicator: "MACD_LINE" },
      op: "CROSSES_BELOW",
      right: { indicator: "MACD_SIGNAL" },
    });
  }

  // 9. Bollinger bands
  if (lower.includes("bollinger") || /\bbb\b/.test(lower)) {
    const isBreakout = lower.includes("upper") || lower.includes("breakout");
    longConds.push({
      left: { indicator: "CLOSE" },
      op: isBreakout ? "CROSSES_ABOVE" : "LT",
      right: {
        indicator: isBreakout ? "BB_UPPER" : "BB_LOWER",
        period: 20,
        param2: 2,
      },
    });
  }

  // 10. ADX filter
  const adxMatch = lower.match(/adx(?:\s*\(?\s*(\d{1,2})\s*\)?)?\s*(?:>|above)\s*(\d{1,2})/);
  if (adxMatch) {
    longConds.push({
      left: { indicator: "ADX", period: adxMatch[1] ? Number(adxMatch[1]) : 14 },
      op: "GT",
      right: { indicator: "CONST", value: Number(adxMatch[2]) },
    });
  }

  // 11. Volume / RVOL
  if (lower.includes("rvol") || lower.includes("volume spike") || lower.includes("high volume")) {
    longConds.push({
      left: { indicator: "RVOL", period: 20 },
      op: "GT",
      right: { indicator: "CONST", value: 1.3 },
    });
  }

  if (longConds.length === 0) {
    assumptions.push(
      "No explicit indicator syntax matched; defaulted to EMA(9)/EMA(21) bullish crossover with RSI(14) > 50 so you can edit the rules directly."
    );
    longConds.push(
      {
        left: { indicator: "EMA", period: 9 },
        op: "CROSSES_ABOVE",
        right: { indicator: "EMA", period: 21 },
      },
      {
        left: { indicator: "RSI", period: 14 },
        op: "GT",
        right: { indicator: "CONST", value: 50 },
      }
    );
  }

  // Risk extraction (stop-loss % / ATR, target R / %)
  let stopLossType: AlgoRiskConfig["stopLossType"] = "ATR";
  let stopLossValue = 1.5;
  let takeProfitType: AlgoRiskConfig["takeProfitType"] = "RR";
  let takeProfitValue = 2.5;

  const slPct = lower.match(/(?:sl|stop[\s-]*loss)\s*(?:of|at|=|:)?\s*(\d+(?:\.\d+)?)\s*%/);
  const slAtr = lower.match(/(?:sl|stop[\s-]*loss)\s*(?:of|at|=|:)?\s*(\d+(?:\.\d+)?)\s*(?:x\s*)?atr/);
  if (slPct) {
    stopLossType = "PERCENT";
    stopLossValue = Math.min(25, Math.max(0.2, Number(slPct[1])));
  } else if (slAtr) {
    stopLossType = "ATR";
    stopLossValue = Math.min(10, Math.max(0.2, Number(slAtr[1])));
  } else {
    assumptions.push("Stop-loss not specified; defaulted to 1.5× ATR(14).");
  }

  const tpPct = lower.match(/(?:tp|target|take[\s-]*profit)\s*(?:of|at|=|:)?\s*(\d+(?:\.\d+)?)\s*%/);
  const tpRr = lower.match(/(?:tp|target|rr|risk[\s:-]*reward)\s*(?:of|at|=|:)?\s*(?:1\s*:\s*)?(\d+(?:\.\d+)?)\s*r?/);
  if (tpPct) {
    takeProfitType = "PERCENT";
    takeProfitValue = Math.min(50, Math.max(0.5, Number(tpPct[1])));
  } else if (tpRr) {
    takeProfitType = "RR";
    takeProfitValue = Math.min(10, Math.max(0.5, Number(tpRr[1])));
  } else {
    assumptions.push("Take-profit not specified; defaulted to 2.5R.");
  }

  const risk = algoRiskConfigSchema.parse({
    stopLossType,
    stopLossValue,
    takeProfitType,
    takeProfitValue,
    trailingStopAtr: lower.includes("trailing") ? 2.0 : 0,
  });

  const slug = `imported-${Date.now().toString(36)}`;
  const strategy: AlgoStrategySpec = {
    id: slug,
    name: traderName?.trim()
      ? `${traderName.trim()}'s Imported Algo`
      : "Imported Trader Strategy",
    author: traderName?.trim() || "External Trader",
    category: "Custom",
    description: txt.slice(0, 280),
    direction: shortConds.length > 0 ? "BOTH" : "LONG",
    timeframeHint: lower.includes("5m") || lower.includes("intraday") ? "5m / 15m" : "1d / 15m",
    longEntry: { mode: "ALL", conditions: longConds },
    longExit: longExitConds.length
      ? { mode: "ANY", conditions: longExitConds }
      : undefined,
    shortEntry: shortConds.length
      ? { mode: "ALL", conditions: shortConds }
      : undefined,
    shortExit: shortExitConds.length
      ? { mode: "ANY", conditions: shortExitConds }
      : undefined,
    defaultRisk: risk,
    isCustom: true,
    sourceSnippet: txt.slice(0, 3500),
    createdAt: Date.now(),
  };

  return {
    strategy,
    risk,
    parseMode: "HEURISTIC",
    explanation: `Extracted ${longConds.length} long entry condition(s) and ${shortConds.length} short condition(s) into a zero-lookahead declarative strategy.`,
    assumptions,
  };
}

export async function parseExternalTraderAlgo(params: {
  rawText: string;
  traderName?: string;
  llmInvoker?: typeof invokeLLM;
}): Promise<ParsedTraderAlgoResult> {
  const txt = params.rawText.trim();

  // 1. Direct JSON spec import?
  if (txt.startsWith("{")) {
    try {
      const obj = JSON.parse(txt);
      const parsed = algoStrategySpecSchema.safeParse({
        ...obj,
        id: obj.id || `imported-${Date.now().toString(36)}`,
        author: obj.author || params.traderName || "Imported JSON",
        isCustom: true,
      });
      if (parsed.success) {
        const risk = algoRiskConfigSchema.parse(parsed.data.defaultRisk ?? {});
        return {
          strategy: parsed.data,
          risk,
          parseMode: "JSON",
          explanation: "Validated and loaded directly from structured AlgoStrategySpec JSON.",
          assumptions: [],
        };
      }
    } catch {
      // Fall through to LLM / heuristic parser
    }
  }

  // 2. LLM structured translation of Pine Script / plain-English trader rules
  try {
    const llm = params.llmInvoker ?? invokeLLM;
    const systemPrompt = `You convert another trader's strategy description or TradingView Pine Script into a strictly valid JSON object matching this schema:
{
  "name": "Short Strategy Name",
  "category": "Trend" | "Mean Reversion" | "Breakout" | "Order Block" | "Momentum" | "Custom",
  "description": "1-sentence summary",
  "direction": "LONG" | "SHORT" | "BOTH",
  "longEntry": { "mode": "ALL" | "ANY", "conditions": [{ "left": Operand, "op": Operator, "right": Operand }] },
  "longExit": optional RuleGroup,
  "shortEntry": optional RuleGroup,
  "shortExit": optional RuleGroup,
  "risk": {
    "stopLossType": "ATR" | "PERCENT" | "NONE",
    "stopLossValue": number,
    "takeProfitType": "RR" | "PERCENT" | "NONE",
    "takeProfitValue": number,
    "trailingStopAtr": number (0 if none),
    "maxHoldBars": integer (0 if none)
  },
  "explanation": "Brief mapping summary",
  "assumptions": ["list of any assumed defaults"]
}
Allowed indicators in Operand { "indicator": string, "period"?: int, "param2"?: number, "value"?: number }:
CLOSE, OPEN, HIGH, LOW, VOLUME, EMA, SMA, RSI, MACD_LINE, MACD_SIGNAL, MACD_HIST, BB_UPPER, BB_MIDDLE, BB_LOWER, BB_WIDTH_PCT, ATR, ATR_PCT, ADX, VWAP, SUPERTREND, DONCHIAN_HIGH, DONCHIAN_LOW, RVOL, OB_BULL_ZONE, OB_BEAR_ZONE, ORB_HIGH, ORB_LOW, CONST.
Allowed Operators: GT, GTE, LT, LTE, CROSSES_ABOVE, CROSSES_BELOW.
Return ONLY raw JSON without markdown fences.`;

    const res = await llm({
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: `Trader: ${params.traderName || "External Trader"}\nStrategy text / Pine Script:\n${txt.slice(0, 3500)}`,
        },
      ],
    });
    const content = res.choices?.[0]?.message?.content;
    if (typeof content === "string") {
      const cleaned = content
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/```$/i, "")
        .trim();
      const jsonStart = cleaned.indexOf("{");
      const jsonEnd = cleaned.lastIndexOf("}");
      if (jsonStart >= 0 && jsonEnd > jsonStart) {
        const obj = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1));
        const risk = algoRiskConfigSchema.parse(obj.risk ?? {});
        const spec = algoStrategySpecSchema.parse({
          id: `imported-${Date.now().toString(36)}`,
          name: obj.name || `${params.traderName || "Trader"}'s Strategy`,
          author: params.traderName?.trim() || "External Trader",
          category: obj.category || "Custom",
          description: obj.description || txt.slice(0, 240),
          direction: obj.direction || "LONG",
          timeframeHint: "1d / 15m",
          longEntry: obj.longEntry,
          longExit: obj.longExit,
          shortEntry: obj.shortEntry,
          shortExit: obj.shortExit,
          defaultRisk: risk,
          isCustom: true,
          sourceSnippet: txt.slice(0, 3500),
          createdAt: Date.now(),
        });
        return {
          strategy: spec,
          risk,
          parseMode: "LLM",
          explanation:
            typeof obj.explanation === "string"
              ? obj.explanation
              : "Parsed trader rules into deterministic indicator conditions.",
          assumptions: Array.isArray(obj.assumptions)
            ? obj.assumptions.map(String).slice(0, 6)
            : [],
        };
      }
    }
  } catch {
    // Clean fallback to deterministic heuristic parser
  }

  return parseTraderAlgoHeuristic(txt, params.traderName);
}
