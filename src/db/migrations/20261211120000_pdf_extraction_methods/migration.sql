CREATE TABLE IF NOT EXISTS "app_settings" (
  "key" text PRIMARY KEY NOT NULL,
  "value" jsonb NOT NULL,
  "updated_at" timestamp NOT NULL DEFAULT now()
);

ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "extraction_method" text;
ALTER TABLE "chat_attachments" ADD COLUMN IF NOT EXISTS "extraction_method" text;

-- Every PDF indexed before this migration was extracted by Docling.
UPDATE "documents" SET "extraction_method" = 'docling'
  WHERE "extraction_method" IS NULL AND "status" = 'indexed' AND lower("original_filename") LIKE '%.pdf';
UPDATE "chat_attachments" SET "extraction_method" = 'docling'
  WHERE "extraction_method" IS NULL AND "mime_type" = 'application/pdf';
