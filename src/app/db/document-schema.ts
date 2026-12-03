import { pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const documents = pgTable(
  "documents",
  {
    id: text("id").primaryKey(),
    filename: text("filename").notNull(),
    fileHash: text("file_hash").notNull(),
    extractedTextHash: text("extracted_text_hash"),
    status: text("status").notNull().default("processing"),
    duplicateOf: text("duplicate_of"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("documents_file_hash_unique").on(table.fileHash),
    uniqueIndex("documents_extracted_text_hash_unique").on(table.extractedTextHash),
  ],
);
