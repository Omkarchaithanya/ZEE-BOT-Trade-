import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { AGENT_INPUT_MODES } from "@shared/lensDisclosures";
import { PAPER_MAX_SHARES } from "@shared/lensLimits";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { agentDesk } from "./agentDesk";
import { answerQuestion } from "./chat";
import {
  buildDesk,
  DEFAULT_SYMBOL,
  hasPrivateFeedAccess,
  symbolExists,
} from "./desk";
import { disclosureSource } from "./disclosures";
import { getSimQuote } from "./feed";
import { getMacroContext } from "./macro";
import {
  getPaperOverview,
  getPaperTicket,
  setPaperPaused,
  submitPaper,
} from "./paper";
import { backtestInputSchema, runBacktest } from "./backtest";

const symbol = z
  .string()
  .min(1)
  .max(16)
  .refine(symbolExists, "Select a supported NSE instrument.");
const requestId = z.string().uuid();
const ticket = z
  .object({
    symbol,
    side: z.enum(["buy", "sell"]),
    quantity: z.number().int().min(1).max(PAPER_MAX_SHARES),
    requestId,
  })
  .strict();
const workspace = protectedProcedure.use(({ ctx, next }) => {
  if (!hasPrivateFeedAccess(ctx.user))
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "This private desk requires the configured owner’s Manus session.",
    });
  return next({ ctx });
});
// The browser includes a non-simple header on its same-origin tRPC calls.
// Cross-origin HTML forms cannot trigger these private controls or consume provider quota.
const deskControl = workspace.use(({ ctx, next }) => {
  if (
    ctx.req.get?.("x-nse-lens-control") !== "1" ||
    !ctx.req.is?.("application/json")
  )
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Use the private desktop controls to request this action.",
    });
  return next({ ctx });
});
const lastAsk = new Map<number, number>();

export const lensRouter = router({
  market: publicProcedure
    .input(z.object({ symbol: symbol.default(DEFAULT_SYMBOL) }))
    .query(({ ctx, input }) => {
      const owner = hasPrivateFeedAccess(ctx.user);
      return {
        ...buildDesk(input.symbol, owner),
        ownerId: owner ? (ctx.user?.id ?? null) : null,
      };
    }),
  deskAccess: publicProcedure.query(({ ctx }) => {
    const owner = hasPrivateFeedAccess(ctx.user);
    return {
      privateMarketAccess: owner,
      workspaceAccess: owner,
      ownerId: owner ? (ctx.user?.id ?? null) : null,
    };
  }),
  macroContext: workspace.query(async ({ ctx }) => ({
    ...(await getMacroContext()),
    ownerId: ctx.user.id,
  })),
  disclosureStatus: workspace.query(({ ctx }) => {
    const serverAt = Date.now();
    return {
      ...disclosureSource.snapshot(serverAt),
      ownerId: ctx.user.id,
      serverAt,
    };
  }),
  disclosureRefresh: deskControl.mutation(async ({ ctx }) => {
    await disclosureSource.refresh();
    if (!hasPrivateFeedAccess(ctx.user))
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Private owner access is required.",
      });
    const serverAt = Date.now();
    return {
      ...disclosureSource.snapshot(serverAt),
      ownerId: ctx.user.id,
      serverAt,
    };
  }),
  ask: workspace
    .input(z.object({ text: z.string().trim().min(2).max(500), symbol }))
    .mutation(async ({ ctx, input }) => {
      const now = Date.now();
      if (now - (lastAsk.get(ctx.user.id) ?? 0) < 2_000)
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Wait a moment before sending another question.",
        });
      if (lastAsk.size > 500)
        for (const [id, at] of lastAsk)
          if (now - at > 300_000) lastAsk.delete(id);
      lastAsk.set(ctx.user.id, now);
      return answerQuestion(input.text, input.symbol, true);
    }),
  paper: workspace.query(async ({ ctx }) => ({
    ...(await getPaperOverview(ctx.user.id, ticker =>
      getSimQuote(ticker, true)
    )),
    ownerId: ctx.user.id,
  })),
  paperPause: workspace
    .input(z.object({ paused: z.boolean() }).strict())
    .mutation(({ ctx, input }) => setPaperPaused(ctx.user.id, input.paused)),
  paperOrder: workspace
    .input(ticket)
    .mutation(({ ctx, input }) =>
      submitPaper(ctx.user.id, input, ticker => getSimQuote(ticker, true))
    ),
  paperTicket: workspace
    .input(z.object({ requestId }).strict())
    .query(({ ctx, input }) => getPaperTicket(ctx.user.id, input.requestId)),
  paperCloseUnresolved: workspace
    .input(ticket)
    .mutation(({ ctx, input }) =>
      submitPaper(
        ctx.user.id,
        input,
        () => undefined,
        undefined,
        "close-unresolved"
      )
    ),
  agentStatus: workspace.query(({ ctx }) => agentDesk.status(ctx.user)),
  agentStart: deskControl
    .input(
      z
        .object({
          strategy: z.enum(["trend", "breakout", "reversion"]),
          inputMode: z.enum(AGENT_INPUT_MODES),
          expectedRevision: z
            .number()
            .int()
            .min(0)
            .max(Number.MAX_SAFE_INTEGER - 1),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => agentDesk.start(ctx.user, input)),
  agentPause: deskControl.mutation(({ ctx }) => agentDesk.pause(ctx.user)),
  backtest: workspace.input(backtestInputSchema).mutation(({ input }) => {
    try {
      return runBacktest(input);
    } catch (error) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          error instanceof Error
            ? error.message
            : "Unable to parse this dataset.",
      });
    }
  }),
});
