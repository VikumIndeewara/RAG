import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { auth } from "@/lib/auth/auth";
import { db } from "@/app/db/db";
import { documents } from "@/app/db/schemas/document-schema";
import { reportError } from "@/lib/observability/report-error";

type RouteContext = { params: Promise<{ documentId: string }> };

/**
 * Deletes one of the signed-in user's own documents, its stored PDF and, by
 * cascade, its searchable chunks. Shared documents (no owner) can only be
 * deleted by an admin.
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to delete files." }, { status: 401 });

  const { documentId } = await params;
  try {
    const deleted = await db
      .delete(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, session.user.id)))
      .returning({ id: documents.id });
    if (!deleted.length) return Response.json({ error: "File not found." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    reportError(error, { area: "documents", step: "delete" });
    return Response.json({ error: "The file could not be deleted. Please try again." }, { status: 500 });
  }
}
