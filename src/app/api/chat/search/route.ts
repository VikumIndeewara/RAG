import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { DEFAULT_RELEVANCE_THRESHOLD, searchRelevantChunks } from "@/lib/retrieval/search";
import { answerFromRetrievedChunks } from "@/lib/ai/answer";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return Response.json({ error: "Please sign in to search your resources." }, { status: 401 });
  }

  const payload: unknown = await request.json().catch(() => null);
  if (
    typeof payload !== "object" || payload === null || !("query" in payload) ||
    typeof payload.query !== "string" || !payload.query.trim()
  ) {
    return Response.json({ error: "Enter a question to search your resources." }, { status: 400 });
  }
  if (payload.query.length > 2_000) {
    return Response.json({ error: "Questions must be 2,000 characters or fewer." }, { status: 400 });
  }
  if ("model" in payload && payload.model !== undefined && (typeof payload.model !== "string" || payload.model.length > 200)) {
    return Response.json({ error: "Choose a valid AI model." }, { status: 400 });
  }

  let stage: "retrieval" | "answer generation" = "retrieval";
  try {
    const results = await searchRelevantChunks({ userId: session.user.id, query: payload.query });
    if (!results.length) {
      return Response.json({
        results,
        answer: "No relevant material found in your resources.",
        citations: [],
        noRelevantMaterial: true,
        relevanceThreshold: DEFAULT_RELEVANCE_THRESHOLD,
      });
    }
    stage = "answer generation";
    const groundedAnswer = await answerFromRetrievedChunks({
      query: payload.query,
      chunks: results,
      requestedModel: "model" in payload && typeof payload.model === "string" ? payload.model : undefined,
    });
    return Response.json({
      results,
      answer: groundedAnswer.answer,
      citations: groundedAnswer.citations,
      model: groundedAnswer.model,
      relevanceThreshold: DEFAULT_RELEVANCE_THRESHOLD,
      noRelevantMaterial: results.length === 0,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error(`Chat ${stage} failed:`, error);

    if (error instanceof Error) {
      console.error("Error name:", error.name);
      console.error("Error message:", error.message);
      console.error("Stack:", error.stack);
    }
    const errorMessage = message.includes("selected AI model") || message.includes("models are configured")
      ? message
      : stage === "retrieval"
        ? "Resource retrieval failed. Check the embedding service and database connection."
        : "AI answer generation failed. Check the chat provider response in the server log.";
    return Response.json({ error: errorMessage }, { status: 503 });
  }
}
