import { asc, count, desc, eq } from "drizzle-orm";
import { db } from "@/app/db/db";
import { conversationMessages, conversations } from "@/app/db/schemas/conversation-schema";
import { summarizeConversationPrefix } from "./conversation-summary";

export type ConversationMemoryMessage = {
  role: "user" | "assistant";
  content: string;
};

export type ConversationMemory = {
  summary: string | null;
  messages: ConversationMemoryMessage[];
};

const SHORT_TERM_MEMORY_SIZE = 10;
const SUMMARY_THRESHOLD = 20;

/** Summarize older history when needed and load the latest messages for prompt memory. */
export async function getShortTermConversationMemory(conversationId: string, requestedModel?: string): Promise<ConversationMemory> {
  const [conversation] = await db.select({
    summary: conversations.memorySummary,
    summarizedMessageCount: conversations.summarizedMessageCount,
  }).from(conversations).where(eq(conversations.id, conversationId)).limit(1);
  const [{ totalMessages }] = await db.select({ totalMessages: count() }).from(conversationMessages)
    .where(eq(conversationMessages.conversationId, conversationId));

  let summary = conversation?.summary ?? null;
  const summarizedCount = conversation?.summarizedMessageCount ?? 0;
  const targetSummaryCount = totalMessages > SUMMARY_THRESHOLD ? totalMessages - SHORT_TERM_MEMORY_SIZE : 0;

  if (targetSummaryCount > summarizedCount) {
    const newSummaryMessages = await db.select({ role: conversationMessages.role, content: conversationMessages.content })
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conversationId))
      .orderBy(asc(conversationMessages.createdAt), asc(conversationMessages.id))
      .offset(summarizedCount)
      .limit(targetSummaryCount - summarizedCount);
    const eligibleMessages = newSummaryMessages.filter((message): message is ConversationMemoryMessage => message.role === "user" || message.role === "assistant");
    try {
      summary = await summarizeConversationPrefix({ previousSummary: summary, messages: eligibleMessages, requestedModel });
      await db.update(conversations).set({ memorySummary: summary, summarizedMessageCount: targetSummaryCount })
        .where(eq(conversations.id, conversationId));
    } catch (error) {
      console.error("Could not update the conversation memory summary:", error);
    }
  }

  const messages = await db.select({ role: conversationMessages.role, content: conversationMessages.content })
    .from(conversationMessages)
    .where(eq(conversationMessages.conversationId, conversationId))
    .orderBy(desc(conversationMessages.createdAt), desc(conversationMessages.id))
    .limit(SHORT_TERM_MEMORY_SIZE);

  return {
    summary,
    messages: messages
    .filter((message): message is ConversationMemoryMessage => message.role === "user" || message.role === "assistant")
    .reverse(),
  };
}
