import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { appSettings } from "@/app/db/schemas/app-settings-schema";
import { documents } from "@/app/db/schemas/document-schema";
import { courseSummaries } from "@/app/db/schemas/library-schema";

/*
 * State of the background job that summarises documents and courses, kept in
 * app_settings so the admin dashboard, the workflow and the triggers agree.
 *   idle     nothing running; new documents start it automatically
 *   running  a workflow run owns it (updatedAt is its heartbeat)
 *   paused   stopped on a quota limit; only an admin retry restarts it
 */

const JOB_KEY = "library_summary_job";
// A run that hasn't reported progress for this long is assumed dead and can be replaced.
export const STALE_RUNNING_MINUTES = 30;

export type SummaryJobStatus = "idle" | "running" | "paused";
export type SummaryJobState = { status: SummaryJobStatus; notice: string | null; runId: string | null; updatedAt: string | null };

function toState(value: unknown, updatedAt: Date | null): SummaryJobState {
  const record = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const status = record.status === "running" || record.status === "paused" ? record.status : "idle";
  return {
    status,
    notice: typeof record.notice === "string" ? record.notice : null,
    runId: typeof record.runId === "string" ? record.runId : null,
    updatedAt: updatedAt?.toISOString() ?? null,
  };
}

export async function getSummaryJobState(): Promise<SummaryJobState> {
  const [row] = await db.select({ value: appSettings.value, updatedAt: appSettings.updatedAt })
    .from(appSettings).where(eq(appSettings.key, JOB_KEY)).limit(1);
  return toState(row?.value, row?.updatedAt ?? null);
}

/**
 * Marks the job as running if it may start: when idle, or (for an admin retry) when paused
 * or when a previous run stopped reporting. Returns the previous state, or null if another
 * run owns the job.
 */
export async function claimSummaryJob({ manual }: { manual: boolean }): Promise<SummaryJobState | null> {
  const previous = await getSummaryJobState();
  const allowed = manual
    ? sql`(${appSettings.value}->>'status' in ('idle', 'paused') or ${appSettings.updatedAt} < now() - make_interval(mins => ${STALE_RUNNING_MINUTES}))`
    : sql`(${appSettings.value}->>'status' = 'idle' or (${appSettings.value}->>'status' = 'running' and ${appSettings.updatedAt} < now() - make_interval(mins => ${STALE_RUNNING_MINUTES})))`;
  const claimed = await db.update(appSettings)
    .set({ value: { status: "running", notice: null, runId: null }, updatedAt: new Date() })
    .where(and(eq(appSettings.key, JOB_KEY), allowed))
    .returning({ key: appSettings.key });
  if (claimed.length) return previous;
  // The migration creates the row; recreate it if it's missing.
  const inserted = await db.insert(appSettings)
    .values({ key: JOB_KEY, value: { status: "running", notice: null, runId: null } })
    .onConflictDoNothing().returning({ key: appSettings.key });
  return inserted.length ? previous : null;
}

export async function setSummaryJobState(state: { status: SummaryJobStatus; notice?: string | null; runId?: string | null }) {
  await db.insert(appSettings)
    .values({ key: JOB_KEY, value: { status: state.status, notice: state.notice ?? null, runId: state.runId ?? null }, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value: { status: state.status, notice: state.notice ?? null, runId: state.runId ?? null }, updatedAt: new Date() },
    });
}

/**
 * Sets the running job idle in one statement that also checks no indexed document is
 * waiting, so an upload that arrives at the last moment isn't left unsummarised.
 * Returns false when there is more work.
 */
export async function finishSummaryJobIfNoPendingWork(): Promise<boolean> {
  const finished = await db.update(appSettings)
    .set({ value: { status: "idle", notice: null, runId: null }, updatedAt: new Date() })
    .where(and(eq(appSettings.key, JOB_KEY), sql`not exists (
      select 1 from ${documents} where ${documents.status} = 'indexed' and ${documents.summaryStatus} is null)`))
    .returning({ key: appSettings.key });
  return finished.length > 0;
}

/** Records progress so a long run isn't mistaken for a dead one. */
export async function touchSummaryJob() {
  await db.update(appSettings).set({ updatedAt: new Date() }).where(eq(appSettings.key, JOB_KEY));
}

/** Puts failed documents back in the queue (used by the admin retry). */
export async function requeueFailedSummaries() {
  await db.update(documents).set({ summaryStatus: null, summaryError: null })
    .where(eq(documents.summaryStatus, "failed"));
}

export async function getSummaryProgress() {
  const [counts] = await db.select({
    done: sql<number>`count(*) filter (where ${documents.summaryStatus} = 'done')::int`,
    pending: sql<number>`count(*) filter (where ${documents.summaryStatus} is null)::int`,
    failed: sql<number>`count(*) filter (where ${documents.summaryStatus} = 'failed')::int`,
  }).from(documents).where(eq(documents.status, "indexed"));
  const [courses] = await db.select({ total: sql<number>`count(*)::int` }).from(courseSummaries);
  return {
    documents: { done: counts?.done ?? 0, pending: counts?.pending ?? 0, failed: counts?.failed ?? 0 },
    courses: courses?.total ?? 0,
  };
}
