import { headers } from "next/headers";
import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "@/app/db/db";
import { conversationMessages, conversations } from "@/app/db/conversation-schema";
import { auth } from "@/lib/auth";
import { DEFAULT_RELEVANCE_THRESHOLD, searchRelevantChunks } from "@/lib/retrieval/search";
import { answerFromRetrievedChunks } from "@/lib/ai/answer";
import { getShortTermConversationMemory } from "@/lib/chat/conversation-memory";
import { toStandaloneQuestion } from "@/lib/chat/standalone-question";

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

  const query = payload.query.trim();
  const model = "model" in payload && typeof payload.model === "string" ? payload.model : undefined;
  let conversationId = "conversationId" in payload && typeof payload.conversationId === "string" ? payload.conversationId : "";
  const now = new Date();
  if (conversationId) {
    const [ownedConversation] = await db.select({ id: conversations.id }).from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, session.user.id))).limit(1);
    if (!ownedConversation) return Response.json({ error: "Conversation not found." }, { status: 404 });
  } else {
    conversationId = randomUUID();
    await db.insert(conversations).values({ id: conversationId, userId: session.user.id, topic: query.slice(0, 120), createdAt: now, updatedAt: now });
  }
  const conversationMemory = await getShortTermConversationMemory(conversationId, model);
  await db.insert(conversationMessages).values({ id: randomUUID(), conversationId, role: "user", content: query, createdAt: now });
  await db.update(conversations).set({ updatedAt: now }).where(eq(conversations.id, conversationId));

  async function saveAnswer(
    answer: string,
    model: string | null = null,
    metadata: { results: unknown[]; citations: unknown[] } = { results: [], citations: [] },
  ) {
    await db.insert(conversationMessages).values({ id: randomUUID(), conversationId, role: "assistant", content: answer, model, metadata, createdAt: new Date() });
    await db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, conversationId));
  }

  let stage: "retrieval" | "answer generation" = "retrieval";
  try {
    const standaloneQuestion = await toStandaloneQuestion({
      question: query,
      summary: conversationMemory.summary,
      memory: conversationMemory.messages,
      requestedModel: model,
    });
    const results = await searchRelevantChunks({ userId: session.user.id, query: standaloneQuestion });
    if (!results.length) {
      const answer = "No relevant material found in your resources.";
      await saveAnswer(answer);
      return Response.json({
        conversationId,
        results,
        answer,
        citations: [],
        noRelevantMaterial: true,
        relevanceThreshold: DEFAULT_RELEVANCE_THRESHOLD,
      });
    }
    stage = "answer generation";
    const groundedAnswer = await answerFromRetrievedChunks({
      query,
      standaloneQuestion,
      chunks: results,
      conversationSummary: conversationMemory.summary,
      conversationHistory: conversationMemory.messages,
      requestedModel: model,
    });
    await saveAnswer(groundedAnswer.answer, groundedAnswer.model, { results, citations: groundedAnswer.citations });
    return Response.json({
      conversationId,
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
    return Response.json({ conversationId, error: errorMessage }, { status: 503 });
  }
}
