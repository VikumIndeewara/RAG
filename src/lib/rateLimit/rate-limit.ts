import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { serverEnv } from "@/data/serverenv";

type RateLimitedAction = "search" | "chat" | "upload" | "admin_login" | "ai_questions";

const WINDOW_MS = serverEnv.RATE_LIMIT_WINDOW_HOURS * 60 * 60 * 1000;
const ADMIN_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

type Rule = {
  loggedIn: number;
  anonymous: number;
  windowMs: number;
  /** One shared counter for everyone instead of one per user or IP. */
  global?: boolean;
};

const RULES: Record<RateLimitedAction, Rule> = {
  search: {
    loggedIn: serverEnv.RATE_LIMIT_SEARCH_LOGIN,
    anonymous: serverEnv.RATE_LIMIT_SEARCH_NOT_LOGGED_IN,
    windowMs: WINDOW_MS,
  },
  chat: {
    loggedIn: serverEnv.RATE_LIMIT_CHAT_LOGIN,
    anonymous: serverEnv.RATE_LIMIT_CHAT_NOT_LOGGED_IN,
    windowMs: WINDOW_MS,
  },
  // PDFs sent to the processor (workspace uploads and chat attachments). Each one
  // costs extraction time and embedding quota, so it's limited separately.
  upload: {
    loggedIn: serverEnv.RATE_LIMIT_UPLOAD_LOGIN,
    anonymous: 0,
    windowMs: WINDOW_MS,
  },
  // Admin sign-in attempts per IP address, successful or not, to stop password guessing.
  admin_login: {
    loggedIn: serverEnv.RATE_LIMIT_ADMIN_LOGIN,
    anonymous: serverEnv.RATE_LIMIT_ADMIN_LOGIN,
    windowMs: ADMIN_LOGIN_WINDOW_MS,
  },
  // Spend cap: AI-answered questions per 24 hours across all users together.
  // Each question makes 1–3 LLM calls (rewrite, optional summary, answer).
  ai_questions: {
    loggedIn: serverEnv.AI_DAILY_QUESTION_LIMIT,
    anonymous: serverEnv.AI_DAILY_QUESTION_LIMIT,
    windowMs: DAY_MS,
    global: true,
  },
};

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function getRequesterKey(userId: string | null, requestHeaders: Headers) {
  if (userId) return `user:${hash(userId)}`;

  const forwardedFor = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ipAddress = forwardedFor || requestHeaders.get("x-real-ip")?.trim() || "unknown";
  return `ip:${hash(ipAddress)}`;
}

export async function checkRateLimit(action: RateLimitedAction, userId: string | null, requestHeaders: Headers) {
  const rule = RULES[action];
  const requesterKey = rule.global ? "global" : getRequesterKey(userId, requestHeaders);
  const limit = userId ? rule.loggedIn : rule.anonymous;
  const eventId = randomUUID();
  const result = await db.execute(sql<{ allowed: boolean; retry_after_seconds: number }>`
    SELECT * FROM consume_rate_limit(
      ${action}, ${requesterKey}, ${limit}, ${rule.windowMs}, ${eventId}
    )
  `);
  const outcome = result.rows[0];
  return {
    allowed: outcome.allowed,
    retryAfterSeconds: Number(outcome.retry_after_seconds),
    /** Pass to releaseRateLimit to give the unit back. */
    eventId,
  };
}

/** Gives back one unit counted by checkRateLimit, e.g. when the work turned out not to be needed. */
export async function releaseRateLimit(eventId: string) {
  await db.execute(sql`DELETE FROM rate_limit_events WHERE id = ${eventId}`);
}

export function rateLimitResponse(retryAfterSeconds: number, message = "Your Request Limitation Has Been Exceeded.") {
  const hours = Math.floor(retryAfterSeconds / 3600);
  const minutes = Math.max(1, Math.ceil((retryAfterSeconds % 3600) / 60));
  const wait = hours ? `${hours} ${hours === 1 ? "hour" : "hours"}${minutes > 0 ? ` and ${minutes} ${minutes === 1 ? "minute" : "minutes"}` : ""}` : `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;

  return Response.json(
    { error: `${message} Please try again in ${wait}.` },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}
