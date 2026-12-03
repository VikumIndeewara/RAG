CREATE TABLE "documents" (
	"id" text PRIMARY KEY,
	"filename" text NOT NULL,
	"file_hash" text NOT NULL,
	"extracted_text_hash" text,
	"status" text DEFAULT 'processing' NOT NULL,
	"duplicate_of" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "documents_file_hash_unique" ON "documents" USING btree ("file_hash");
--> statement-breakpoint
CREATE UNIQUE INDEX "documents_extracted_text_hash_unique" ON "documents" USING btree ("extracted_text_hash");
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "document_id" text;
--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;
