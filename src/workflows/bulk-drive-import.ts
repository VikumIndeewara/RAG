import { and, count, eq } from "drizzle-orm";
import { randomUUID, createHash } from "node:crypto";
import { db } from "@/app/db/db";
import { bulkImportBatches, bulkImportFiles } from "@/app/db/schemas/bulk-import-schema";
import { chunks } from "@/app/db/schemas/chunk-schema";
import { documents } from "@/app/db/schemas/document-schema";
import { downloadDrivePdf, listDriveFolderPage } from "@/lib/bulkUpload/google-drive";
import { describeWalkLimits, walkDriveFolder, type FoundPdf } from "@/lib/bulkUpload/drive-walk";
import { processorFetch } from "@/lib/processor/client";
import { runPdfProcessor } from "@/lib/processor/extraction";
import type { ExtractionMethod } from "@/lib/processor/extraction-methods";

const MAX_PARALLEL_PDFS = 3;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2_000;
const EMBEDDING_BATCH_SIZE = 64;
const DB_INSERT_BATCH_SIZE = 50;
// Folder scan limits: the imported folder plus up to 5 levels of subfolders, at most 500 PDFs.
const DRIVE_SCAN_LIMITS = { maxDepth: 5, maxFiles: 500 };

type ExtractedChunk = { content: string; chunk_index?: number; page_numbers?: number[]; headings?: string[] };

export async function processBulkDriveImport(batchId: string, retryFailedOnly = false) {
  "use workflow";
  await setBatchStatus(batchId, "processing");

  try {
    if (!retryFailedOnly) {
      // Walk the folder and its subfolders; each folder page and each save is a durable step.
      const folderId = await getBatchFolderId(batchId);
      const scan = await walkDriveFolder({
        rootFolderId: folderId,
        listFolderPage: (id, pageToken) => readDriveFolderPage(id, pageToken),
        savePdfs: (pdfs) => saveDrivePdfs(batchId, pdfs),
        limits: DRIVE_SCAN_LIMITS,
      });
      await setScanNote(batchId, describeWalkLimits(scan, DRIVE_SCAN_LIMITS));
      await refreshBatchCounts(batchId);
    }

    while (true) {
      const pending = await nextFiles(batchId, MAX_PARALLEL_PDFS);
      if (!pending.length) break;
      await Promise.all(pending.map(async (file) => {
        try {
          const result = await processOneDrivePdf(file.id);
          if (!result.ok) await markFileFailed(file.id, result.error ?? "PDF indexing failed.");
        } catch (error) {
          await markFileFailed(file.id, error instanceof Error ? error.message : "PDF indexing failed.");
        }
      }));
      await refreshBatchCounts(batchId);
    }

    await refreshBatchCounts(batchId);
    await finishBatch(batchId);
  } catch (error) {
    await failBatch(batchId);
    throw error;
  }
}

async function getBatchFolderId(batchId: string) {
  "use step";
  const [batch] = await db.select({ folderId: bulkImportBatches.folderId })
    .from(bulkImportBatches).where(eq(bulkImportBatches.id, batchId)).limit(1);
  if (!batch) throw new Error("Import batch was not found.");
  return batch.folderId;
}

async function readDriveFolderPage(folderId: string, pageToken?: string) {
  "use step";
  return listDriveFolderPage(folderId, pageToken);
}

/**
 * Saves found PDFs and returns the total PDFs stored for the batch. A retry after a partial
 * failure skips rows already stored and still returns the same total, so the walk's 500-PDF
 * count always matches the database. Also updates the dashboard's "PDFs found" count.
 */
async function saveDrivePdfs(batchId: string, files: FoundPdf[]) {
  "use step";
  const pdfs = files.filter((file) => file.mimeType === "application/pdf");
  if (pdfs.length) {
    await db.insert(bulkImportFiles).values(pdfs.map((file) => ({
      id: randomUUID(), batchId, driveFileId: file.id, filename: file.name, mimeType: file.mimeType,
      folderPath: file.folderPath || null,
    }))).onConflictDoNothing({ target: [bulkImportFiles.batchId, bulkImportFiles.driveFileId] });
  }
  const [{ total }] = await db.select({ total: count() }).from(bulkImportFiles).where(eq(bulkImportFiles.batchId, batchId));
  await db.update(bulkImportBatches).set({ totalFiles: total, updatedAt: new Date() }).where(eq(bulkImportBatches.id, batchId));
  return total;
}

async function setScanNote(batchId: string, note: string | null) {
  "use step";
  await db.update(bulkImportBatches).set({ scanNote: note, updatedAt: new Date() }).where(eq(bulkImportBatches.id, batchId));
}

async function nextFiles(batchId: string, limit: number) {
  "use step";
  return db.select({ id: bulkImportFiles.id })
    .from(bulkImportFiles)
    .where(and(eq(bulkImportFiles.batchId, batchId), eq(bulkImportFiles.status, "pending")))
    .limit(limit);
}

async function processOneDrivePdf(fileRowId: string) {
  "use step";
  const [file] = await db.select().from(bulkImportFiles).where(eq(bulkImportFiles.id, fileRowId)).limit(1);
  if (!file || file.status === "indexed") return { ok: true as const };

  const [batch] = await db.select({ folderId: bulkImportBatches.folderId })
    .from(bulkImportBatches).where(eq(bulkImportBatches.id, file.batchId)).limit(1);
  if (!batch) throw new Error("Import batch was not found.");
  const [existingImport] = await db.select({ id: documents.id, status: documents.status })
    .from(documents).where(eq(documents.driveFileId, file.driveFileId)).limit(1);
  if (existingImport?.status === "indexed") {
    await db.update(bulkImportFiles).set({ status: "skipped", documentId: existingImport.id, error: null, updatedAt: new Date() })
      .where(eq(bulkImportFiles.id, fileRowId));
    return { ok: true as const };
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    await db.update(bulkImportFiles).set({ status: "processing", attemptCount: attempt, error: null, updatedAt: new Date() })
      .where(eq(bulkImportFiles.id, fileRowId));
    try {
      const sourceData = await downloadDrivePdf(file.driveFileId);
      const extracted = await extractPdf(sourceData, file.filename);
      const embeddings = await generateEmbeddings(extracted.chunks.map((chunk) => chunk.content));
      if (embeddings.length !== extracted.chunks.length) throw new Error("Embedding provider returned an unexpected number of vectors.");

      const contentHash = createHash("sha256").update(sourceData).digest("hex");
      const documentId = existingImport?.id ?? file.documentId ?? randomUUID();

      await db.delete(chunks).where(eq(chunks.documentId, documentId));
      if (existingImport) {
        await db.update(documents).set({
          status: "processing", sourceData, contentHash, pageCount: extracted.pageCount, extractionMethod: extracted.method,
        })
          .where(eq(documents.id, documentId));
      } else {
        await db.insert(documents).values({
          id: documentId, userId: null, title: file.filename.replace(/\.pdf$/i, ""),
          originalFilename: file.filename, sourceData, sourceUrl: `https://drive.google.com/file/d/${file.driveFileId}/view`,
          driveFileId: file.driveFileId, contentHash, pageCount: extracted.pageCount, status: "processing",
          extractionMethod: extracted.method,
        });
      }

      const chunkRows = extracted.chunks.map((chunk, index) => {
        const pages = (chunk.page_numbers ?? []).filter((page) => page > 0).sort((a, b) => a - b);
        return {
          id: randomUUID(), userId: null, documentId, startPosition: chunk.chunk_index ?? index,
          pageStart: pages[0] ?? null, pageEnd: pages.at(-1) ?? null, headingPath: chunk.headings ?? [],
          embedding: embeddings[index], text: chunk.content,
        };
      });
      for (let start = 0; start < chunkRows.length; start += DB_INSERT_BATCH_SIZE) {
        await db.insert(chunks).values(chunkRows.slice(start, start + DB_INSERT_BATCH_SIZE));
      }
      await db.update(documents).set({ status: "indexed" }).where(eq(documents.id, documentId));
      await db.update(bulkImportFiles).set({ status: "indexed", documentId, error: null, updatedAt: new Date() })
        .where(eq(bulkImportFiles.id, fileRowId));
      return { ok: true as const };
    } catch (error) {
      const retryable = isTransientFailure(error);
      if (!retryable || attempt === MAX_ATTEMPTS) {
        return { ok: false as const, error: error instanceof Error ? error.message : "PDF indexing failed." };
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
    }
  }
  return { ok: false as const, error: "PDF indexing failed after retries." };
}

async function extractPdf(sourceData: Buffer, filename: string): Promise<{ pageCount: number | null; chunks: ExtractedChunk[]; method: ExtractionMethod }> {
  const { response, payload: rawPayload, method } = await runPdfProcessor(
    "/extract-pdf", new Blob([new Uint8Array(sourceData)], { type: "application/pdf" }), filename,
  );
  const payload = rawPayload as { detail?: string; chunks?: ExtractedChunk[]; page_count?: number } | null;
  if (!response.ok) throw Object.assign(new Error(payload?.detail ?? "PDF text extraction failed."), { status: response.status });
  if (!payload?.chunks?.length || payload.chunks.some((chunk) => typeof chunk.content !== "string" || !chunk.content.trim())) {
    throw new Error("The PDF processor returned no readable chunks.");
  }
  return { chunks: payload.chunks, pageCount: Number.isInteger(payload.page_count) ? payload.page_count! : null, method };
}

async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  const embeddings: number[][] = [];
  for (let start = 0; start < texts.length; start += EMBEDDING_BATCH_SIZE) {
    const response = await processorFetch("/embed-batch", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ texts: texts.slice(start, start + EMBEDDING_BATCH_SIZE) }),
      signal: AbortSignal.timeout(180_000),
    });
    const payload = await response.json().catch(() => null) as { detail?: string; embeddings?: number[][] } | null;
    if (!response.ok) throw Object.assign(new Error(payload?.detail ?? "Embedding generation failed."), { status: response.status });
    if (!payload?.embeddings?.every((vector) => vector.length === 1024 && vector.every(Number.isFinite))) {
      throw new Error("The processor returned invalid embeddings.");
    }
    embeddings.push(...payload.embeddings);
  }
  return embeddings;
}

function isTransientFailure(error: unknown) {
  if (error instanceof TypeError) return true;
  if (error instanceof Error && "status" in error) {
    const status = Number(error.status);
    return status === 429 || status >= 500;
  }
  return false;
}

async function markFileFailed(fileId: string, message: string) {
  "use step";
  const [file] = await db.select({ batchId: bulkImportFiles.batchId, driveFileId: bulkImportFiles.driveFileId })
    .from(bulkImportFiles)
    .where(eq(bulkImportFiles.id, fileId)).limit(1);
  if (!file) return;
  await db.update(bulkImportFiles).set({ status: "failed", error: message.slice(0, 1000), updatedAt: new Date() })
    .where(eq(bulkImportFiles.id, fileId));
  await db.update(documents).set({ status: "failed" }).where(eq(documents.driveFileId, file.driveFileId));
}

async function refreshBatchCounts(batchId: string) {
  "use step";
  const rows = await db.select({ status: bulkImportFiles.status }).from(bulkImportFiles)
    .where(eq(bulkImportFiles.batchId, batchId));
  const indexedFiles = rows.filter((row) => row.status === "indexed").length;
  const failedFiles = rows.filter((row) => row.status === "failed").length;
  const skippedFiles = rows.filter((row) => row.status === "skipped").length;
  await db.update(bulkImportBatches).set({
    totalFiles: rows.length, indexedFiles, failedFiles, skippedFiles, updatedAt: new Date(),
  }).where(eq(bulkImportBatches.id, batchId));
}

async function setBatchStatus(batchId: string, status: string) {
  "use step";
  await db.update(bulkImportBatches).set({ status, updatedAt: new Date() }).where(eq(bulkImportBatches.id, batchId));
}

async function finishBatch(batchId: string) {
  "use step";
  const [batch] = await db.select().from(bulkImportBatches).where(eq(bulkImportBatches.id, batchId)).limit(1);
  if (!batch) return;
  const status = batch.failedFiles > 0 ? (batch.indexedFiles > 0 ? "completed_with_errors" : "failed") : "completed";
  await db.update(bulkImportBatches).set({ status, active: false, updatedAt: new Date() }).where(eq(bulkImportBatches.id, batchId));
}

async function failBatch(batchId: string) {
  "use step";
  await db.update(bulkImportBatches).set({ status: "failed", active: false, updatedAt: new Date() })
    .where(eq(bulkImportBatches.id, batchId));
}
