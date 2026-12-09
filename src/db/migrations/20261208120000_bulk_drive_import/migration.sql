ALTER TABLE "documents" ALTER COLUMN "user_id" DROP NOT NULL;
ALTER TABLE "documents" ADD COLUMN "drive_file_id" text;
ALTER TABLE "documents" ADD COLUMN "status" text NOT NULL DEFAULT 'indexed';
CREATE UNIQUE INDEX "documents_drive_file_id_unique" ON "documents" ("drive_file_id");

CREATE TABLE "bulk_import_batches" (
  "id" text PRIMARY KEY NOT NULL,
  "folder_id" text NOT NULL,
  "folder_name" text NOT NULL,
  "status" text NOT NULL DEFAULT 'queued',
  "active" boolean NOT NULL DEFAULT false,
  "total_files" integer NOT NULL DEFAULT 0,
  "indexed_files" integer NOT NULL DEFAULT 0,
  "failed_files" integer NOT NULL DEFAULT 0,
  "skipped_files" integer NOT NULL DEFAULT 0,
  "workflow_run_id" text,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
CREATE INDEX "bulk_import_batches_created_at_idx" ON "bulk_import_batches" ("created_at");
CREATE UNIQUE INDEX "bulk_import_batches_one_active_unique" ON "bulk_import_batches" ("active") WHERE "active" = true;

CREATE TABLE "bulk_import_files" (
  "id" text PRIMARY KEY NOT NULL,
  "batch_id" text NOT NULL REFERENCES "bulk_import_batches"("id") ON DELETE CASCADE,
  "drive_file_id" text NOT NULL,
  "filename" text NOT NULL,
  "mime_type" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "document_id" text REFERENCES "documents"("id") ON DELETE SET NULL,
  "attempt_count" integer NOT NULL DEFAULT 0,
  "error" text,
  "updated_at" timestamp NOT NULL DEFAULT now()
);
CREATE INDEX "bulk_import_files_batch_status_idx" ON "bulk_import_files" ("batch_id", "status");
CREATE UNIQUE INDEX "bulk_import_files_batch_drive_file_unique" ON "bulk_import_files" ("batch_id", "drive_file_id");
