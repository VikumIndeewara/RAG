-- Drive imports now include subfolders. Each file records where it was found
-- (e.g. "1000L/1stSEM"), and each batch can note scan limits that were hit.
ALTER TABLE "bulk_import_files" ADD COLUMN IF NOT EXISTS "folder_path" text;
ALTER TABLE "bulk_import_batches" ADD COLUMN IF NOT EXISTS "scan_note" text;
