import { integer, pgTable, text, timestamp, index } from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

export const documents = pgTable(
  "documents",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    originalFilename: text("original_filename").notNull(),
    sourceUrl: text("source_url"),
    pageCount: integer("page_count"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("documents_user_id_idx").on(table.userId)],
);
