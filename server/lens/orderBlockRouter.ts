import { z } from "zod";
import { publicProcedure, router } from "../_core/trpc";
import {
  getFnoUniverse,
  getOrderBlockFunnel,
  inspectOrderBlockStock,
  runLiveOrderBlockBacktest,
} from "./orderBlockService";

export const orderBlockRouter = router({
  universe: publicProcedure.query(() => getFnoUniverse()),

  funnel: publicProcedure
    .input(
      z
        .object({
          sort: z.enum(["MAX_GAINS", "SETUP_SCORE", "FLOW_SCORE"]).optional(),
          side: z.enum(["ALL", "BULL", "BEAR"]).optional(),
          sector: z.string().max(40).optional(),
          limit: z.number().int().min(6).max(24).optional(),
        })
        .optional()
    )
    .query(({ input }) => getOrderBlockFunnel(input ?? {})),

  stockInspect: publicProcedure
    .input(
      z.object({
        symbol: z.string().min(1).max(32),
      })
    )
    .query(({ input }) => inspectOrderBlockStock(input.symbol)),

  backtest: publicProcedure
    .input(
      z.object({
        symbol: z.string().min(1).max(32),
        zoneKind: z.enum(["wick", "body"]).optional(),
        stopKind: z.enum(["atr50", "zone25"]).optional(),
        costPct: z.number().min(0).max(1).optional(),
      })
    )
    .query(({ input }) => runLiveOrderBlockBacktest(input)),
});
