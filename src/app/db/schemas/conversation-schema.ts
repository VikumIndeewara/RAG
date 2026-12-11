import { index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

export const conversations = pgTable("conversations", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  topic: text("topic").notNull(),
  memorySummary: text("memory_summary"),
  summarizedMessageCount: integer("summarized_message_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [index("conversations_user_updated_idx").on(table.userId, table.updatedAt)]);

export const conversationMessages = pgTable("conversation_messages", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  model: text("model"),
  metadata: jsonb("metadata").$type<{ results: unknown[]; citations: unknown[]; extraction?: unknown[] }>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [index("conversation_messages_conversation_created_idx").on(table.conversationId, table.createdAt)]);
