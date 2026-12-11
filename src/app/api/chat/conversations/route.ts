import { and, desc, eq, inArray } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/app/db/db";
import { conversationMessages, conversations } from "@/app/db/schemas/conversation-schema";
import { auth } from "@/lib/auth/auth";

export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to view conversations." }, { status: 401 });

  const rows = await db.select({ id: conversations.id, topic: conversations.topic, updatedAt: conversations.updatedAt })
    .from(conversations).where(eq(conversations.userId, session.user.id)).orderBy(desc(conversations.updatedAt));
  return Response.json({ conversations: rows });
}

export async function DELETE() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to delete conversations." }, { status: 401 });

  const owned = await db.select({ id: conversations.id }).from(conversations)
    .where(eq(conversations.userId, session.user.id));
  if (!owned.length) return Response.json({ ok: true, deletedCount: 0 });
  const conversationIds = owned.map(({ id }) => id);
  await db.delete(conversationMessages).where(inArray(conversationMessages.conversationId, conversationIds));
  const deleted = await db.delete(conversations).where(and(
    eq(conversations.userId, session.user.id), inArray(conversations.id, conversationIds),
  )).returning({ id: conversations.id });
  return Response.json({ ok: true, deletedCount: deleted.length });
}
