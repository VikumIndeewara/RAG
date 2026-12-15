import { and, eq } from "drizzle-orm";
import { db } from "@/app/db/db";
import { bulkImportBatches } from "@/app/db/schemas/bulk-import-schema";
import { adminRequiredResponse, isAdminRequest } from "@/lib/auth/admin-request";
import { reportError } from "@/lib/observability/report-error";
import { start } from "workflow/api";
import { processBulkDriveImport } from "@/workflows/bulk-drive-import";

type RouteContext = { params: Promise<{ batchId: string }> };

/** Restarts a paused import on its remaining PDFs; the folder is not scanned again. */
export async function POST(_request: Request, { params }: RouteContext) {
  if (!await isAdminRequest()) return adminRequiredResponse();
  const { batchId } = await params;

  let claimed = false;
  let workflowStarted = false;
  let previousNotice: string | null = null;
  try {
    const [batch] = await db.select({ quotaNotice: bulkImportBatches.quotaNotice }).from(bulkImportBatches)
      .where(eq(bulkImportBatches.id, batchId)).limit(1);
    if (!batch) return Response.json({ error: "Import batch not found." }, { status: 404 });
    previousNotice = batch.quotaNotice;
    // Claiming the active slot fails with 23505 while another import runs.
    const updated = await db.update(bulkImportBatches).set({ status: "queued", active: true, quotaNotice: null, updatedAt: new Date() })
      .where(and(eq(bulkImportBatches.id, batchId), eq(bulkImportBatches.status, "paused")))
      .returning({ id: bulkImportBatches.id });
    if (!updated.length) return Response.json({ error: "Only a paused import can be resumed." }, { status: 409 });
    claimed = true;
    const run = await start(processBulkDriveImport, [batchId, true]);
    workflowStarted = true;
    await db.update(bulkImportBatches).set({ workflowRunId: run.runId, updatedAt: new Date() })
      .where(eq(bulkImportBatches.id, batchId));
    return Response.json({ batchId }, { status: 202 });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return Response.json({ error: "Another Drive import is running. Wait for it to finish or pause it first." }, { status: 409 });
    }
    // If the workflow did not start, put the batch back to paused so it can be resumed again.
    if (claimed && !workflowStarted) {
      await db.update(bulkImportBatches).set({ status: "paused", active: false, quotaNotice: previousNotice, updatedAt: new Date() })
        .where(eq(bulkImportBatches.id, batchId)).catch(() => undefined);
    }
    reportError(error, { area: "admin", step: "resume-drive-import" });
    return Response.json({ error: "The import could not be resumed." }, { status: 503 });
  }
}
