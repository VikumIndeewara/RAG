import { headers } from "next/headers";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "@/app/db/db";
import { conversationMessages, conversations } from "@/app/db/schemas/conversation-schema";
import { chatAttachments } from "@/app/db/schemas/chat-attachment-schema";
import { auth } from "@/lib/auth/auth";
import { DEFAULT_RELEVANCE_THRESHOLD, searchRelevantChunks } from "@/lib/retrieval/search";
import { answerFromRetrievedChunks, answerOverview } from "@/lib/ai/answer";
import { detectOverviewIntent } from "@/lib/library/overview-intent";
import { buildOverviewContext } from "@/lib/library/overview";
import { resolveModel } from "@/lib/ai/models";
import { getShortTermConversationMemory } from "@/lib/chat/conversation-memory";
import { toStandaloneQuestion } from "@/lib/chat/standalone-question";
import { formatChatAttachmentContext, searchChatAttachmentChunks } from "@/lib/chat-attachments/search";
import { checkRateLimit, rateLimitResponse } from "@/lib/rateLimit/rate-limit";
import { summarizeExtraction } from "@/lib/processor/extraction-methods";
import { reportError } from "@/lib/observability/report-error";

export const maxDuration = 300;

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  const rateLimit = await checkRateLimit("chat", session?.user?.id ?? null, request.headers);
  if (!rateLimit.allowed) return rateLimitResponse(rateLimit.retryAfterSeconds);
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
  let attachmentIds: string[] = [];
  if ("attachmentIds" in payload && payload.attachmentIds !== undefined) {
    if (!Array.isArray(payload.attachmentIds) || payload.attachmentIds.length > 5 || !payload.attachmentIds.every((id) => typeof id === "string" && id.length <= 200)) {
      return Response.json({ error: "Attach up to five valid PDF files to a message." }, { status: 400 });
    }
    attachmentIds = Array.from(new Set(payload.attachmentIds));
  }

  const query = payload.query.trim();
  const model = "model" in payload && typeof payload.model === "string" ? payload.model : undefined;
  let conversationId = "conversationId" in payload && typeof payload.conversationId === "string" ? payload.conversationId : "";
  const selectedAttachments = attachmentIds.length
    ? await db.select({ id: chatAttachments.id, conversationId: chatAttachments.conversationId, filename: chatAttachments.filename })
      .from(chatAttachments)
      .where(and(eq(chatAttachments.userId, session.user.id), inArray(chatAttachments.id, attachmentIds)))
    : [];
  if (selectedAttachments.length !== attachmentIds.length) {
    return Response.json({ error: "One or more selected attachments could not be found." }, { status: 404 });
  }
  if (selectedAttachments.some((attachment) => attachment.conversationId && attachment.conversationId !== conversationId)) {
    return Response.json({ error: "A selected PDF belongs to a different conversation." }, { status: 409 });
  }

  const now = new Date();
  let savedConversationAttachments: Array<{ id: string; mimeType: string; filename: string; imageData: Buffer | null }> = [];
  if (conversationId) {
    const [ownedConversation] = await db.select({ id: conversations.id }).from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, session.user.id))).limit(1);
    if (!ownedConversation) return Response.json({ error: "Conversation not found." }, { status: 404 });
    const existingAttachmentIds = await db.select({ id: chatAttachments.id }).from(chatAttachments)
      .where(and(eq(chatAttachments.userId, session.user.id), eq(chatAttachments.conversationId, conversationId)));
    const newlyAttachedCount = selectedAttachments.filter((attachment) => !attachment.conversationId).length;
    if (existingAttachmentIds.length + newlyAttachedCount > 5) {
      return Response.json({ error: "A conversation can use up to five attached PDFs." }, { status: 400 });
    }
  }

  // Reject unknown models before they use up the shared budget below.
  try {
    await resolveModel(model);
  } catch {
    return Response.json({ error: "Choose a valid AI model." }, { status: 400 });
  }

  // Global spend cap: every valid question counts, even one that ends in "no
  // relevant material", because rewriting and summarising can call a model
  // before retrieval. Checked before anything is saved or any model is called.
  const aiBudget = await checkRateLimit("ai_questions", null, request.headers);
  if (!aiBudget.allowed) {
    return rateLimitResponse(aiBudget.retryAfterSeconds, "The assistant has reached its daily usage limit.");
  }

  if (!conversationId) {
    conversationId = randomUUID();
    await db.insert(conversations).values({ id: conversationId, userId: session.user.id, topic: query.slice(0, 120), createdAt: now, updatedAt: now });
  }
  if (attachmentIds.length) {
    await db.update(chatAttachments).set({ conversationId }).where(and(
      eq(chatAttachments.userId, session.user.id), inArray(chatAttachments.id, attachmentIds), isNull(chatAttachments.conversationId),
    ));
  }
  savedConversationAttachments = await db.select({ id: chatAttachments.id, mimeType: chatAttachments.mimeType, filename: chatAttachments.filename, imageData: chatAttachments.imageData }).from(chatAttachments)
    .where(and(eq(chatAttachments.userId, session.user.id), eq(chatAttachments.conversationId, conversationId)));
  const conversationMemory = await getShortTermConversationMemory(conversationId, model);
  const attachedFileNames = selectedAttachments.map(({ filename }) => filename);
  await db.insert(conversationMessages).values({
    id: randomUUID(), conversationId, role: "user",
    content: `${query}${attachedFileNames.length ? `\n\nAttached: ${attachedFileNames.join(", ")}` : ""}`,
    createdAt: now,
  });
  await db.update(conversations).set({ updatedAt: now }).where(eq(conversations.id, conversationId));

  async function saveAnswer(
    answer: string,
    model: string | null = null,
    metadata: { results: unknown[]; citations: unknown[]; extraction?: unknown[] } = { results: [], citations: [] },
  ) {
    await db.insert(conversationMessages).values({ id: randomUUID(), conversationId, role: "assistant", content: answer, model, metadata, createdAt: new Date() });
    await db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, conversationId));
  }

  let stage: "retrieval" | "answer generation" = "retrieval";
  try {
    // "Summarize my resources", "Find key insights", "summarize STA 3033": answered from the
    // stored library summaries, since the top matching passages would cover only a few PDFs.
    // Not when the conversation has attachments: then the user is asking about those files.
    const overviewIntent = savedConversationAttachments.length ? null : detectOverviewIntent(query);
    const overview = overviewIntent ? await buildOverviewContext(overviewIntent, session.user.id) : null;
    if (overview) {
      stage = "answer generation";
      const overviewAnswer = await answerOverview({
        query,
        scope: overview.title,
        context: overview.context,
        conversationSummary: conversationMemory.summary,
        conversationHistory: conversationMemory.messages,
        requestedModel: model,
      });
      await saveAnswer(overviewAnswer.answer, overviewAnswer.model);
      return Response.json({
        conversationId,
        results: [],
        answer: overviewAnswer.answer,
        citations: [],
        model: overviewAnswer.model,
        relevanceThreshold: DEFAULT_RELEVANCE_THRESHOLD,
        noRelevantMaterial: false,
      });
    }

    const standaloneQuestion = await toStandaloneQuestion({
      question: query,
      summary: conversationMemory.summary,
      memory: conversationMemory.messages,
      requestedModel: model,
    });
    const pdfAttachmentIds = savedConversationAttachments.filter((attachment) => attachment.mimeType === "application/pdf").map(({ id }) => id);
    const imageAttachments = savedConversationAttachments.filter((attachment) => attachment.mimeType.startsWith("image/") && attachment.imageData)
      .map((attachment) => ({ filename: attachment.filename, mimeType: attachment.mimeType, data: attachment.imageData! }));
    const [results, attachmentPassages] = await Promise.all([
      searchRelevantChunks({ userId: session.user.id, query: standaloneQuestion, limit: savedConversationAttachments.length ? 5 : undefined }),
      searchChatAttachmentChunks({ userId: session.user.id, attachmentIds: pdfAttachmentIds, query: standaloneQuestion }),
    ]);
    const attachmentContext = formatChatAttachmentContext(attachmentPassages);
    // Which library read the PDFs this answer draws on, shown under the answer.
    const extraction = summarizeExtraction([
      ...results.map(({ source }) => ({ name: source.title, method: source.extractionMethod })),
      ...attachmentPassages.map((passage) => ({ name: passage.filename, method: passage.extractionMethod })),
    ]);
    if (!results.length && !attachmentPassages.length && !imageAttachments.length) {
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
      attachmentContext,
      imageAttachments,
      conversationSummary: conversationMemory.summary,
      conversationHistory: conversationMemory.messages,
      requestedModel: model,
    });
    await saveAnswer(groundedAnswer.answer, groundedAnswer.model, { results, citations: groundedAnswer.citations, extraction });
    return Response.json({
      conversationId,
      results,
      answer: groundedAnswer.answer,
      citations: groundedAnswer.citations,
      extraction,
      model: groundedAnswer.model,
      relevanceThreshold: DEFAULT_RELEVANCE_THRESHOLD,
      noRelevantMaterial: results.length === 0 && attachmentPassages.length === 0 && imageAttachments.length === 0,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    reportError(error, { area: "chat", stage });
    const errorMessage = message.includes("selected AI model") || message.includes("models are configured")
      ? message
      : stage === "retrieval"
        ? "Resource retrieval failed. Check the embedding service and database connection."
        : "AI answer generation failed. Check the chat provider response in the server log.";
    return Response.json({ conversationId, error: errorMessage }, { status: 503 });
  }
}
