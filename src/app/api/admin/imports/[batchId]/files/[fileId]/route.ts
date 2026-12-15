import { and, count, eq } from "drizzle-orm";
import { db } from "@/app/db/db";
import { bulkImportBatches, bulkImportFiles } from "@/app/db/schemas/bulk-import-schema";
import { documents } from "@/app/db/schemas/document-schema";
import { adminRequiredResponse, isAdminRequest } from "@/lib/auth/admin-request";
import { reportError } from "@/lib/observability/report-error";

type RouteContext = { params: Promise<{ batchId: string; fileId: string }> };

/**
 * Deletes a failed PDF's import record and the failed document row it left behind (its
 * chunks go by cascade). Indexed documents are never touched. The batch counts are
 * recounted, and a finished batch with no failures left is marked completed.
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
  if (!await isAdminRequest()) return adminRequiredResponse();
  const { batchId, fileId } = await params;

  try {
    const [file] = await db.select({ status: bulkImportFiles.status, driveFileId: bulkImportFiles.driveFileId })
      .from(bulkImportFiles)
      .where(and(eq(bulkImportFiles.id, fileId), eq(bulkImportFiles.batchId, batchId))).limit(1);
    if (!file) return Response.json({ error: "Import record not found." }, { status: 404 });
    if (file.status !== "failed") return Response.json({ error: "Only failed PDFs can be deleted here." }, { status: 409 });

    const deleted = await db.delete(bulkImportFiles)
      .where(and(eq(bulkImportFiles.id, fileId), eq(bulkImportFiles.status, "failed")))
      .returning({ id: bulkImportFiles.id });
    if (!deleted.length) return Response.json({ error: "This PDF is no longer failed; refresh and try again." }, { status: 409 });
    await db.delete(documents)
      .where(and(eq(documents.driveFileId, file.driveFileId), eq(documents.status, "failed")));

    await recountBatch(batchId);
    return Response.json({ ok: true });
  } catch (error) {
    reportError(error, { area: "admin", step: "delete-failed-import-file" });
    return Response.json({ error: "The failed PDF could not be deleted." }, { status: 503 });
  }
}

async function recountBatch(batchId: string) {
  const rows = await db.select({ status: bulkImportFiles.status, total: count() }).from(bulkImportFiles)
    .where(eq(bulkImportFiles.batchId, batchId)).groupBy(bulkImportFiles.status);
  const byStatus = (status: string) => rows.find((row) => row.status === status)?.total ?? 0;
  const totalFiles = rows.reduce((sum, row) => sum + row.total, 0);
  const counts = {
    totalFiles, indexedFiles: byStatus("indexed"), failedFiles: byStatus("failed"), skippedFiles: byStatus("skipped"),
  };
  await db.update(bulkImportBatches).set({ ...counts, updatedAt: new Date() }).where(eq(bulkImportBatches.id, batchId));
  if (counts.failedFiles === 0 && byStatus("pending") === 0 && byStatus("processing") === 0) {
    await db.update(bulkImportBatches).set({ status: "completed", updatedAt: new Date() })
      .where(and(eq(bulkImportBatches.id, batchId), eq(bulkImportBatches.status, "completed_with_errors")));
  }
}
