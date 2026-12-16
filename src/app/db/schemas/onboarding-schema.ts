import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

/**
 * Per-user onboarding state, kept out of better-auth's `user` table so that
 * regenerating the auth schema can't drop it. No row means the user hasn't
 * finished the guided tour yet.
 */
export const userOnboarding = pgTable("user_onboarding", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  // Set when the user finishes or skips the chat page tour; null to show it again.
  tourCompletedAt: timestamp("tour_completed_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
