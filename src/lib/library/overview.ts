import "server-only";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { documents } from "@/app/db/schemas/document-schema";
import { courseSummaries } from "@/app/db/schemas/library-schema";
import type { OverviewIntent } from "./overview-intent";

// Space for document summaries in one prompt; past it, documents are listed by title only,
// so the overview still covers every document.
const DOCUMENT_SUMMARY_BUDGET_CHARS = 14_000;

export type OverviewContext = { title: string; context: string };

const LEVEL_ORDER = (level: string | null) => level ? Number.parseInt(level, 10) : Number.MAX_SAFE_INTEGER;

/**
 * The summaries an overview answer is written from, or null when there are none
 * yet (the summary job hasn't run), in which case normal search answers instead.
 */
export async function buildOverviewContext(intent: OverviewIntent, userId: string): Promise<OverviewContext | null> {
  return intent.kind === "course" ? buildCourseContext(intent.courseCode) : buildLibraryContext(userId);
}

/** Summary lines within the budget, then the remaining documents by title. */
function documentLines(items: { title: string; summary: string | null }[]) {
  const lines: string[] = [];
  let used = 0;
  const titlesOnly: string[] = [];
  for (const item of items) {
    const line = `- ${item.title}: ${item.summary ?? ""}`;
    if (used + line.length <= DOCUMENT_SUMMARY_BUDGET_CHARS) {
      lines.push(line);
      used += line.length;
    } else {
      titlesOnly.push(item.title);
    }
  }
  if (titlesOnly.length) lines.push(`- Also (${titlesOnly.length} more, titles only): ${titlesOnly.join("; ")}`);
  return lines.join("\n");
}

/** How many summarised shared documents each course currently has (roll-ups can lag after deletions). */
async function liveCourseCounts() {
  const rows = await db.select({ key: documents.courseKey, count: sql<number>`count(*)::int` })
    .from(documents)
    .where(and(isNull(documents.userId), eq(documents.status, "indexed"), eq(documents.summaryStatus, "done")))
    .groupBy(documents.courseKey);
  return new Map(rows.flatMap(({ key, count }) => key ? [[key, Number(count)] as const] : []));
}

async function buildLibraryContext(userId: string): Promise<OverviewContext | null> {
  const [storedCourses, counts, ownDocuments] = await Promise.all([
    db.select().from(courseSummaries),
    liveCourseCounts(),
    db.select({ title: documents.title, summary: documents.summary })
      .from(documents)
      .where(and(eq(documents.userId, userId), eq(documents.status, "indexed"), eq(documents.summaryStatus, "done")))
      .orderBy(desc(documents.createdAt)),
  ]);
  // Skip roll-ups whose documents have all been deleted since they were written.
  const courses = storedCourses.filter((course) => (counts.get(course.courseKey) ?? 0) > 0);
  if (!courses.length && !ownDocuments.length) return null;

  courses.sort((a, b) => LEVEL_ORDER(a.level) - LEVEL_ORDER(b.level)
    || (a.semester ?? "~").localeCompare(b.semester ?? "~") || a.label.localeCompare(b.label));
  const sections: string[] = [];
  let currentLevel: string | null | undefined;
  let sharedTotal = 0;
  for (const course of courses) {
    if (course.level !== currentLevel) {
      currentLevel = course.level;
      sections.push(`## ${course.level ?? "Other courses"}`);
    }
    const count = counts.get(course.courseKey) ?? course.documentCount;
    sharedTotal += count;
    const where = course.semester ? `, ${course.semester}` : "";
    sections.push(`### ${course.label}${where} (${count} documents)\n${course.summary}${course.topics.length ? `\nTopics: ${course.topics.join(", ")}` : ""}`);
  }
  if (ownDocuments.length) {
    sections.push(`## The user's own uploads (${ownDocuments.length})`);
    sections.push(documentLines(ownDocuments));
  }
  return {
    title: `Whole library: ${courses.length} courses, ${sharedTotal + ownDocuments.length} documents`,
    context: sections.join("\n\n"),
  };
}

async function buildCourseContext(courseCode: string): Promise<OverviewContext | null> {
  const [course] = await db.select().from(courseSummaries).where(eq(courseSummaries.courseCode, courseCode)).limit(1);
  if (!course) return null;
  const members = await db.select({ title: documents.title, summary: documents.summary })
    .from(documents)
    .where(and(isNull(documents.userId), eq(documents.status, "indexed"), eq(documents.summaryStatus, "done"), eq(documents.courseKey, course.courseKey)))
    .orderBy(asc(documents.title));
  if (!members.length) return null;
  const where = [course.level, course.semester].filter(Boolean).join(", ");
  return {
    title: `${course.label}${where ? ` (${where})` : ""}: ${members.length} documents`,
    context: `## ${course.label}${where ? ` (${where})` : ""}\n${course.summary}${course.topics.length ? `\nTopics: ${course.topics.join(", ")}` : ""}\n\n### Documents\n`
      + documentLines(members),
  };
}
