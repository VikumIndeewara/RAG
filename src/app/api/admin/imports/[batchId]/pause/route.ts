import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/app/db/db";
import { bulkImportBatches } from "@/app/db/schemas/bulk-import-schema";
import { adminRequiredResponse, isAdminRequest } from "@/lib/auth/admin-request";
import { reportError } from "@/lib/observability/report-error";

type RouteContext = { params: Promise<{ batchId: string }> };

/**
 * Asks a running import to pause. The workflow finishes the PDFs it is indexing, then
 * moves the batch from "pausing" to "paused"; the remaining PDFs wait for a resume.
 */
export async function POST(_request: Request, { params }: RouteContext) {
  if (!await isAdminRequest()) return adminRequiredResponse();
  const { batchId } = await params;
  try {
    const updated = await db.update(bulkImportBatches).set({ status: "pausing", updatedAt: new Date() })
      .where(and(eq(bulkImportBatches.id, batchId), inArray(bulkImportBatches.status, ["queued", "processing"])))
      .returning({ id: bulkImportBatches.id });
    if (updated.length) return Response.json({ batchId, status: "pausing" }, { status: 202 });
    const [batch] = await db.select({ id: bulkImportBatches.id }).from(bulkImportBatches)
      .where(eq(bulkImportBatches.id, batchId)).limit(1);
    if (!batch) return Response.json({ error: "Import batch not found." }, { status: 404 });
    return Response.json({ error: "Only a running import can be paused." }, { status: 409 });
  } catch (error) {
    reportError(error, { area: "admin", step: "pause-drive-import" });
    return Response.json({ error: "The import could not be paused." }, { status: 503 });
  }
}
