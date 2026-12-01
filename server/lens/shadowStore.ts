import { and, asc, desc, eq, gt, lt, or } from "drizzle-orm";
import { shadowControls, shadowFrames, shadowRuns } from "../../drizzle/schema";
import {
  SHADOW_FRAME_PAGE,
  SHADOW_RECENT_RUNS,
  type ShadowReceipt,
  type ShadowRun,
} from "../../shared/lensShadow";
import { getDb } from "../db";
import type { ShadowFrame, ShadowStoredRun } from "./shadowEngine";

export type ShadowControl = { revision: number; activeRunId: string | null };
export const EMPTY_SHADOW_CONTROL: ShadowControl = {
  revision: 0,
  activeRunId: null,
};
export type ShadowMutation<T> = {
  result: T;
  control?: ShadowControl;
  /** Existing locked run first, optional newly inserted run second. */
  current?: ShadowStoredRun;
  next?: ShadowStoredRun;
  frame?: ShadowFrame;
};
export interface ShadowStore {
  status(ownerId: number): Promise<{
    control: ShadowControl;
    active: ShadowStoredRun["run"] | null;
    recent: ShadowRun[];
  }>;
  older(ownerId: number, beforeRunId: string): Promise<ShadowRun[] | undefined>;
  mutate<T>(
    ownerId: number,
    create: boolean,
    apply: (
      control: ShadowControl,
      active: ShadowStoredRun | undefined
    ) => ShadowMutation<T>
  ): Promise<T>;
  get(ownerId: number, runId: string): Promise<ShadowStoredRun | undefined>;
  receipts(
    ownerId: number,
    runId: string,
    before: number
  ): Promise<ShadowReceipt[]>;
  inspect(
    ownerId: number,
    runId: string,
    sequence: number
  ): Promise<ShadowFrame | undefined>;
  replay(ownerId: number, runId: string): AsyncIterable<ShadowFrame>;
}

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Shadow database unavailable");
  return db;
}
const runScope = (ownerId: number, runId: string) =>
  and(eq(shadowRuns.userId, ownerId), eq(shadowRuns.runId, runId));
const frameScope = (ownerId: number, runId: string) =>
  and(eq(shadowFrames.userId, ownerId), eq(shadowFrames.runId, runId));
const toStored = ({
  run,
  progress,
  writer,
}: typeof shadowRuns.$inferSelect) => ({ run, progress, writer });

export const shadowStore: ShadowStore = {
  async status(ownerId) {
    const db = await database();
    return db.transaction(async tx => {
      const [row] = await tx
        .select()
        .from(shadowControls)
        .where(eq(shadowControls.userId, ownerId))
        .limit(1);
      const control = row ?? EMPTY_SHADOW_CONTROL;
      const rows = await tx
        .select({ run: shadowRuns.run })
        .from(shadowRuns)
        .where(eq(shadowRuns.userId, ownerId))
        .orderBy(desc(shadowRuns.startedAt), desc(shadowRuns.runId))
        .limit(SHADOW_RECENT_RUNS + 1);
      const active = control.activeRunId
        ? ((
            await tx
              .select({ run: shadowRuns.run })
              .from(shadowRuns)
              .where(runScope(ownerId, control.activeRunId))
              .limit(1)
          )[0]?.run ?? null)
        : null;
      if (control.activeRunId && !active)
        throw new Error("Shadow control has no current run");
      // Probe the third additive table even when the owner has no capture. Never write on polling.
      await tx
        .select({ sequence: shadowFrames.sequence })
        .from(shadowFrames)
        .where(eq(shadowFrames.userId, ownerId))
        .limit(1);
      return { control, active, recent: rows.map(item => item.run) };
    });
  },
  async older(ownerId, beforeRunId) {
    const db = await database();
    const [cursor] = await db
      .select({ startedAt: shadowRuns.startedAt })
      .from(shadowRuns)
      .where(runScope(ownerId, beforeRunId))
      .limit(1);
    if (!cursor) return undefined;
    const rows = await db
      .select({ run: shadowRuns.run })
      .from(shadowRuns)
      .where(
        and(
          eq(shadowRuns.userId, ownerId),
          or(
            lt(shadowRuns.startedAt, cursor.startedAt),
            and(
              eq(shadowRuns.startedAt, cursor.startedAt),
              lt(shadowRuns.runId, beforeRunId)
            )
          )
        )
      )
      .orderBy(desc(shadowRuns.startedAt), desc(shadowRuns.runId))
      .limit(SHADOW_RECENT_RUNS + 1);
    return rows.map(({ run }) => run);
  },
  async mutate(ownerId, create, apply) {
    const db = await database();
    return db.transaction(async tx => {
      if (create)
        await tx
          .insert(shadowControls)
          .values({ userId: ownerId })
          .onDuplicateKeyUpdate({ set: { userId: ownerId } });
      const [row] = await tx
        .select()
        .from(shadowControls)
        .where(eq(shadowControls.userId, ownerId))
        .for("update");
      const control = row ?? EMPTY_SHADOW_CONTROL;
      const [saved] = control.activeRunId
        ? await tx
            .select()
            .from(shadowRuns)
            .where(runScope(ownerId, control.activeRunId))
            .limit(1)
        : [];
      const active = saved ? toStored(saved) : undefined;
      if (control.activeRunId && !active)
        throw new Error("Shadow write fence has no current run");
      const change = apply(control, active);
      if (change.current) {
        if (
          !active ||
          active.run.id !== change.current.run.id ||
          active.writer !== change.current.writer
        )
          throw new Error("Shadow writer fence mismatch");
        await tx
          .update(shadowRuns)
          .set({ run: change.current.run, progress: change.current.progress })
          .where(runScope(ownerId, change.current.run.id));
      }
      if (change.frame) {
        const seq = change.frame.output.receipt.sequence;
        if (
          !active ||
          !change.current ||
          seq !== active.run.sequence + 1 ||
          seq !== change.current.run.sequence
        )
          throw new Error("Shadow frame sequence mismatch");
        await tx.insert(shadowFrames).values({
          userId: ownerId,
          runId: change.current.run.id,
          sequence: seq,
          frame: change.frame,
        });
      }
      if (change.next) {
        const { run, progress, writer } = change.next;
        await tx.insert(shadowRuns).values({
          userId: ownerId,
          runId: run.id,
          startedAt: run.startedAt,
          run,
          writer,
          progress,
        });
      }
      if (change.control) {
        if (!row) throw new Error("Shadow control not initialized");
        await tx
          .update(shadowControls)
          .set(change.control)
          .where(eq(shadowControls.userId, ownerId));
      }
      return change.result;
    });
  },
  async get(ownerId, runId) {
    const db = await database();
    const [row] = await db
      .select()
      .from(shadowRuns)
      .where(runScope(ownerId, runId))
      .limit(1);
    return row ? toStored(row) : undefined;
  },
  async receipts(ownerId, runId, before) {
    const db = await database();
    const rows = await db
      .select({ frame: shadowFrames.frame })
      .from(shadowFrames)
      .where(and(frameScope(ownerId, runId), lt(shadowFrames.sequence, before)))
      .orderBy(desc(shadowFrames.sequence))
      .limit(SHADOW_FRAME_PAGE + 1);
    return rows.map(row => row.frame.output.receipt);
  },
  async inspect(ownerId, runId, sequence) {
    const db = await database();
    const [row] = await db
      .select({ frame: shadowFrames.frame })
      .from(shadowFrames)
      .where(
        and(frameScope(ownerId, runId), eq(shadowFrames.sequence, sequence))
      )
      .limit(1);
    return row?.frame;
  },
  async *replay(ownerId, runId) {
    const db = await database();
    let after = 0;
    for (;;) {
      const rows = await db
        .select({ sequence: shadowFrames.sequence, frame: shadowFrames.frame })
        .from(shadowFrames)
        .where(
          and(frameScope(ownerId, runId), gt(shadowFrames.sequence, after))
        )
        .orderBy(asc(shadowFrames.sequence))
        .limit(SHADOW_FRAME_PAGE);
      for (const row of rows) {
        if (row.sequence !== row.frame.output.receipt.sequence)
          throw new Error("Stored frame sequence does not match receipt");
        yield row.frame;
        after = row.sequence;
      }
      if (rows.length < SHADOW_FRAME_PAGE) return;
    }
  },
};
