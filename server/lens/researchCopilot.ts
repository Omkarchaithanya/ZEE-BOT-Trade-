import { invokeLLM } from "../_core/llm";
import type {
  CopilotCitation,
  ResearchCopilotResult,
} from "../../shared/financialResearch";
import {
  fetchFinancialStatements,
  fetchMacroDashboard,
  fetchStockDeepDive,
  type DataApiCaller,
} from "./financialApi";
import { extractTickersFromPrompt, resolveTicker } from "./tickerResolver";
import { callDataApi } from "../_core/dataApi";

const ORDER_INTENT_RE =
  /\b(place|execute|submit|send|route|buy|sell|short|cover|cancel|modify|arm|disarm)\b.{0,40}\b(order|trade|shares|qty|quantity|position|market\s+order|limit\s+order|broker|live\s+agent)\b|\b(buy|sell)\s+\d+\s+[a-z]{2,15}\b/i;

export function isExecutionAttempt(question: string): boolean {
  return ORDER_INTENT_RE.test(question);
}

function fmtMoney(val: number | null, currency = "INR"): string {
  if (val === null || !Number.isFinite(val)) return "N/A";
  const prefix = currency === "INR" ? "₹" : currency === "USD" ? "$" : `${currency} `;
  const abs = Math.abs(val);
  if (abs >= 1e12) return `${prefix}${(val / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${prefix}${(val / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${prefix}${(val / 1e6).toFixed(2)}M`;
  return `${prefix}${val.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

function formatIsoTime(ms: number | null): string {
  if (!ms) return new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

export async function runResearchCopilot(params: {
  question: string;
  activeSymbol?: string;
  paperBookContext?: string | null;
  caller?: DataApiCaller;
  llmInvoker?: typeof invokeLLM;
}): Promise<ResearchCopilotResult> {
  const {
    question,
    activeSymbol,
    paperBookContext,
    caller = callDataApi,
    llmInvoker = invokeLLM,
  } = params;

  const fetchedAt = Date.now();

  // Safety boundary: never allow chat to place, modify, cancel, or arm orders
  if (isExecutionAttempt(question)) {
    return {
      answer:
        "Order execution and broker routing are strictly disabled inside ZEE-BOT Copilot. I can analyze live NSE/BSE and global technicals, fundamentals, support/resistance, valuation, filings, and your hypothetical paper ledger, but I cannot place, modify, cancel, or arm any order.",
      blockedExecution: true,
      symbolsAnalyzed: [],
      citations: [
        {
          label: "ZEE-BOT Non-Execution Safety Policy",
          source: "System Guardrail",
          asOf: formatIsoTime(fetchedAt),
        },
      ],
      modelUsed: "deterministic-guardrail",
      fetchedAt,
    };
  }

  let targets = extractTickersFromPrompt(question);
  if (targets.length === 0 && activeSymbol) {
    targets = [resolveTicker(activeSymbol)];
  }
  const wantsMacro =
    /\b(macro|yield|treasury|inflation|cpi|forex|usd\/?inr|rupee|crypto|bitcoin|gold|crude)\b/i.test(
      question
    );
  const wantsFinancials =
    /\b(revenue|income|profit|margin|balance\s*sheet|cash\s*flow|fcf|debt|roe|pe\b|p\/e|valuation|fundamental|dividend|financials|earnings)\b/i.test(
      question
    );

  if (targets.length === 0 && !wantsMacro) {
    targets = [resolveTicker("^NSEI"), resolveTicker("RELIANCE.NS")];
  }

  const citations: CopilotCitation[] = [];
  const evidenceSections: string[] = [];
  const symbolsAnalyzed: string[] = [];

  for (const t of targets.slice(0, 2)) {
    try {
      const dd = await fetchStockDeepDive(t.yahooSymbol, caller);
      symbolsAnalyzed.push(dd.ticker.yahooSymbol);
      const asOf = formatIsoTime(dd.quote.marketTime);
      citations.push({
        label: `${dd.ticker.yahooSymbol} Quote & Technicals`,
        source: "Yahoo Finance + Quant Engine",
        asOf,
      });

      const q = dd.quote;
      const tech = dd.technicals;
      const lines = [
        `### ${dd.quote.displayName} (${dd.ticker.yahooSymbol}) — ${q.exchange} (${q.currency})`,
        `- **Spot Price**: ${fmtMoney(q.price, q.currency)} (${q.change >= 0 ? "+" : ""}${q.changePct.toFixed(2)}% vs prev close ${fmtMoney(q.previousClose, q.currency)}) | Market time: ${asOf}`,
        `- **52W Range**: ${fmtMoney(tech.low52w, q.currency)} – ${fmtMoney(tech.high52w, q.currency)} (Position: ${tech.range52wPositionPct ?? "N/A"}%)`,
        `- **Technicals**: Bias **${tech.bias.toUpperCase()}** (score ${tech.biasScore}/100) | EMA9=${tech.ema9 ?? "N/A"}, EMA21=${tech.ema21 ?? "N/A"}, EMA50=${tech.ema50 ?? "N/A"}, EMA200=${tech.ema200 ?? "N/A"}`,
        `- **Momentum & Volatility**: RSI(14)=${tech.rsi14 ?? "N/A"} (${tech.rsiZone}), MACD=${tech.macd.line ?? "N/A"} vs Signal=${tech.macd.signal ?? "N/A"} (${tech.macd.crossover}), ATR(14)=${tech.atr14 ?? "N/A"} (${tech.atrPct ?? "N/A"}%), Ann. Vol=${tech.annualizedVolatilityPct ?? "N/A"}%`,
        `- **Key Pivots**: Support S1=${tech.pivots.support1 ?? "N/A"}, S2=${tech.pivots.support2 ?? "N/A"} | Resistance R1=${tech.pivots.resistance1 ?? "N/A"}, R2=${tech.pivots.resistance2 ?? "N/A"}`,
        `- **Returns**: 1W=${tech.returns.w1 ?? "N/A"}%, 1M=${tech.returns.m1 ?? "N/A"}%, 3M=${tech.returns.m3 ?? "N/A"}%, YTD=${tech.returns.ytd ?? "N/A"}%, 1Y=${tech.returns.y1 ?? "N/A"}%`,
      ];

      if (dd.insights) {
        const ins = dd.insights;
        lines.push(
          `- **Analyst Insights (Yahoo Finance)**: Rating=${ins.recommendation.rating ?? "N/A"}, Target=${fmtMoney(ins.recommendation.targetPrice, q.currency)}, Valuation=${ins.valuation.description ?? "N/A"} (${ins.valuation.discount ?? "N/A"}), Support=${ins.keyTechnicals.support ?? "N/A"}, Resistance=${ins.keyTechnicals.resistance ?? "N/A"}`
        );
        if (ins.sigDevs.length > 0) {
          lines.push(
            `- **Recent Developments**: ${ins.sigDevs.slice(0, 3).map(d => `${d.date}: ${d.headline}`).join(" | ")}`
          );
        }
      }

      if (dd.holders) {
        lines.push(
          `- **Ownership (Yahoo Finance)**: Insiders=${dd.holders.insiderPercentHeld ?? "N/A"}%, Institutions=${dd.holders.institutionsPercentHeld ?? "N/A"}% (${dd.holders.institutionsCount ?? "N/A"} institutions)`
        );
      }

      if (wantsFinancials && dd.ticker.isEquity) {
        const fin = await fetchFinancialStatements(dd.ticker.yahooSymbol, "annual", caller);
        citations.push({
          label: `${dd.ticker.yahooSymbol} Financials`,
          source: fin.source,
          asOf: formatIsoTime(fin.fetchedAt),
        });
        if (fin.statements.length > 0) {
          const s = fin.statements[0];
          lines.push(
            `- **Latest Annual Financials (${s.fiscalPeriod}, ended ${s.endDate}, Source: ${fin.source})**: Revenue=${fmtMoney(s.revenue, s.currency)}, Operating Income=${fmtMoney(s.operatingIncome, s.currency)}, Net Income=${fmtMoney(s.netIncome, s.currency)}, EPS=${s.epsDiluted ?? "N/A"}, FCF=${fmtMoney(s.freeCashFlow, s.currency)}`
          );
          lines.push(
            `- **Computed Ratios**: P/E=${fin.ratios.priceToEarnings ?? "N/A"}, Gross Margin=${fin.ratios.grossMarginPct ?? "N/A"}%, Op Margin=${fin.ratios.operatingMarginPct ?? "N/A"}%, Net Margin=${fin.ratios.netMarginPct ?? "N/A"}%, ROE=${fin.ratios.roePct ?? "N/A"}%, Debt/Equity=${fin.ratios.debtToEquity ?? "N/A"}`
          );
        } else if (fin.ratios.dividendYieldPct !== null) {
          lines.push(
            `- **TTM Dividend Yield (Yahoo Finance)**: ${fin.ratios.dividendYieldPct}% (${fin.fallbackNotice ?? ""})`
          );
        }
      }

      evidenceSections.push(lines.join("\n"));
    } catch {
      // Continue with remaining symbols
    }
  }

  if (wantsMacro) {
    try {
      const macro = await fetchMacroDashboard(caller);
      citations.push({
        label: "Cross-Asset Macro & FX",
        source: macro.source,
        asOf: formatIsoTime(macro.fetchedAt),
      });
      const yStr = macro.treasuryYields
        .map(y => `${y.tenor}=${y.yieldPct ?? "N/A"}%`)
        .join(", ");
      const fxStr = macro.forexPairs
        .slice(0, 4)
        .map(f => `${f.displayName}=${f.price}`)
        .join(", ");
      const crStr = macro.cryptoSnapshots
        .map(c => `${c.displayName}=$${c.price} (${c.changePct >= 0 ? "+" : ""}${c.changePct}%)`)
        .join(", ");
      evidenceSections.push(
        `### Cross-Asset Macro & FX (${macro.source})\n- **US Treasury Yields**: ${yStr}\n- **Forex**: ${fxStr}\n- **Crypto**: ${crStr}`
      );
    } catch {
      // Ignore macro error
    }
  }

  if (paperBookContext) {
    evidenceSections.push(`### Saved Hypothetical Paper Desk Context\n${paperBookContext}`);
    citations.push({
      label: "Saved Paper Book",
      source: "ZEE-BOT Paper Ledger (Hypothetical)",
      asOf: formatIsoTime(fetchedAt),
    });
  }

  const evidencePacket =
    evidenceSections.length > 0
      ? evidenceSections.join("\n\n")
      : "No live market evidence could be retrieved for the requested query.";

  const deterministicFallback = [
    `Based on live structured telemetry as of **${formatIsoTime(fetchedAt)}**:`,
    "",
    evidencePacket,
    "",
    "_Note: Research and hypothetical analysis only — not personalized investment advice; live broker execution is disabled._",
  ].join("\n");

  try {
    const res = await llmInvoker({
      messages: [
        {
          role: "system",
          content: [
            "You are ZEE-BOT Financial Copilot, an institutional Indian NSE/BSE and global equity research analyst.",
            "Rules:",
            "1. Ground EVERY price, percentage, indicator, ratio, and filing ONLY in the LIVE EVIDENCE PACKET below. Never invent or estimate numbers not present in the packet.",
            "2. Cite the exact data source, timestamp, and fiscal period (when financial statements are referenced).",
            "3. If a requested metric is missing or marked N/A, state explicitly that it is unavailable from the active provider.",
            "4. Keep responses concise, structured, and directly actionable for research (use Markdown tables or short paragraphs).",
            "5. Never suggest or claim to execute live broker orders. Remind that paper books are hypothetical when referenced.",
          ].join("\n"),
        },
        {
          role: "user",
          content: `USER QUESTION:\n${question}\n\nLIVE EVIDENCE PACKET:\n${evidencePacket}`,
        },
      ],
      max_tokens: 900,
    });

    const content = res.choices?.[0]?.message?.content;
    const text =
      typeof content === "string"
        ? content.trim()
        : Array.isArray(content)
          ? content
              .map(p => (p.type === "text" ? p.text : ""))
              .join("\n")
              .trim()
          : "";

    return {
      answer: text || deterministicFallback,
      blockedExecution: false,
      symbolsAnalyzed,
      citations,
      modelUsed: res.model || "built-in-llm",
      fetchedAt,
    };
  } catch {
    return {
      answer: deterministicFallback,
      blockedExecution: false,
      symbolsAnalyzed,
      citations,
      modelUsed: "deterministic-fallback",
      fetchedAt,
    };
  }
}
