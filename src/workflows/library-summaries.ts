import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { bulkImportBatches, bulkImportFiles } from "@/app/db/schemas/bulk-import-schema";
import { chunks } from "@/app/db/schemas/chunk-schema";
import { documents } from "@/app/db/schemas/document-schema";
import { courseSummaries } from "@/app/db/schemas/library-schema";
import { groupDocument } from "@/lib/library/course-grouping";
import { documentTextForSummary, summarizeCourse, summarizeDocument, SummaryQuotaError } from "@/lib/library/summarize";
import { finishSummaryJobIfNoPendingWork, setSummaryJobState, touchSummaryJob } from "@/lib/library/summary-job";

// The free tier allows roughly 15 requests a minute; one request every 5 s stays under it.
const REQUEST_SPACING_MS = 5_000;
const DOCUMENTS_PER_STEP_BATCH = 5;

const quotaNotice = (error: SummaryQuotaError) => error.quota === "day"
  ? "Summaries paused: the summary model's free daily quota is used up. Retry after it resets (midnight Pacific time); the job continues where it stopped."
  : "Summaries paused: the summary model's per-minute rate limit kept being hit. Wait a few minutes, then retry; the job continues where it stopped.";

// ok: false pauses the job and shows the notice on the admin dashboard with a Retry button.
type StepResult = { ok: true } | { ok: false; notice: string; quota: boolean };

/**
 * Summarises every indexed document that has no summary yet, then rebuilds the course
 * roll-ups whose documents changed. Stops and pauses the job when the model's quota
 * runs out; an admin retry starts a new run that continues from there.
 */
export async function runLibrarySummaries() {
  "use workflow";
  try {
    // Uploads that arrive while this run is busy can't start a second run, so keep going
    // until nothing is left; the job only becomes idle when no document is waiting.
    while (true) {
      while (true) {
        const ids = await nextDocumentsToSummarize(DOCUMENTS_PER_STEP_BATCH);
        if (!ids.length) break;
        for (const id of ids) {
          const result = await summarizeDocumentStep(id);
          if (!result.ok) return await pauseJob(result.notice);
        }
      }
      await inheritCourseFromFolder();
      // A course that fails for another reason doesn't hold up the others; they are
      // reported together at the end.
      const failedCourses: string[] = [];
      for (const key of await staleCourseKeys()) {
        const result = await summarizeCourseStep(key);
        if (result.ok) continue;
        if (result.quota) return await pauseJob(result.notice);
        failedCourses.push(result.notice);
      }
      if (failedCourses.length) {
        return await pauseJob(`Summaries paused: ${failedCourses.length} course summar${failedCourses.length === 1 ? "y" : "ies"} failed (${failedCourses.slice(0, 3).join("; ")}). Retry to try again.`);
      }
      if (await finishJob()) return;
    }
  } catch (error) {
    await failJob(error instanceof Error ? error.message : "The summary job failed.");
    throw error;
  }
}

async function nextDocumentsToSummarize(limit: number) {
  "use step";
  const rows = await db.select({ id: documents.id }).from(documents)
    .where(and(eq(documents.status, "indexed"), isNull(documents.summaryStatus)))
    .orderBy(asc(documents.createdAt)).limit(limit);
  return rows.map(({ id }) => id);
}

async function summarizeDocumentStep(documentId: string): Promise<StepResult> {
  "use step";
  const [document] = await db.select({ title: documents.title, filename: documents.originalFilename, userId: documents.userId })
    .from(documents).where(eq(documents.id, documentId)).limit(1);
  if (!document) return { ok: true };

  try {
    const texts = await db.select({ text: chunks.text }).from(chunks)
      .where(eq(chunks.documentId, documentId)).orderBy(asc(chunks.startPosition));
    if (!texts.length) throw new Error("The document has no indexed text.");
    const result = await summarizeDocument({
      title: document.title, filename: document.filename, text: documentTextForSummary(texts.map(({ text }) => text)),
    });

    // Course grouping applies to shared library documents only.
    let grouping = null;
    if (document.userId === null) {
      const [folder] = await db.select({ root: bulkImportBatches.folderName, path: bulkImportFiles.folderPath })
        .from(bulkImportFiles).innerJoin(bulkImportBatches, eq(bulkImportBatches.id, bulkImportFiles.batchId))
        .where(eq(bulkImportFiles.documentId, documentId)).orderBy(desc(bulkImportFiles.updatedAt)).limit(1);
      grouping = groupDocument({
        folderSegments: [folder?.root ?? "", ...(folder?.path ?? "").split("/")],
        filename: document.filename,
        contentCourseCode: result.courseCode,
      });
    }

    await db.update(documents).set({
      summary: result.summary, summaryTopics: result.topics, summaryStatus: "done", summaryError: null, summarizedAt: new Date(),
      courseCode: grouping?.courseCode ?? null, courseLevel: grouping?.level ?? null,
      courseSemester: grouping?.semester ?? null, courseKey: grouping?.key ?? null,
    }).where(eq(documents.id, documentId));
  } catch (error) {
    if (error instanceof SummaryQuotaError) return { ok: false, notice: quotaNotice(error), quota: true };
    // Any other failure is recorded on the document so the job moves on; a retry re-queues it.
    await db.update(documents).set({
      summaryStatus: "failed", summaryError: (error instanceof Error ? error.message : "Summary failed.").slice(0, 500),
    }).where(eq(documents.id, documentId));
  }
  await touchSummaryJob();
  await new Promise((resolve) => setTimeout(resolve, REQUEST_SPACING_MS));
  return { ok: true };
}

/**
 * A document whose folder, name and text give no course code takes the code of the other
 * documents in the same Drive folder, when they all share one (e.g. "Note2_CRD.pdf" next to
 * "STA3033-Course Detail Form.pdf" in a folder called "2nd SEM").
 */
async function inheritCourseFromFolder() {
  "use step";
  await db.execute(sql`
    with folder_of as (
      select distinct on (f.document_id) f.document_id, f.batch_id, coalesce(f.folder_path, '') as path
      from bulk_import_files f where f.document_id is not null
      order by f.document_id, f.updated_at desc
    ), folder_codes as (
      select fo.batch_id, fo.path, min(d.course_code) as code, min(d.course_level) as level,
        count(distinct d.course_code) as codes
      from documents d join folder_of fo on fo.document_id = d.id
      where d.user_id is null and d.course_code is not null
      group by fo.batch_id, fo.path
    )
    update documents d
    set course_code = fc.code, course_key = fc.code, course_level = coalesce(d.course_level, fc.level)
    from folder_of fo join folder_codes fc on fc.batch_id = fo.batch_id and fc.path = fo.path and fc.codes = 1
    where fo.document_id = d.id and d.user_id is null and d.course_code is null and d.summary_status = 'done'`);
}

/** Fingerprint of a course's member summaries; changes when a document is added, removed or re-summarised. */
function signature(members: { id: string; summarizedAt: Date | null }[]) {
  return createHash("sha256")
    .update(members.map(({ id, summarizedAt }) => `${id}:${summarizedAt?.getTime() ?? 0}`).sort().join("|"))
    .digest("hex");
}

/** Course keys whose roll-up is missing or out of date; also removes roll-ups for emptied courses. */
async function staleCourseKeys() {
  "use step";
  const members = await db.select({ key: documents.courseKey, id: documents.id, summarizedAt: documents.summarizedAt })
    .from(documents)
    .where(and(isNull(documents.userId), eq(documents.status, "indexed"), eq(documents.summaryStatus, "done")));
  const byKey = new Map<string, { id: string; summarizedAt: Date | null }[]>();
  for (const member of members) {
    if (!member.key) continue;
    byKey.set(member.key, [...(byKey.get(member.key) ?? []), member]);
  }

  const keys = [...byKey.keys()];
  await db.delete(courseSummaries).where(keys.length ? notInArray(courseSummaries.courseKey, keys) : undefined);
  const existing = keys.length
    ? await db.select({ key: courseSummaries.courseKey, signature: courseSummaries.sourceSignature })
      .from(courseSummaries).where(inArray(courseSummaries.courseKey, keys))
    : [];
  const current = new Map(existing.map(({ key, signature: value }) => [key, value]));
  return keys.filter((key) => current.get(key) !== signature(byKey.get(key)!)).sort();
}

/** The most common non-empty value, e.g. a course's level when its documents disagree. */
function mostCommon(values: (string | null)[]) {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

async function summarizeCourseStep(courseKey: string): Promise<StepResult> {
  "use step";
  const members = await db.select({
    id: documents.id, title: documents.title, summary: documents.summary, topics: documents.summaryTopics,
    summarizedAt: documents.summarizedAt, courseCode: documents.courseCode, level: documents.courseLevel, semester: documents.courseSemester,
  }).from(documents)
    .where(and(isNull(documents.userId), eq(documents.status, "indexed"), eq(documents.summaryStatus, "done"), eq(documents.courseKey, courseKey)))
    .orderBy(asc(documents.title));
  if (!members.length) return { ok: true };

  const courseCode = mostCommon(members.map((member) => member.courseCode));
  const level = mostCommon(members.map((member) => member.level));
  const semester = mostCommon(members.map((member) => member.semester));
  const label = courseCode ?? courseKey.split("|").at(-1)?.toUpperCase() ?? courseKey;
  try {
    const result = await summarizeCourse({
      label, level, semester,
      documents: members.map((member) => ({ title: member.title, summary: member.summary ?? "", topics: member.topics })),
    });
    const values = {
      courseCode, level, semester, label, summary: result.summary, topics: result.topics,
      documentCount: members.length, sourceSignature: signature(members), updatedAt: new Date(),
    };
    await db.insert(courseSummaries).values({ courseKey, ...values })
      .onConflictDoUpdate({ target: courseSummaries.courseKey, set: values });
  } catch (error) {
    if (error instanceof SummaryQuotaError) return { ok: false, notice: quotaNotice(error), quota: true };
    // Reported on the dashboard once the other courses are done; the old roll-up stays
    // in place and a retry rebuilds it.
    const reason = error instanceof Error ? error.message : "unknown error";
    return { ok: false, notice: `${label}: ${reason.slice(0, 150)}`, quota: false };
  }
  await touchSummaryJob();
  await new Promise((resolve) => setTimeout(resolve, REQUEST_SPACING_MS));
  return { ok: true };
}

async function pauseJob(notice: string) {
  "use step";
  await setSummaryJobState({ status: "paused", notice });
}

/** Sets the job idle unless documents arrived meanwhile; returns false to keep working. */
async function finishJob() {
  "use step";
  return finishSummaryJobIfNoPendingWork();
}

async function failJob(message: string) {
  "use step";
  await setSummaryJobState({ status: "paused", notice: `Summaries stopped because of an error: ${message.slice(0, 300)} Retry to continue.` });
}
