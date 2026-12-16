import "server-only";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/app/db/db";
import { documents } from "@/app/db/schemas/document-schema";
import { courseSummaries } from "@/app/db/schemas/library-schema";
import type { OverviewIntent } from "./overview-intent";

const MAX_USER_DOCUMENTS = 30;
const MAX_COURSE_DOCUMENTS = 60;

export type OverviewContext = { title: string; context: string };

const LEVEL_ORDER = (level: string | null) => level ? Number.parseInt(level, 10) : Number.MAX_SAFE_INTEGER;

/**
 * The summaries an overview answer is written from, or null when there are none
 * yet (the summary job hasn't run), in which case normal search answers instead.
 */
export async function buildOverviewContext(intent: OverviewIntent, userId: string): Promise<OverviewContext | null> {
  return intent.kind === "course" ? buildCourseContext(intent.courseCode) : buildLibraryContext(userId);
}

async function buildLibraryContext(userId: string): Promise<OverviewContext | null> {
  const [courses, ownDocuments] = await Promise.all([
    db.select().from(courseSummaries),
    db.select({ title: documents.title, summary: documents.summary, topics: documents.summaryTopics })
      .from(documents)
      .where(and(eq(documents.userId, userId), eq(documents.status, "indexed"), eq(documents.summaryStatus, "done")))
      .orderBy(desc(documents.createdAt)).limit(MAX_USER_DOCUMENTS),
  ]);
  if (!courses.length && !ownDocuments.length) return null;

  courses.sort((a, b) => LEVEL_ORDER(a.level) - LEVEL_ORDER(b.level)
    || (a.semester ?? "~").localeCompare(b.semester ?? "~") || a.label.localeCompare(b.label));
  const sections: string[] = [];
  let currentLevel: string | null | undefined;
  for (const course of courses) {
    if (course.level !== currentLevel) {
      currentLevel = course.level;
      sections.push(`## ${course.level ?? "Other courses"}`);
    }
    const where = course.semester ? `, ${course.semester}` : "";
    sections.push(`### ${course.label}${where} (${course.documentCount} documents)\n${course.summary}${course.topics.length ? `\nTopics: ${course.topics.join(", ")}` : ""}`);
  }
  if (ownDocuments.length) {
    sections.push("## The user's own uploads");
    sections.push(ownDocuments.map((document) => `- ${document.title}: ${document.summary}`).join("\n"));
  }
  const documentTotal = courses.reduce((sum, course) => sum + course.documentCount, 0) + ownDocuments.length;
  return {
    title: `Whole library: ${courses.length} courses, ${documentTotal} documents`,
    context: sections.join("\n\n"),
  };
}

async function buildCourseContext(courseCode: string): Promise<OverviewContext | null> {
  const [course] = await db.select().from(courseSummaries).where(eq(courseSummaries.courseCode, courseCode)).limit(1);
  if (!course) return null;
  const members = await db.select({ title: documents.title, summary: documents.summary })
    .from(documents)
    .where(and(isNull(documents.userId), eq(documents.courseKey, course.courseKey), eq(documents.summaryStatus, "done")))
    .orderBy(asc(documents.title)).limit(MAX_COURSE_DOCUMENTS);
  const where = [course.level, course.semester].filter(Boolean).join(", ");
  return {
    title: `${course.label}${where ? ` (${where})` : ""}: ${course.documentCount} documents`,
    context: `## ${course.label}${where ? ` (${where})` : ""}\n${course.summary}${course.topics.length ? `\nTopics: ${course.topics.join(", ")}` : ""}\n\n### Documents\n`
      + members.map((member) => `- ${member.title}: ${member.summary}`).join("\n"),
  };
}
