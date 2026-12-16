import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** One summary per course in the shared library, built from its documents' summaries. */
export const courseSummaries = pgTable("course_summaries", {
  courseKey: text("course_key").primaryKey(),
  courseCode: text("course_code"),
  level: text("level"),
  semester: text("semester"),
  label: text("label").notNull(),
  summary: text("summary").notNull(),
  topics: text("topics").array().notNull().default([]),
  documentCount: integer("document_count").notNull(),
  // Fingerprint of the member documents' summaries; a mismatch means the roll-up is stale.
  sourceSignature: text("source_signature").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
