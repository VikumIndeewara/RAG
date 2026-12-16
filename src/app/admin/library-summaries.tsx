"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type SummaryState = {
  job: { status: "idle" | "running" | "paused"; notice: string | null; updatedAt: string | null; stalled: boolean };
  progress: { documents: { done: number; pending: number; failed: number }; courses: number };
  model: string;
};

// Faster while running; slower otherwise, so a job started by an upload or Drive import
// (or one that pauses later) still shows up without reloading the page.
const RUNNING_POLL_MS = 10_000;
const IDLE_POLL_MS = 30_000;

/** Admin panel for the background job that writes document and course summaries. */
export function LibrarySummaries() {
  const router = useRouter();
  const [state, setState] = useState<SummaryState | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);

  const request = useCallback(async (init?: RequestInit) => {
    const response = await fetch("/api/admin/summaries", { cache: "no-store", ...init });
    const payload = await response.json().catch(() => ({})) as SummaryState & { error?: string };
    if (response.status === 401) {
      router.replace("/admin/login");
      throw new Error("Admin sign-in is required.");
    }
    if (!response.ok) throw new Error(payload.error || "Could not load the summary status.");
    return payload;
  }, [router]);

  const running = state?.job.status === "running";

  useEffect(() => {
    let active = true;
    const load = () => request()
      .then((next) => { if (active) { setState(next); setError(""); } })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load the summary status."); });
    void load();
    const timer = setInterval(() => void load(), running ? RUNNING_POLL_MS : IDLE_POLL_MS);
    return () => { active = false; clearInterval(timer); };
  }, [request, running]);

  async function start() {
    setStarting(true);
    setError("");
    try {
      setState(await request({ method: "POST" }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The summary job could not be started.");
    } finally {
      setStarting(false);
    }
  }

  const docs = state?.progress.documents;
  const total = docs ? docs.done + docs.pending + docs.failed : 0;
  const percent = total && docs ? Math.round((docs.done / total) * 100) : 0;
  const paused = state?.job.status === "paused";
  const stalled = Boolean(running && state?.job.stalled);
  const canStart = state && (stalled || (!running && (paused || (docs?.pending ?? 0) > 0 || (docs?.failed ?? 0) > 0)));
  const status = !state ? "" : stalled ? "Stalled" : running ? "Running" : paused ? "Paused" : docs?.pending || docs?.failed ? "Waiting" : "Up to date";

  return <section className="admin-import-section" aria-labelledby="summaries-title">
    <div>
      <p className="admin-eyebrow">LIBRARY OVERVIEWS</p>
      <h2 id="summaries-title">Document and course summaries</h2>
      <p className="admin-description">Each PDF gets a short summary, and each course a roll-up, so &quot;Summarize my resources&quot; can cover the whole library. New PDFs are summarised automatically in the background{state ? ` with ${state.model} (free tier)` : ""}.</p>
    </div>

    {paused && state?.job.notice && <div className="admin-summary-paused" role="alert">
      <p>{state.job.notice}</p>
      <button className="admin-refresh" type="button" onClick={() => void start()} disabled={starting}>{starting ? "Retrying…" : "Retry now"}</button>
    </div>}

    {state && docs && <article className="admin-import-card">
      <div className="admin-import-heading">
        <div><strong>{docs.done.toLocaleString()} of {total.toLocaleString()} documents summarised</strong><span>{state.progress.courses} course roll-ups</span></div>
        <span className={`admin-import-status ${stalled ? "status-failed" : running ? "status-processing" : paused ? "status-paused" : status === "Up to date" ? "status-completed" : ""}`}>{status}</span>
      </div>
      <progress value={docs.done} max={total || 1} aria-label={`${percent}% of documents summarised`} />
      <p className="admin-import-counts">{docs.pending.toLocaleString()} waiting · {docs.failed.toLocaleString()} failed{docs.failed ? " (retried when you start the job)" : ""}</p>
      {stalled && <p className="admin-import-counts">The running job hasn&apos;t reported progress for over 30 minutes. Restart it to continue.</p>}
      {canStart && !paused && <button className="admin-retry-button" type="button" onClick={() => void start()} disabled={starting}>{starting ? "Starting…" : stalled ? "Restart" : docs.failed && !docs.pending ? "Retry failed" : "Summarise now"}</button>}
    </article>}

    {error && <div className="admin-error admin-banner" role="alert">{error}</div>}
    {state?.job.updatedAt && <p className="admin-updated">Last activity {new Date(state.job.updatedAt).toLocaleString()}</p>}
  </section>;
}
