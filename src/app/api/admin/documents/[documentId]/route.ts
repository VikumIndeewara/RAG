import { eq } from "drizzle-orm";
import { after } from "next/server";
import { triggerSummaryJob } from "@/lib/library/start-summary-job";
import { db } from "@/app/db/db";
import { documents } from "@/app/db/schemas/document-schema";
import { adminRequiredResponse, isAdminRequest } from "@/lib/auth/admin-request";
import { reportError } from "@/lib/observability/report-error";

/**
 * Deletes a document (shared or user-owned), its stored PDF and, by cascade,
 * its searchable chunks. Drive import history keeps the row with the link
 * cleared. Answers already saved in conversations keep their text.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ documentId: string }> }) {
  if (!await isAdminRequest()) return adminRequiredResponse();
  const { documentId } = await params;

  try {
    const deleted = await db.delete(documents).where(eq(documents.id, documentId)).returning({ id: documents.id });
    if (!deleted.length) return Response.json({ error: "Document not found." }, { status: 404 });
    // Refresh the course roll-up that included this document.
    after(triggerSummaryJob);
    return Response.json({ ok: true });
  } catch (error) {
    reportError(error, { area: "admin", step: "delete-document" });
    return Response.json({ error: "The document could not be deleted." }, { status: 500 });
  }
}
