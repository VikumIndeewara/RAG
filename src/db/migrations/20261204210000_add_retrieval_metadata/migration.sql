CREATE TABLE IF NOT EXISTS "documents" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "original_filename" text NOT NULL,
  "source_url" text,
  "page_count" integer,
  "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "documents_user_id_idx" ON "documents" ("user_id");
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN IF NOT EXISTS "user_id" text REFERENCES "user"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN IF NOT EXISTS "document_id" text REFERENCES "documents"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN IF NOT EXISTS "page_start" integer;
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN IF NOT EXISTS "page_end" integer;
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN IF NOT EXISTS "heading_path" text[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chunks_user_id_idx" ON "chunks" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chunks_document_id_idx" ON "chunks" ("document_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chunks_text_search_idx" ON "chunks" USING gin (to_tsvector('english', "text"));
