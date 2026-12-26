import { z } from "zod";
import { publicProcedure, router } from "../_core/trpc";
import {
  algoRiskConfigSchema,
  algoStrategySpecSchema,
} from "../../shared/algoLab";
import {
  deleteCustomAlgo,
  executeLiveAlgoArena,
  executeLiveAlgoBacktest,
  executeLiveAlgoDiagnosis,
  getAllAlgos,
  parseExternalTraderAlgo,
  saveCustomAlgo,
} from "./algoLabService";

const rangeEnum = z.enum(["5d", "1mo", "3mo", "6mo", "1y", "2y", "5y"]);
const intervalEnum = z.enum(["5m", "15m", "1h", "1d", "1wk"]);

export const algoLabRouter = router({
  presets: publicProcedure.query(() => getAllAlgos()),

  saveAlgo: publicProcedure
    .input(algoStrategySpecSchema)
    .mutation(({ input }) => saveCustomAlgo(input)),

  deleteAlgo: publicProcedure
    .input(z.object({ id: z.string().min(2).max(80) }))
    .mutation(({ input }) => deleteCustomAlgo(input.id)),

  runBacktest: publicProcedure
    .input(
      z.object({
        symbol: z.string().min(1).max(32),
        range: rangeEnum.default("1y"),
        interval: intervalEnum.default("1d"),
        strategy: algoStrategySpecSchema,
        risk: algoRiskConfigSchema.partial().optional(),
      })
    )
    .mutation(({ input }) => executeLiveAlgoBacktest(input)),

  compare: publicProcedure
    .input(
      z.object({
        symbol: z.string().min(1).max(32),
        range: rangeEnum.default("1y"),
        interval: intervalEnum.default("1d"),
        strategies: z.array(algoStrategySpecSchema).min(2).max(6),
        risk: algoRiskConfigSchema.partial().optional(),
      })
    )
    .mutation(({ input }) => executeLiveAlgoArena(input)),

  parseTraderAlgo: publicProcedure
    .input(
      z.object({
        rawText: z.string().min(5).max(4000),
        traderName: z.string().max(80).optional(),
      })
    )
    .mutation(({ input }) => parseExternalTraderAlgo(input)),

  diagnoseAndImprove: publicProcedure
    .input(
      z.object({
        symbol: z.string().min(1).max(32),
        range: rangeEnum.default("1y"),
        interval: intervalEnum.default("1d"),
        strategy: algoStrategySpecSchema,
        risk: algoRiskConfigSchema.partial().optional(),
      })
    )
    .mutation(({ input }) => executeLiveAlgoDiagnosis(input)),
});
