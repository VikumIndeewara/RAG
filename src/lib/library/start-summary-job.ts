import "server-only";
import { after } from "next/server";
import { start } from "workflow/api";
import { reportError } from "@/lib/observability/report-error";
import { runLibrarySummaries } from "@/workflows/library-summaries";
import { claimSummaryJob, setSummaryJobState } from "./summary-job";

/**
 * Starts the summary workflow if the job may run. Automatic triggers (new uploads,
 * finished Drive imports) only start an idle job; an admin retry also restarts a
 * paused one. Returns false when another run already owns the job.
 */
export async function startSummaryJob({ manual }: { manual: boolean }): Promise<boolean> {
  const previous = await claimSummaryJob({ manual });
  if (!previous) return false;
  try {
    const run = await start(runLibrarySummaries, []);
    await setSummaryJobState({ status: "running", runId: run.runId });
    return true;
  } catch (error) {
    // Give the job back so it can be started again.
    await setSummaryJobState({ status: previous.status === "running" ? "idle" : previous.status, notice: previous.notice })
      .catch(() => undefined);
    throw error;
  }
}

/**
 * For route handlers: starts the job after the response is sent. Never throws, so a
 * delete or upload can't fail because of it (outside a request, e.g. in tests, it is skipped).
 */
export function scheduleSummaryJob() {
  try {
    after(triggerSummaryJob);
  } catch (error) {
    reportError(error, { area: "library-summaries", step: "schedule" });
  }
}

/** For automatic triggers: never throws, so uploads and imports aren't affected. */
export async function triggerSummaryJob() {
  try {
    await startSummaryJob({ manual: false });
  } catch (error) {
    reportError(error, { area: "library-summaries", step: "trigger" });
  }
}
