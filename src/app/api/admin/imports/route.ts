import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/app/db/db";
import { bulkImportBatches, bulkImportFiles } from "@/app/db/schemas/bulk-import-schema";
import { ADMIN_COOKIE_NAME, verifyAdminSessionToken } from "@/lib/auth/admin-auth";
import { getDriveFolderId, getDriveFolderName } from "@/lib/bulkUpload/google-drive";
import { start } from "workflow/api";
import { processBulkDriveImport } from "@/workflows/bulk-drive-import";

async function isAdmin() {
  const cookieStore = await cookies();
  return verifyAdminSessionToken(cookieStore.get(ADMIN_COOKIE_NAME)?.value);
}

export async function GET() {
  if (!(await isAdmin())) return Response.json({ error: "Admin sign-in is required." }, { status: 401 });
  try {
    const batches = await db.select().from(bulkImportBatches).orderBy(desc(bulkImportBatches.createdAt)).limit(10);
    const batchIds = batches.map((batch) => batch.id);
    const failed = batchIds.length ? await db.select({
      batchId: bulkImportFiles.batchId, id: bulkImportFiles.id, filename: bulkImportFiles.filename,
      folderPath: bulkImportFiles.folderPath, error: bulkImportFiles.error,
    }).from(bulkImportFiles).where(and(inArray(bulkImportFiles.batchId, batchIds), eq(bulkImportFiles.status, "failed"))).limit(500) : [];
    const failedByBatch = new Map<string, typeof failed>();
    for (const file of failed) {
      if (!file.error) continue;
      const current = failedByBatch.get(file.batchId) ?? [];
      if (current.length < 50) current.push(file);
      failedByBatch.set(file.batchId, current);
    }
    return Response.json({ batches: batches.map((batch) => ({
      ...batch, failedFiles: batch.failedFiles,
      failures: failedByBatch.get(batch.id) ?? [],
    })) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Admin import status query failed:", error);
    return Response.json({ error: "Import status could not be loaded." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  if (!(await isAdmin())) return Response.json({ error: "Admin sign-in is required." }, { status: 401 });
  const payload: unknown = await request.json().catch(() => null);
  const folderLink = typeof payload === "object" && payload && "folderLink" in payload && typeof payload.folderLink === "string"
    ? payload.folderLink.trim() : "";
  const folderId = getDriveFolderId(folderLink);
  if (!folderId) return Response.json({ error: "Enter a valid Google Drive folder link." }, { status: 400 });

  try {
    const [activeBatch] = await db.select({ id: bulkImportBatches.id }).from(bulkImportBatches)
      .where(inArray(bulkImportBatches.status, ["queued", "processing", "pausing"])).limit(1);
    if (activeBatch) return Response.json({ error: "A Drive import is already running. Wait for it to finish before starting another." }, { status: 409 });
    const folderName = await getDriveFolderName(folderId);
    const batchId = randomUUID();
    await db.insert(bulkImportBatches).values({ id: batchId, folderId, folderName, status: "queued", active: true });
    let workflowStarted = false;
    try {
      const run = await start(processBulkDriveImport, [batchId, false]);
      workflowStarted = true;
      await db.update(bulkImportBatches).set({ workflowRunId: run.runId, updatedAt: new Date() })
        .where(eq(bulkImportBatches.id, batchId));
    } catch (error) {
      if (!workflowStarted) {
        await db.update(bulkImportBatches).set({ status: "failed", active: false, updatedAt: new Date() })
          .where(eq(bulkImportBatches.id, batchId));
      }
      throw error;
    }
    return Response.json({ batchId }, { status: 202 });
  } catch (error) {
    console.error("Could not start Google Drive import:", error);
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return Response.json({ error: "A Drive import is already running. Wait for it to finish before starting another." }, { status: 409 });
    }
    const message = error instanceof Error ? error.message : "The Drive folder could not be read.";
    return Response.json({ error: message }, { status: 503 });
  }
}
