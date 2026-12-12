import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { serverEnv } from "@/data/serverenv";
import { db } from "@/app/db/db";
import { authSchema } from "@/app/db/schemas/auth-schema";
import { deleteRateLimitEventsForUser } from "@/lib/rateLimit/rate-limit";

const socialProviders = {
  ...(serverEnv.GITHUB_CLIENT_ID && serverEnv.GITHUB_CLIENT_SECRET
    ? {
        github: {
          clientId: serverEnv.GITHUB_CLIENT_ID,
          clientSecret: serverEnv.GITHUB_CLIENT_SECRET,
        },
      }
    : {}),
  ...(serverEnv.GOOGLE_CLIENT_ID && serverEnv.GOOGLE_CLIENT_SECRET
    ? {
        google: {
          clientId: serverEnv.GOOGLE_CLIENT_ID,
          clientSecret: serverEnv.GOOGLE_CLIENT_SECRET,
        },
      }
    : {}),
};

export const auth = betterAuth({
  appName: "RagApp",
  baseURL: serverEnv.BETTER_AUTH_URL,
  secret: serverEnv.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: authSchema,
  }),
  socialProviders,
  user: {
    // "Delete account" on the profile page. Deleting the user row cascades to
    // sessions, accounts, documents, chunks, conversations and chat
    // attachments. Requires a sign-in within the last day (session freshness).
    deleteUser: {
      enabled: true,
      // Rate-limit events aren't linked to the user row, so remove them first:
      // if this fails, the account still exists and the user can try again.
      beforeDelete: async (userToDelete) => {
        await deleteRateLimitEventsForUser(userToDelete.id);
      },
    },
  },
  plugins: [nextCookies()],
});

export type Session = typeof auth.$Infer.Session;
