import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { AGENT_INPUT_MODES } from "@shared/lensDisclosures";
import { SHADOW_MAX_FRAMES } from "@shared/lensShadow";
import { AGENT_UNIVERSE } from "@shared/lensAgent";
import {
  LIVE_AGENT_CAPS,
  LIVE_CANCEL_CONFIRMATION,
  LIVE_CONFIRMATION,
  LIVE_REDUCE_CONFIRMATION,
} from "@shared/liveExecution";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { agentDesk } from "./agentDesk";
import { shadowDesk } from "./shadowDesk";
import { runShadowDrills } from "./shadowDrills";
import { backtestInputSchema, runBacktest } from "./backtest";
import { answerQuestion } from "./chat";
import {
  buildDesk,
  DEFAULT_SYMBOL,
  hasPrivateFeedAccess,
  symbolExists,
} from "./desk";
import { disclosureSource } from "./disclosures";
import { eventAnalystInput, analyzeOfficialEvent } from "./eventAnalyst";
import { liveExecution } from "./liveExecution";
import { getMacroContext } from "./macro";
import { robustnessInputSchema, runRobustness } from "./robustness";

const symbol = z
  .string()
  .min(1)
  .max(16)
  .refine(symbolExists, "Select a supported NSE instrument.");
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
const lastResearch = new Map<number, number>();
const shadowRunId = z.string().uuid();
const shadowRevision = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER - 1);
const shadowSequence = z.number().int().min(1).max(SHADOW_MAX_FRAMES);

const clientOrderId = z.string().regex(/^NSEL[a-f0-9]{32}$/);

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
      return answerQuestion(input.text, input.symbol, true, () =>
        agentDesk.activity(ctx.user)
      );
    }),
  agentStatus: workspace
    .input(
      z
        .object({
          chartSymbol: z
            .string()
            .min(1)
            .max(16)
            .refine(
              value => AGENT_UNIVERSE.some(item => item.symbol === value),
              "Select a supported paper cash equity."
            ),
        })
        .strict()
        .optional()
    )
    .query(({ ctx, input }) =>
      input ? agentDesk.status(ctx.user, input) : agentDesk.status(ctx.user)
    ),
  agentStart: deskControl
    .input(
      z
        .object({
          strategy: z.enum(["trend", "breakout", "reversion"]),
          inputMode: z.enum(AGENT_INPUT_MODES),
          entrySymbol: z
            .string()
            .min(1)
            .max(16)
            .refine(
              value => AGENT_UNIVERSE.some(item => item.symbol === value),
              "Select a supported paper cash equity."
            )
            .optional(),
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
  liveStatus: workspace.query(({ ctx }) => liveExecution.status(ctx.user)),
  liveReconcile: deskControl.mutation(({ ctx }) =>
    liveExecution.reconcile(ctx.user)
  ),
  liveStart: deskControl
    .input(
      z
        .object({
          symbol,
          strategy: z.enum(["trend", "breakout", "reversion"]),
          inputMode: z.enum(AGENT_INPUT_MODES),
          maxOrderRupees: z
            .number()
            .int()
            .min(1)
            .max(LIVE_AGENT_CAPS.maxOrderRupees),
          dailyLossRupees: z
            .number()
            .int()
            .min(1)
            .max(LIVE_AGENT_CAPS.dailyLossRupees),
          durationMinutes: z
            .number()
            .int()
            .min(LIVE_AGENT_CAPS.minDurationMinutes)
            .max(LIVE_AGENT_CAPS.durationMinutes),
          expectedRevision: z
            .number()
            .int()
            .min(0)
            .max(Number.MAX_SAFE_INTEGER - 1),
          confirmation: z.literal(LIVE_CONFIRMATION),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => liveExecution.start(ctx.user, input)),
  liveHalt: deskControl.mutation(({ ctx }) => liveExecution.halt(ctx.user)),
  liveModify: deskControl
    .input(
      z
        .object({
          clientOrderId,
          quantity: z.number().int().min(1).max(LIVE_AGENT_CAPS.maxQuantity),
          confirmation: z.literal(LIVE_REDUCE_CONFIRMATION),
        })
        .strict()
    )
    .mutation(({ ctx, input }) =>
      liveExecution.changeOrder(
        ctx.user,
        input.clientOrderId,
        "reduce",
        input.quantity
      )
    ),
  liveCancel: deskControl
    .input(
      z
        .object({
          clientOrderId,
          confirmation: z.literal(LIVE_CANCEL_CONFIRMATION),
        })
        .strict()
    )
    .mutation(({ ctx, input }) =>
      liveExecution.changeOrder(ctx.user, input.clientOrderId, "cancel")
    ),
  shadowStatus: workspace.query(({ ctx }) => shadowDesk.status(ctx.user)),
  shadowStart: deskControl
    .input(
      z
        .object({
          strategy: z.enum(["trend", "breakout", "reversion"]),
          expectedRevision: shadowRevision,
          attested: z.literal(true),
        })
        .strict()
    )
    .mutation(({ ctx, input }) => shadowDesk.start(ctx.user, input)),
  shadowStop: deskControl
    .input(z.object({ expectedRevision: shadowRevision }).strict())
    .mutation(({ ctx, input }) =>
      shadowDesk.stop(ctx.user, input.expectedRevision)
    ),
  shadowSession: workspace
    .input(z.object({ runId: shadowRunId }).strict())
    .query(({ ctx, input }) => shadowDesk.session(ctx.user, input.runId)),
  shadowRuns: workspace
    .input(z.object({ beforeRunId: shadowRunId }).strict())
    .query(({ ctx, input }) => shadowDesk.older(ctx.user, input.beforeRunId)),
  shadowFrames: workspace
    .input(
      z
        .object({ runId: shadowRunId, before: shadowSequence.optional() })
        .strict()
    )
    .query(({ ctx, input }) =>
      shadowDesk.frames(ctx.user, input.runId, input.before)
    ),
  shadowInspect: workspace
    .input(z.object({ runId: shadowRunId, sequence: shadowSequence }).strict())
    .query(({ ctx, input }) =>
      shadowDesk.inspect(ctx.user, input.runId, input.sequence)
    ),
  shadowReplay: deskControl
    .input(z.object({ runId: shadowRunId }).strict())
    .mutation(({ ctx, input }) => shadowDesk.replay(ctx.user, input.runId)),
  shadowDrills: deskControl.mutation(({ ctx }) => ({
    ...runShadowDrills(),
    ownerId: ctx.user.id,
    serverAt: Date.now(),
  })),
  eventAnalyst: deskControl
    .input(eventAnalystInput)
    .mutation(({ ctx, input }) => analyzeOfficialEvent(input, ctx.user.id)),
  robustness: deskControl
    .input(robustnessInputSchema)
    .mutation(({ ctx, input }) => {
      const now = Date.now();
      if ((lastResearch.get(ctx.user.id) ?? 0) > now)
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message:
            "Wait a few seconds before running another historical evaluation.",
        });
      lastResearch.set(ctx.user.id, now + 4_000);
      try {
        return { ...runRobustness(input), ownerId: ctx.user.id, serverAt: now };
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            error instanceof Error
              ? error.message
              : "Historical evaluation could not complete.",
        });
      }
    }),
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
