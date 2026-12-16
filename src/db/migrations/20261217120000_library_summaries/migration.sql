-- Per-document summaries and course grouping, used for library-wide overviews.
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "summary" text;
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "summary_topics" text[] NOT NULL DEFAULT '{}';
-- null = not summarised yet, "done", or "failed" (see summary_error).
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "summary_status" text;
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "summary_error" text;
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "summarized_at" timestamp;
-- Parsed from the Drive folder path, the file name, or the document text.
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "course_code" text;
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "course_level" text;
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "course_semester" text;
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "course_key" text;

CREATE INDEX IF NOT EXISTS "documents_summary_status_idx" ON "documents" ("summary_status");
CREATE INDEX IF NOT EXISTS "documents_course_key_idx" ON "documents" ("course_key");

-- One roll-up per course (or per subject folder when there is no course code).
CREATE TABLE IF NOT EXISTS "course_summaries" (
  "course_key" text PRIMARY KEY NOT NULL,
  "course_code" text,
  "level" text,
  "semester" text,
  "label" text NOT NULL,
  "summary" text NOT NULL,
  "topics" text[] NOT NULL DEFAULT '{}',
  "document_count" integer NOT NULL,
  -- Fingerprint of the member documents' summaries; a mismatch means the roll-up is stale.
  "source_signature" text NOT NULL,
  "updated_at" timestamp NOT NULL DEFAULT now()
);

-- State of the background summary job (idle, running or paused).
INSERT INTO "app_settings" ("key", "value")
VALUES ('library_summary_job', '{"status":"idle","notice":null}'::jsonb)
ON CONFLICT ("key") DO NOTHING;

-- Shared (library) documents are unique by content; user_id NULL never collides in the
-- (user_id, content_hash) index, so duplicates were possible before this. Merge existing
-- duplicates first: keep one copy per file (indexed first, then the oldest), point the
-- Drive import records at it, then delete the extra copies (their chunks cascade).
WITH ranked AS (
  SELECT "id", first_value("id") OVER (
    PARTITION BY "content_hash"
    ORDER BY ("status" = 'indexed') DESC, "created_at", "id"
  ) AS "keep_id"
  FROM "documents"
  WHERE "user_id" IS NULL AND "content_hash" IS NOT NULL
)
UPDATE "bulk_import_files" AS f
SET "document_id" = ranked."keep_id"
FROM ranked
WHERE f."document_id" = ranked."id" AND ranked."id" <> ranked."keep_id";

WITH ranked AS (
  SELECT "id", first_value("id") OVER (
    PARTITION BY "content_hash"
    ORDER BY ("status" = 'indexed') DESC, "created_at", "id"
  ) AS "keep_id"
  FROM "documents"
  WHERE "user_id" IS NULL AND "content_hash" IS NOT NULL
)
DELETE FROM "documents" AS d
USING ranked
WHERE d."id" = ranked."id" AND ranked."id" <> ranked."keep_id";

CREATE UNIQUE INDEX IF NOT EXISTS "documents_shared_content_hash_unique"
  ON "documents" ("content_hash") WHERE "user_id" IS NULL;
