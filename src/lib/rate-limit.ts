import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { serverEnv } from "@/data/serverenv";

type RateLimitedAction = "search" | "chat";

const MAX_REQUESTS: Record<RateLimitedAction, { loggedIn: number; anonymous: number }> = {
  search: {
    loggedIn: serverEnv.RATE_LIMIT_SEARCH_LOGIN,
    anonymous: serverEnv.RATE_LIMIT_SEARCH_NOT_LOGGED_IN,
  },
  chat: {
    loggedIn: serverEnv.RATE_LIMIT_CHAT_LOGIN,
    anonymous: serverEnv.RATE_LIMIT_CHAT_NOT_LOGGED_IN,
  },
};

const WINDOW_MS = serverEnv.RATE_LIMIT_WINDOW_HOURS * 60 * 60 * 1000;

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
  const requesterKey = getRequesterKey(userId, requestHeaders);
  const limit = userId ? MAX_REQUESTS[action].loggedIn : MAX_REQUESTS[action].anonymous;
  const result = await db.execute(sql<{ allowed: boolean; retry_after_seconds: number }>`
    SELECT * FROM consume_rate_limit(
      ${action}, ${requesterKey}, ${limit}, ${WINDOW_MS}, ${randomUUID()}
    )
  `);
  const outcome = result.rows[0];
  return {
    allowed: outcome.allowed,
    retryAfterSeconds: Number(outcome.retry_after_seconds),
  };
}

export function rateLimitResponse(retryAfterSeconds: number) {
  const hours = Math.floor(retryAfterSeconds / 3600);
  const minutes = Math.max(1, Math.ceil((retryAfterSeconds % 3600) / 60));
  const wait = hours ? `${hours} ${hours === 1 ? "hour" : "hours"}${minutes > 0 ? ` and ${minutes} ${minutes === 1 ? "minute" : "minutes"}` : ""}` : `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;

  return Response.json(
    { error: `Your Request Limitation Has Been Exceeded. Please try again in ${wait}.` },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}
