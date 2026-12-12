import { headers } from "next/headers";
import { auth } from "@/lib/auth/auth";
import { DEFAULT_RELEVANCE_THRESHOLD, searchRelevantChunks } from "@/lib/retrieval/search";
import { checkRateLimit, rateLimitResponse } from "@/lib/rateLimit/rate-limit";
import { reportError } from "@/lib/observability/report-error";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  const rateLimit = await checkRateLimit("search", session?.user?.id ?? null, request.headers);
  if (!rateLimit.allowed) return rateLimitResponse(rateLimit.retryAfterSeconds);
  if (!session?.user) return Response.json({ error: "Please sign in to search your resources." }, { status: 401 });

  const payload: unknown = await request.json().catch(() => null);
  if (typeof payload !== "object" || payload === null || !("query" in payload) || typeof payload.query !== "string" || !payload.query.trim()) {
    return Response.json({ error: "Enter a query to search your resources." }, { status: 400 });
  }
  if (payload.query.length > 2_000) return Response.json({ error: "Queries must be 2,000 characters or fewer." }, { status: 400 });

  try {
    const results = await searchRelevantChunks({ userId: session.user.id, query: payload.query, limit: 50 });
    return Response.json({ results, relevanceThreshold: DEFAULT_RELEVANCE_THRESHOLD });
  } catch (error) {
    reportError(error, { area: "resource-search" });
    return Response.json({ error: "Resource retrieval failed. Check the embedding service and database connection." }, { status: 503 });
  }
}
