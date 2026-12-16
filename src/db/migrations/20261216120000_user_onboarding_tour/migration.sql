-- Guided tour state per user. No row (or a null tour_completed_at) shows the
-- tour on the chat page; finishing or skipping it sets tour_completed_at.
CREATE TABLE IF NOT EXISTS "user_onboarding" (
  "user_id" text PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "tour_completed_at" timestamp,
  "updated_at" timestamp NOT NULL DEFAULT now()
);

-- The tour is for first-time users only: everyone who already has an account
-- is treated as having seen it.
INSERT INTO "user_onboarding" ("user_id", "tour_completed_at")
SELECT "id", now() FROM "user"
ON CONFLICT ("user_id") DO NOTHING;
