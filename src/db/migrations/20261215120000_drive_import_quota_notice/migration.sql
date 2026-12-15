-- A warning shown on a Drive import while the embedding provider's quota is
-- used up (per-minute or per-day). Cleared once a PDF indexes again.
ALTER TABLE "bulk_import_batches" ADD COLUMN IF NOT EXISTS "quota_notice" text;
