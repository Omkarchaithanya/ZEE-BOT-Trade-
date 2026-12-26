import { z } from "zod";
import { publicProcedure, router } from "../_core/trpc";
import {
  convertCurrencyLive,
  fetchEarningsAndFilings,
  fetchFinancialStatements,
  fetchLiveQuantSignals,
  fetchMacroDashboard,
  fetchMarketOverview,
  fetchOptionsChain,
  fetchScreener,
  fetchStockChart,
  fetchStockComparison,
  fetchStockDeepDive,
} from "./financialApi";
import { runResearchCopilot } from "./researchCopilot";
import { resolveTicker } from "./tickerResolver";

const rangeEnum = z.enum([
  "1d",
  "5d",
  "1mo",
  "3mo",
  "6mo",
  "ytd",
  "1y",
  "2y",
  "5y",
]);

const intervalEnum = z.enum(["1m", "5m", "15m", "1h", "1d", "1wk", "1mo"]);

export const researchRouter = router({
  resolve: publicProcedure
    .input(z.object({ symbol: z.string().min(1).max(40) }))
    .query(({ input }) => resolveTicker(input.symbol)),

  overview: publicProcedure.query(() => fetchMarketOverview()),

  chart: publicProcedure
    .input(
      z.object({
        symbol: z.string().min(1).max(40).default("RELIANCE.NS"),
        range: rangeEnum.default("6mo"),
        interval: intervalEnum.default("1d"),
      })
    )
    .query(({ input }) =>
      fetchStockChart(input.symbol, input.range, input.interval)
    ),

  compare: publicProcedure
    .input(
      z.object({
        symbols: z.array(z.string().min(1).max(40)).min(1).max(4),
        range: rangeEnum.default("6mo"),
        interval: intervalEnum.default("1d"),
      })
    )
    .query(({ input }) =>
      fetchStockComparison(input.symbols, input.range, input.interval)
    ),

  deepDive: publicProcedure
    .input(z.object({ symbol: z.string().min(1).max(40) }))
    .query(({ input }) => fetchStockDeepDive(input.symbol)),

  financials: publicProcedure
    .input(
      z.object({
        symbol: z.string().min(1).max(40),
        periodType: z.enum(["annual", "quarterly"]).default("annual"),
      })
    )
    .query(({ input }) =>
      fetchFinancialStatements(input.symbol, input.periodType)
    ),

  earningsAndFilings: publicProcedure
    .input(z.object({ symbol: z.string().min(1).max(40) }))
    .query(({ input }) => fetchEarningsAndFilings(input.symbol)),

  screener: publicProcedure
    .input(
      z
        .object({
          universe: z.enum(["all", "IN_NSE", "US"]).default("all"),
        })
        .optional()
    )
    .query(({ input }) => fetchScreener(input?.universe ?? "all")),

  macro: publicProcedure.query(() => fetchMacroDashboard()),

  convertCurrency: publicProcedure
    .input(
      z.object({
        from: z.string().min(3).max(5),
        to: z.string().min(3).max(5),
        amount: z.number().positive().max(1_000_000_000),
      })
    )
    .query(({ input }) =>
      convertCurrencyLive(input.from, input.to, input.amount)
    ),

  optionsChain: publicProcedure
    .input(
      z.object({
        underlying: z.string().min(1).max(40),
        contractType: z.enum(["call", "put"]).optional(),
      })
    )
    .query(({ input }) =>
      fetchOptionsChain(input.underlying, input.contractType)
    ),

  liveSignals: publicProcedure.query(() => fetchLiveQuantSignals()),

  copilotAsk: publicProcedure
    .input(
      z.object({
        question: z.string().min(1).max(1200),
        activeSymbol: z.string().max(40).optional(),
      })
    )
    .mutation(({ input }) =>
      runResearchCopilot({
        question: input.question,
        activeSymbol: input.activeSymbol,
      })
    ),
});
