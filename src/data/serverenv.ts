import { createEnv } from "@t3-oss/env-nextjs";
import * as z from "zod";

const isProduction = process.env.NODE_ENV === "production";

export const serverEnv = createEnv({
  server: {
    DATABASE_URL: z.url(),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url().optional(),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    // Production requires https:// because every request carries PDF_PROCESSOR_TOKEN.
    // Local development falls back to the default uvicorn port.
    PDF_PROCESSOR_URL: isProduction
      ? z.url({ protocol: /^https$/, error: "PDF_PROCESSOR_URL must use https:// in production" })
      : z.url().default("http://localhost:8000"),
    // Shared secret sent to the PDF processor; must match its PDF_PROCESSOR_TOKEN.
    PDF_PROCESSOR_TOKEN: isProduction ? z.string().min(32) : z.string().min(32).optional(),
    EMBEDDING_MODEL: z.string().optional(),
    BASE_URL: z.string().optional(),
    AI_BASE_URL: z.url().optional(),
    AI_API_KEY: z.string().optional(),
    AI_MODEL: z.string().optional(),
    AI_MODELS: z.string().optional(),
    GROQ_API_KEY: z.string().optional(),
    GEMINI_API_KEY: z.string().optional(),
    ADMIN_USERNAME: z.string().optional(),
    ADMIN_PASSWORD: z.string().optional(),
    GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL: z.string().optional(),
    GOOGLE_DRIVE_SERVICE_ACCOUNT_PRIVATE_KEY: z.string().optional(),
    RATE_LIMIT_SEARCH_LOGIN: z.coerce.number().int().nonnegative().default(10),
    RATE_LIMIT_SEARCH_NOT_LOGGED_IN: z.coerce.number().int().nonnegative().default(3),
    RATE_LIMIT_CHAT_LOGIN: z.coerce.number().int().nonnegative().default(20),
    RATE_LIMIT_CHAT_NOT_LOGGED_IN: z.coerce.number().int().nonnegative().default(5),
    RATE_LIMIT_WINDOW_HOURS: z.coerce.number().int().positive().default(1),
    // PDFs a signed-in user can process per window (uploads plus chat PDF attachments).
    RATE_LIMIT_UPLOAD_LOGIN: z.coerce.number().int().nonnegative().default(10),
    // Admin sign-in attempts per IP address per 15 minutes.
    RATE_LIMIT_ADMIN_LOGIN: z.coerce.number().int().positive().default(5),
  },
  experimental__runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
