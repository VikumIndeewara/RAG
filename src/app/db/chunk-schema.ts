import {
  integer,
  text,
  uuid,
  vector,
  snakeCase,
  index,
  timestamp,
} from "drizzle-orm/pg-core"
import { documents } from "./document-schema";


export const chunks = snakeCase.table(
  "chunks",
  {
    id: text("id").primaryKey(),
    documentId: text("document_id").references(() => documents.id, { onDelete: "cascade" }),
    startPosition: integer(),
    embedding: vector({ dimensions: 1024 }).notNull(),
    text: text().notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),

  },
  table => [
    index("embedding_index").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops"),
    ),
  ],
)
