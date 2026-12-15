import { boolean, integer, pgTable, text, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { documents } from "./document-schema";

export const bulkImportBatches = pgTable("bulk_import_batches", {
  id: text("id").primaryKey(),
  folderId: text("folder_id").notNull(),
  folderName: text("folder_name").notNull(),
  status: text("status").notNull().default("queued"),
  active: boolean("active").notNull().default(false),
  totalFiles: integer("total_files").notNull().default(0),
  indexedFiles: integer("indexed_files").notNull().default(0),
  failedFiles: integer("failed_files").notNull().default(0),
  skippedFiles: integer("skipped_files").notNull().default(0),
  workflowRunId: text("workflow_run_id"),
  // Set when the folder scan hit a limit (depth or file count), shown in the admin dashboard.
  scanNote: text("scan_note"),
  // Set while the embedding provider's quota is used up; tells the admin to pause the import.
  quotaNotice: text("quota_notice"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  index("bulk_import_batches_created_at_idx").on(table.createdAt),
  uniqueIndex("bulk_import_batches_one_active_unique").on(table.active).where(sql`${table.active} = true`),
]);

export const bulkImportFiles = pgTable("bulk_import_files", {
  id: text("id").primaryKey(),
  batchId: text("batch_id").notNull().references(() => bulkImportBatches.id, { onDelete: "cascade" }),
  driveFileId: text("drive_file_id").notNull(),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  // Subfolder path below the imported folder, e.g. "1000L/1stSEM"; empty for files at its root.
  folderPath: text("folder_path"),
  status: text("status").notNull().default("pending"),
  documentId: text("document_id").references(() => documents.id, { onDelete: "set null" }),
  attemptCount: integer("attempt_count").notNull().default(0),
  error: text("error"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  index("bulk_import_files_batch_status_idx").on(table.batchId, table.status),
  uniqueIndex("bulk_import_files_batch_drive_file_unique").on(table.batchId, table.driveFileId),
]);
