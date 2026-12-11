import { asc, and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/app/db/db";
import { conversationMessages, conversations } from "@/app/db/schemas/conversation-schema";
import { auth } from "@/lib/auth/auth";
import { searchRelevantChunks } from "@/lib/retrieval/search";

export async function GET(_request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to view conversations." }, { status: 401 });
  const { conversationId } = await params;
  const [conversation] = await db.select({ id: conversations.id, topic: conversations.topic })
    .from(conversations).where(and(eq(conversations.id, conversationId), eq(conversations.userId, session.user.id))).limit(1);
  if (!conversation) return Response.json({ error: "Conversation not found." }, { status: 404 });
  const messages = await db.select({ id: conversationMessages.id, role: conversationMessages.role, text: conversationMessages.content, model: conversationMessages.model, metadata: conversationMessages.metadata })
    .from(conversationMessages).where(eq(conversationMessages.conversationId, conversation.id)).orderBy(asc(conversationMessages.createdAt));
  let lastQuestion = "";
  const hydratedMessages = [];
  for (const message of messages) {
    if (message.role === "user") lastQuestion = message.text;
    if (message.role === "assistant" && !message.metadata && lastQuestion && /\[S\d+\]/.test(message.text)) {
      try {
        const results = await searchRelevantChunks({ userId: session.user.id, query: lastQuestion });
        const metadata = {
          results,
          citations: results.map((result, index) => ({ ...result.source, citationId: `S${index + 1}` })),
        };
        await db.update(conversationMessages).set({ metadata }).where(eq(conversationMessages.id, message.id));
        hydratedMessages.push({ ...message, metadata });
      } catch (error) {
        console.error("Could not restore sources for a saved chat answer:", error);
        hydratedMessages.push(message);
      }
      continue;
    }
    hydratedMessages.push(message);
  }
  return Response.json({ conversation, messages: hydratedMessages });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to delete conversations." }, { status: 401 });
  const { conversationId } = await params;
  const [ownedConversation] = await db.select({ id: conversations.id }).from(conversations).where(and(
    eq(conversations.id, conversationId), eq(conversations.userId, session.user.id),
  )).limit(1);
  if (!ownedConversation) return Response.json({ error: "Conversation not found." }, { status: 404 });
  await db.delete(conversationMessages).where(eq(conversationMessages.conversationId, conversationId));
  const deleted = await db.delete(conversations).where(and(
    eq(conversations.id, conversationId), eq(conversations.userId, session.user.id),
  )).returning({ id: conversations.id });
  if (!deleted.length) return Response.json({ error: "Conversation not found." }, { status: 404 });
  return Response.json({ ok: true });
}
