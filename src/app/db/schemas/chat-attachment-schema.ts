import { customType, integer, pgTable, text, timestamp, vector, index } from "drizzle-orm/pg-core";
import { user } from "./auth-schema";
import { conversations } from "./conversation-schema";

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
    throw new Error("The stored image has an unsupported format.");
  },
});

export const chatAttachments = pgTable("chat_attachments", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  conversationId: text("conversation_id").references(() => conversations.id, { onDelete: "cascade" }),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull().default("application/pdf"),
  imageData: bytea("image_data"),
  // "docling" or "pypdf" for PDFs; null for images.
  extractionMethod: text("extraction_method"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [index("chat_attachments_user_created_idx").on(table.userId, table.createdAt)]);

export const chatAttachmentChunks = pgTable("chat_attachment_chunks", {
  id: text("id").primaryKey(),
  attachmentId: text("attachment_id").notNull().references(() => chatAttachments.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  chunkIndex: integer("chunk_index").notNull(),
  pageStart: integer("page_start"),
  pageEnd: integer("page_end"),
  headingPath: text("heading_path").array().notNull().default([]),
  embedding: vector("embedding", { dimensions: 1024 }).notNull(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("chat_attachment_chunks_user_idx").on(table.userId),
  index("chat_attachment_chunks_attachment_idx").on(table.attachmentId),
  index("chat_attachment_chunks_embedding_idx").using("hnsw", table.embedding.op("vector_cosine_ops")),
]);
