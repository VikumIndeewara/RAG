CREATE EXTENSION IF NOT EXISTS pgcrypto;
--> statement-breakpoint

ALTER TABLE "documents" ADD COLUMN "content_hash" text;
--> statement-breakpoint

WITH fingerprinted_documents AS (
	SELECT
		"id",
		encode(digest("source_data", 'sha256'), 'hex') AS "content_hash",
		row_number() OVER (
			PARTITION BY "user_id", encode(digest("source_data", 'sha256'), 'hex')
			ORDER BY "created_at", "id"
		) AS "duplicate_order"
	FROM "documents"
	WHERE "source_data" IS NOT NULL
)
UPDATE "documents" AS document
SET "content_hash" = fingerprinted."content_hash"
FROM fingerprinted_documents AS fingerprinted
WHERE document."id" = fingerprinted."id"
	AND fingerprinted."duplicate_order" = 1;
--> statement-breakpoint

CREATE UNIQUE INDEX "documents_user_content_hash_unique"
	ON "documents" ("user_id", "content_hash");
