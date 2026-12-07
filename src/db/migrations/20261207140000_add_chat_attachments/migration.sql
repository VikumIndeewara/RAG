CREATE TABLE "chat_attachments" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"conversation_id" text REFERENCES "conversations"("id") ON DELETE CASCADE,
	"filename" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_attachment_chunks" (
	"id" text PRIMARY KEY NOT NULL,
	"attachment_id" text NOT NULL REFERENCES "chat_attachments"("id") ON DELETE CASCADE,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"chunk_index" integer NOT NULL,
	"page_start" integer,
	"page_end" integer,
	"heading_path" text[] DEFAULT '{}' NOT NULL,
	"embedding" vector(1024) NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "chat_attachments_user_created_idx" ON "chat_attachments" USING btree ("user_id", "created_at");
--> statement-breakpoint
CREATE INDEX "chat_attachment_chunks_user_idx" ON "chat_attachment_chunks" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "chat_attachment_chunks_attachment_idx" ON "chat_attachment_chunks" USING btree ("attachment_id");
--> statement-breakpoint
CREATE INDEX "chat_attachment_chunks_embedding_idx" ON "chat_attachment_chunks" USING hnsw ("embedding" vector_cosine_ops);
