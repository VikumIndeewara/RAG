import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { bulkImportBatches, bulkImportFiles } from "@/app/db/schemas/bulk-import-schema";
import { documents } from "@/app/db/schemas/document-schema";
import { adminRequiredResponse, isAdminRequest } from "@/lib/auth/admin-request";
import { reportError } from "@/lib/observability/report-error";

type RouteContext = { params: Promise<{ batchId: string; fileId: string }> };

const RUNNING_STATUSES = ["queued", "processing", "pausing"];

/**
 * Deletes a failed PDF's import record and the failed document row it left behind (its
 * chunks go by cascade). Indexed documents are never touched, and neither is a document
 * another import is working on. The batch counts are recounted, and a finished batch with
 * no failures left is marked completed. Allowed only while the batch is not running, so
 * the recount cannot race the workflow's own counts; all of it commits as one transaction.
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
  if (!await isAdminRequest()) return adminRequiredResponse();
  const { batchId, fileId } = await params;

  try {
    const [file] = await db.select({
      status: bulkImportFiles.status, driveFileId: bulkImportFiles.driveFileId, batchStatus: bulkImportBatches.status,
    })
      .from(bulkImportFiles)
      .innerJoin(bulkImportBatches, eq(bulkImportBatches.id, bulkImportFiles.batchId))
      .where(and(eq(bulkImportFiles.id, fileId), eq(bulkImportFiles.batchId, batchId))).limit(1);
    if (!file) return Response.json({ error: "Import record not found." }, { status: 404 });
    if (file.status !== "failed") return Response.json({ error: "Only failed PDFs can be deleted here." }, { status: 409 });
    if (RUNNING_STATUSES.includes(file.batchStatus)) {
      return Response.json({ error: "Pause the import or wait for it to finish before deleting failed PDFs." }, { status: 409 });
    }

    const batchIsIdle = sql`not exists (select 1 from ${bulkImportBatches} where ${bulkImportBatches.id} = ${batchId}
      and ${bulkImportBatches.status} in ('queued', 'processing', 'pausing'))`;
    const fileCount = (status?: string) => sql<number>`(select count(*)::int from ${bulkImportFiles}
      where ${bulkImportFiles.batchId} = ${batchId}${status ? sql` and ${bulkImportFiles.status} = ${status}` : sql``})`;

    const [deleted] = await db.batch([
      db.delete(bulkImportFiles)
        .where(and(eq(bulkImportFiles.id, fileId), eq(bulkImportFiles.status, "failed"), batchIsIdle))
        .returning({ id: bulkImportFiles.id }),
      // Only once the record above is gone, and never while any import has this PDF pending or in progress.
      db.delete(documents).where(and(
        eq(documents.driveFileId, file.driveFileId), eq(documents.status, "failed"),
        sql`not exists (select 1 from ${bulkImportFiles} where ${bulkImportFiles.id} = ${fileId})`,
        sql`not exists (select 1 from ${bulkImportFiles} where ${bulkImportFiles.driveFileId} = ${file.driveFileId}
          and ${bulkImportFiles.status} in ('pending', 'processing'))`,
      )),
      db.update(bulkImportBatches).set({
        totalFiles: fileCount(), indexedFiles: fileCount("indexed"), failedFiles: fileCount("failed"),
        skippedFiles: fileCount("skipped"), updatedAt: new Date(),
      }).where(eq(bulkImportBatches.id, batchId)),
      // "failed" covers a batch where no PDF was indexed, once its last failure is deleted.
      db.update(bulkImportBatches).set({ status: "completed", updatedAt: new Date() }).where(and(
        eq(bulkImportBatches.id, batchId), inArray(bulkImportBatches.status, ["completed_with_errors", "failed"]),
        sql`not exists (select 1 from ${bulkImportFiles} where ${bulkImportFiles.batchId} = ${batchId}
          and ${bulkImportFiles.status} in ('failed', 'pending', 'processing'))`,
      )),
    ]);
    if (!deleted.length) {
      return Response.json({ error: "This PDF or its import changed; refresh and try again." }, { status: 409 });
    }
    return Response.json({ ok: true });
  } catch (error) {
    reportError(error, { area: "admin", step: "delete-failed-import-file" });
    return Response.json({ error: "The failed PDF could not be deleted." }, { status: 503 });
  }
}
