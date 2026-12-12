import { eq } from "drizzle-orm";
import { db } from "@/app/db/db";
import { user } from "@/app/db/schemas/auth-schema";
import { adminRequiredResponse, isAdminRequest } from "@/lib/auth/admin-request";
import { reportError } from "@/lib/observability/report-error";
import { deleteRateLimitEventsForUser } from "@/lib/rateLimit/rate-limit";

/**
 * Deletes a user and everything they own. The user row cascades to sessions
 * (signing them out everywhere), accounts, documents, chunks, conversations
 * and chat attachments; rate-limit events are removed separately. Shared
 * documents are not affected.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  if (!await isAdminRequest()) return adminRequiredResponse();
  const { userId } = await params;

  try {
    await deleteRateLimitEventsForUser(userId);
    const deleted = await db.delete(user).where(eq(user.id, userId)).returning({ id: user.id });
    if (!deleted.length) return Response.json({ error: "User not found." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    reportError(error, { area: "admin", step: "delete-user" });
    return Response.json({ error: "The user could not be deleted." }, { status: 500 });
  }
}
