import { integer, pgTable, text, timestamp, vector, index } from "drizzle-orm/pg-core";
import { user } from "./auth-schema";
import { documents } from "./document-schema";

export const chunks = pgTable(
  "chunks",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    documentId: text("document_id").references(() => documents.id, { onDelete: "cascade" }),
    startPosition: integer("start_position"),
    pageStart: integer("page_start"),
    pageEnd: integer("page_end"),
    headingPath: text("heading_path").array().notNull().default([]),
    embedding: vector("embedding", { dimensions: 1024 }).notNull(),
    text: text("text").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("chunks_user_id_idx").on(table.userId),
    index("chunks_document_id_idx").on(table.documentId),
    index("embedding_index").using("hnsw", table.embedding.op("vector_cosine_ops")),
  ],
);
