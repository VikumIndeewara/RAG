import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const rateLimitEvents = pgTable("rate_limit_events", {
  id: text("id").primaryKey(),
  action: text("action").notNull(),
  requesterKey: text("requester_key").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("rate_limit_events_action_requester_created_idx").on(table.action, table.requesterKey, table.createdAt),
  index("rate_limit_events_created_at_idx").on(table.createdAt),
]);
