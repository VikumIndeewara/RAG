import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** Admin-editable application settings, one JSON value per key. */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
