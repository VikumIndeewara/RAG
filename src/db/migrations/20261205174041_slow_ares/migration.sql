CREATE TABLE "documents" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"original_filename" text NOT NULL,
	"source_url" text,
	"source_data" bytea,
	"page_count" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "user_id" text;--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "document_id" text;--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "page_start" integer;--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "page_end" integer;--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "heading_path" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE INDEX "chunks_user_id_idx" ON "chunks" ("user_id");--> statement-breakpoint
CREATE INDEX "chunks_document_id_idx" ON "chunks" ("document_id");--> statement-breakpoint
CREATE INDEX "documents_user_id_idx" ON "documents" ("user_id");--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_document_id_documents_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;