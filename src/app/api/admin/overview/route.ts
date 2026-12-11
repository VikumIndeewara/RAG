import { cookies } from "next/headers";
import { count } from "drizzle-orm";
import { db } from "@/app/db/db";
import { user } from "@/app/db/schemas/auth-schema";
import { documents } from "@/app/db/schemas/document-schema";
import { chunks } from "@/app/db/schemas/chunk-schema";
import { conversations, conversationMessages } from "@/app/db/schemas/conversation-schema";
import { chatAttachments, chatAttachmentChunks } from "@/app/db/schemas/chat-attachment-schema";
import { ADMIN_COOKIE_NAME, verifyAdminSessionToken } from "@/lib/auth/admin-auth";

export async function GET() {
  const cookieStore = await cookies();
  if (!verifyAdminSessionToken(cookieStore.get(ADMIN_COOKIE_NAME)?.value)) {
    return Response.json({ error: "Admin sign-in is required." }, { status: 401 });
  }

  try {
    const [users, resourceDocuments, resourceChunks, chatConversations, messages, attachments, attachmentChunks] = await Promise.all([
      db.select({ total: count() }).from(user),
      db.select({ total: count() }).from(documents),
      db.select({ total: count() }).from(chunks),
      db.select({ total: count() }).from(conversations),
      db.select({ total: count() }).from(conversationMessages),
      db.select({ total: count() }).from(chatAttachments),
      db.select({ total: count() }).from(chatAttachmentChunks),
    ]);

    return Response.json({
      generatedAt: new Date().toISOString(),
      metrics: {
        users: users[0]?.total ?? 0,
        documents: resourceDocuments[0]?.total ?? 0,
        documentChunks: resourceChunks[0]?.total ?? 0,
        conversations: chatConversations[0]?.total ?? 0,
        messages: messages[0]?.total ?? 0,
        attachments: attachments[0]?.total ?? 0,
        attachmentChunks: attachmentChunks[0]?.total ?? 0,
      },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Admin overview query failed:", error);
    return Response.json({ error: "The dashboard data could not be loaded." }, { status: 503 });
  }
}
