ALTER TABLE "chat_attachments" ADD COLUMN "mime_type" text DEFAULT 'application/pdf' NOT NULL;
--> statement-breakpoint
ALTER TABLE "chat_attachments" ADD COLUMN "image_data" bytea;
