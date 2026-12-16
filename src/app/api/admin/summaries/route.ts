import { adminRequiredResponse, isAdminRequest } from "@/lib/auth/admin-request";
import { reportError } from "@/lib/observability/report-error";
import { startSummaryJob } from "@/lib/library/start-summary-job";
import { SUMMARY_MODEL } from "@/lib/library/summarize";
import { getSummaryJobState, getSummaryProgress, requeueFailedSummaries, STALE_RUNNING_MINUTES } from "@/lib/library/summary-job";

async function snapshot() {
  const [job, progress] = await Promise.all([getSummaryJobState(), getSummaryProgress()]);
  // A run that stopped reporting can be restarted (the same threshold the job claim uses).
  const stalled = job.status === "running" && job.updatedAt !== null
    && Date.now() - new Date(job.updatedAt).getTime() > STALE_RUNNING_MINUTES * 60_000;
  return { job: { ...job, stalled }, progress, model: SUMMARY_MODEL };
}

/** Status of the library summary job and how many documents and courses are summarised. */
export async function GET() {
  if (!await isAdminRequest()) return adminRequiredResponse();
  try {
    return Response.json(await snapshot(), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    reportError(error, { area: "admin", step: "summary-status" });
    return Response.json({ error: "Could not load the summary status. Has the database migration been run?" }, { status: 503 });
  }
}

/** Starts the job, or retries it after a pause. Failed documents are queued again. */
export async function POST() {
  if (!await isAdminRequest()) return adminRequiredResponse();
  try {
    await requeueFailedSummaries();
    const started = await startSummaryJob({ manual: true });
    if (!started) return Response.json({ error: "The summary job is already running." }, { status: 409 });
    return Response.json(await snapshot(), { status: 202 });
  } catch (error) {
    reportError(error, { area: "admin", step: "summary-start" });
    return Response.json({ error: "The summary job could not be started." }, { status: 503 });
  }
}
