import { and, eq, inArray, notInArray } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/app/db/db";
import { bulkImportBatches, bulkImportFiles } from "@/app/db/schemas/bulk-import-schema";
import { ADMIN_COOKIE_NAME, verifyAdminSessionToken } from "@/lib/auth/admin-auth";
import { start } from "workflow/api";
import { processBulkDriveImport } from "@/workflows/bulk-drive-import";

type RouteContext = { params: Promise<{ batchId: string }> };

const RUNNING_STATUSES = ["queued", "processing", "pausing"] as const;

export async function POST(_request: Request, { params }: RouteContext) {
  const cookieStore = await cookies();
  if (!verifyAdminSessionToken(cookieStore.get(ADMIN_COOKIE_NAME)?.value)) {
    return Response.json({ error: "Admin sign-in is required." }, { status: 401 });
  }

  const { batchId } = await params;
  const [batch] = await db.select().from(bulkImportBatches).where(eq(bulkImportBatches.id, batchId)).limit(1);
  if (!batch) return Response.json({ error: "Import batch not found." }, { status: 404 });
  if ((RUNNING_STATUSES as readonly string[]).includes(batch.status)) {
    return Response.json({ error: "This batch is already running." }, { status: 409 });
  }
  if (batch.failedFiles === 0) return Response.json({ error: "This batch has no failed PDFs to retry." }, { status: 409 });

  // Claim the batch in one conditional update, so a concurrent Resume or Retry cannot also start
  // a workflow for it. Claiming the active slot fails with 23505 while another import runs.
  let claimed: { id: string }[];
  try {
    claimed = await db.update(bulkImportBatches).set({ status: "queued", active: true, quotaNotice: null, updatedAt: new Date() })
      .where(and(eq(bulkImportBatches.id, batchId), notInArray(bulkImportBatches.status, [...RUNNING_STATUSES])))
      .returning({ id: bulkImportBatches.id });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return Response.json({ error: "Another Drive import is already running." }, { status: 409 });
    }
    console.error("Could not retry failed Drive imports:", error);
    return Response.json({ error: "The failed PDFs could not be queued for retry." }, { status: 503 });
  }
  if (!claimed.length) return Response.json({ error: "This batch is already running." }, { status: 409 });

  let workflowStarted = false;
  let resetIds: string[] = [];
  try {
    const reset = await db.update(bulkImportFiles).set({ status: "pending", error: null, updatedAt: new Date() })
      .where(and(eq(bulkImportFiles.batchId, batchId), eq(bulkImportFiles.status, "failed")))
      .returning({ id: bulkImportFiles.id });
    resetIds = reset.map((row) => row.id);
    const run = await start(processBulkDriveImport, [batchId, true]);
    workflowStarted = true;
    await db.update(bulkImportBatches).set({ workflowRunId: run.runId, updatedAt: new Date() })
      .where(eq(bulkImportBatches.id, batchId));
    return Response.json({ batchId, retried: resetIds.length }, { status: 202 });
  } catch (error) {
    // The workflow may already be running if only recording its run ID failed. Otherwise put back
    // only the PDFs this request reset and the batch's earlier state, so it can be retried again.
    if (!workflowStarted) {
      if (resetIds.length) {
        await db.update(bulkImportFiles).set({ status: "failed", error: "Retry could not be queued. Try again.", updatedAt: new Date() })
          .where(and(inArray(bulkImportFiles.id, resetIds), eq(bulkImportFiles.status, "pending")))
          .catch(() => undefined);
      }
      await db.update(bulkImportBatches).set({
        status: batch.status, active: false, quotaNotice: batch.quotaNotice, updatedAt: new Date(),
      }).where(eq(bulkImportBatches.id, batchId)).catch(() => undefined);
    }
    console.error("Could not retry failed Drive imports:", error);
    return Response.json({ error: "The failed PDFs could not be queued for retry." }, { status: 503 });
  }
}
