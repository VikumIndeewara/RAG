import { desc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/app/db/db";
import { conversations } from "@/app/db/conversation-schema";
import { auth } from "@/lib/auth";

export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to view conversations." }, { status: 401 });

  const rows = await db.select({ id: conversations.id, topic: conversations.topic, updatedAt: conversations.updatedAt })
    .from(conversations).where(eq(conversations.userId, session.user.id)).orderBy(desc(conversations.updatedAt));
  return Response.json({ conversations: rows });
}
