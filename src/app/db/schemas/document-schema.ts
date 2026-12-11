import { customType, integer, pgTable, text, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

const bytea = customType<{ data: Buffer; driverData: unknown }>({
  dataType: () => "bytea",
  toDriver: (value) => value,
  fromDriver: (value) => {
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof Uint8Array) return Buffer.from(value);
    if (typeof value === "string") {
      const hex = value.startsWith("\\x") ? value.slice(2) : value;
      if (/^(?:[0-9a-f]{2})*$/i.test(hex)) return Buffer.from(hex, "hex");
      return Buffer.from(value, "base64");
    }
    throw new Error("The stored document file has an unsupported format.");
  },
});

export const documents = pgTable(
  "documents",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    originalFilename: text("original_filename").notNull(),
    sourceUrl: text("source_url"),
    driveFileId: text("drive_file_id"),
    status: text("status").notNull().default("indexed"),
    sourceData: bytea("source_data"),
    contentHash: text("content_hash"),
    pageCount: integer("page_count"),
    // "docling" or "pypdf"; null for documents that are not PDFs.
    extractionMethod: text("extraction_method"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("documents_user_id_idx").on(table.userId),
    uniqueIndex("documents_user_content_hash_unique").on(table.userId, table.contentHash),
    uniqueIndex("documents_drive_file_id_unique").on(table.driveFileId),
  ],
);
