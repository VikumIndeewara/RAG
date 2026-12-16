import { and, count, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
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
import { triggerSummaryJob } from "@/lib/library/start-summary-job";

const MAX_PARALLEL_PDFS = 3;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2_000;
// Each /embed-batch call holds at most 64 texts (the processor's limit) and about 20,000
// tokens, so it is roughly one provider request and fits the provider's per-minute token limit.
const EMBEDDING_BATCH_SIZE = 64;
const EMBEDDING_BATCH_TOKENS = 20_000;
const MAX_QUOTA_RETRY_DELAY_MS = 60_000;
const DAILY_QUOTA_NOTICE = "The embedding API's daily request quota is used up, so this import was paused automatically. "
  + "Resume it after the quota resets at midnight Pacific time; it continues where it stopped.";
const MINUTE_QUOTA_NOTICE = "The embedding API's per-minute rate limit keeps being hit, so some PDFs are failing. "
  + "Pause this import for a few minutes, then resume it and retry the failed PDFs.";

class EmbeddingQuotaError extends Error {
  status = 429;
  constructor(message: string, readonly quota: "minute" | "day", readonly retryAfterMs: number | null) {
    super(message);
  }
}
const DB_INSERT_BATCH_SIZE = 50;
// Folder scan limits: the imported folder plus up to 5 levels of subfolders, at most 500 PDFs.
const DRIVE_SCAN_LIMITS = { maxDepth: 5, maxFiles: 500 };

type ExtractedChunk = { content: string; chunk_index?: number; page_numbers?: number[]; headings?: string[] };

/**
 * Indexes a batch's PDFs. `skipFolderScan` is true for a retry or a resume, which work only on
 * files already saved for the batch. A pause request takes effect between groups of PDFs: the
 * ones in flight finish, the rest stay pending until the batch is resumed.
 */
export async function processBulkDriveImport(batchId: string, skipFolderScan = false) {
  "use workflow";
  await markBatchProcessing(batchId);

  // Once this run pauses the batch, a resume or retry starts a new run that owns it, so a
  // later failure here must not mark the batch failed.
  let ownsBatch = true;
  try {
    if (!skipFolderScan) {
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
      if (await pauseIfRequested(batchId)) {
        ownsBatch = false;
        await refreshBatchCounts(batchId);
        return;
      }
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
    if (ownsBatch) await failBatch(batchId);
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

  // The document row this file is indexed into: its own earlier import, or a failed copy
  // of the same PDF from another Drive file (adopted so the library keeps one copy).
  let target: { id: string; adopted: boolean } | undefined = existingImport ? { id: existingImport.id, adopted: false } : undefined;
  let contentHash: string | undefined;
  // Kept across attempts so a rate-limited embedding retry does not download and extract again.
  let sourceData: Buffer | undefined;
  let extracted: Awaited<ReturnType<typeof extractPdf>> | undefined;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    await db.update(bulkImportFiles).set({ status: "processing", attemptCount: attempt, error: null, updatedAt: new Date() })
      .where(eq(bulkImportFiles.id, fileRowId));
    try {
      sourceData ??= await downloadDrivePdf(file.driveFileId);
      contentHash ??= createHash("sha256").update(sourceData).digest("hex");
      if (!target) {
        // The same PDF can sit in several Drive folders; the library keeps one copy.
        const [sameContent] = await db.select({ id: documents.id, status: documents.status }).from(documents)
          .where(and(isNull(documents.userId), eq(documents.contentHash, contentHash))).limit(1);
        if (sameContent?.status === "indexed") {
          await skipAsDuplicate(fileRowId, sameContent.id);
          return { ok: true as const };
        }
        if (sameContent?.status === "processing") throw sameContentInProgress();
        if (sameContent) target = { id: sameContent.id, adopted: true };
      }
      extracted ??= await extractPdf(sourceData, file.filename);
      const embeddings = await generateEmbeddings(extracted.chunks.map((chunk) => chunk.content));
      if (embeddings.length !== extracted.chunks.length) throw new Error("Embedding provider returned an unexpected number of vectors.");

      const documentId = target?.id ?? file.documentId ?? randomUUID();

      await db.delete(chunks).where(eq(chunks.documentId, documentId));
      if (target) {
        await db.update(documents).set({
          status: "processing", sourceData, contentHash, pageCount: extracted.pageCount, extractionMethod: extracted.method,
          // An adopted copy now belongs to this Drive file.
          ...(target.adopted ? {
            driveFileId: file.driveFileId, sourceUrl: `https://drive.google.com/file/d/${file.driveFileId}/view`,
            title: file.filename.replace(/\.pdf$/i, ""), originalFilename: file.filename,
          } : {}),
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
      // Embedding works again, so a per-minute warning no longer applies. The daily-quota notice
      // stays until the admin resumes or retries. The PDF is indexed even if this update fails.
      await db.update(bulkImportBatches).set({ quotaNotice: null, updatedAt: new Date() })
        .where(and(eq(bulkImportBatches.id, file.batchId), isNotNull(bulkImportBatches.quotaNotice),
          ne(bulkImportBatches.quotaNotice, DAILY_QUOTA_NOTICE)))
        .catch((error) => console.error("Could not clear the Drive import quota notice:", error));
      return { ok: true as const };
    } catch (error) {
      // Another file with the same bytes was saved first (e.g. both in this batch).
      if (contentHash && isSharedDuplicateConflict(error)) {
        const [winner] = await db.select({ id: documents.id, status: documents.status }).from(documents)
          .where(and(isNull(documents.userId), eq(documents.contentHash, contentHash))).limit(1);
        if (winner?.status === "indexed") {
          await skipAsDuplicate(fileRowId, winner.id);
          return { ok: true as const };
        }
        if (attempt < MAX_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt * 5));
          continue;
        }
        return { ok: false as const, error: sameContentInProgress().message };
      }
      const dailyQuota = error instanceof EmbeddingQuotaError && error.quota === "day";
      const retryable = !dailyQuota && isTransientFailure(error);
      if (dailyQuota && await pauseForDailyQuota(file.batchId, fileRowId)) return { ok: true as const };
      if (!retryable || attempt === MAX_ATTEMPTS) {
        if (error instanceof EmbeddingQuotaError) {
          // A per-minute warning never replaces the daily-quota notice.
          await db.update(bulkImportBatches)
            .set({ quotaNotice: dailyQuota ? DAILY_QUOTA_NOTICE : MINUTE_QUOTA_NOTICE, updatedAt: new Date() })
            .where(and(eq(bulkImportBatches.id, file.batchId), dailyQuota ? undefined
              : or(isNull(bulkImportBatches.quotaNotice), ne(bulkImportBatches.quotaNotice, DAILY_QUOTA_NOTICE))));
        }
        return { ok: false as const, error: error instanceof Error ? error.message : "PDF indexing failed." };
      }
      const delay = error instanceof EmbeddingQuotaError
        ? Math.min(MAX_QUOTA_RETRY_DELAY_MS, Math.max(error.retryAfterMs ?? 0, 15_000 * attempt))
        : RETRY_DELAY_MS * attempt;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return { ok: false as const, error: "PDF indexing failed after retries." };
}

async function skipAsDuplicate(fileRowId: string, documentId: string) {
  await db.update(bulkImportFiles).set({ status: "skipped", documentId, error: null, updatedAt: new Date() })
    .where(eq(bulkImportFiles.id, fileRowId));
}

/** Retried like a server error; reported as the file's error if it persists. */
function sameContentInProgress() {
  return Object.assign(new Error("The same PDF is being indexed from another Drive file. Retry this file once that one finishes."), { status: 503 });
}

/** A unique-index conflict on the content of a shared document. */
function isSharedDuplicateConflict(error: unknown) {
  for (let current: unknown = error; typeof current === "object" && current !== null; current = (current as { cause?: unknown }).cause) {
    const record = current as { code?: unknown; constraint?: unknown; message?: unknown };
    if (record.code === "23505") {
      return String(record.constraint ?? record.message ?? "").includes("documents_shared_content_hash_unique");
    }
  }
  return false;
}

/**
 * Every further PDF would fail until the daily quota resets, so the batch asks to pause and
 * the file goes back to pending for the resume. Returns false if the batch is not running
 * (then the file fails as usual, so the loop cannot pick it up again forever).
 */
async function pauseForDailyQuota(batchId: string, fileRowId: string) {
  const pausing = await db.update(bulkImportBatches)
    .set({ status: "pausing", quotaNotice: DAILY_QUOTA_NOTICE, updatedAt: new Date() })
    .where(and(eq(bulkImportBatches.id, batchId), inArray(bulkImportBatches.status, ["queued", "processing", "pausing"])))
    .returning({ id: bulkImportBatches.id });
  if (!pausing.length) return false;
  await db.update(bulkImportFiles).set({ status: "pending", attemptCount: 0, error: null, updatedAt: new Date() })
    .where(eq(bulkImportFiles.id, fileRowId));
  return true;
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

/** Groups texts by count and estimated tokens (about four characters per token). */
function embeddingGroups(texts: string[]) {
  const groups: string[][] = [];
  let current: string[] = [];
  let tokens = 0;
  for (const text of texts) {
    const estimate = Math.floor(text.length / 4) + 1;
    if (current.length && (current.length >= EMBEDDING_BATCH_SIZE || tokens + estimate > EMBEDDING_BATCH_TOKENS)) {
      groups.push(current);
      current = [];
      tokens = 0;
    }
    current.push(text);
    tokens += estimate;
  }
  if (current.length) groups.push(current);
  return groups;
}

async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  const embeddings: number[][] = [];
  for (const group of embeddingGroups(texts)) {
    const response = await processorFetch("/embed-batch", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ texts: group }),
      signal: AbortSignal.timeout(180_000),
    });
    const payload = await response.json().catch(() => null) as { detail?: string; embeddings?: number[][] } | null;
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("retry-after"));
      throw new EmbeddingQuotaError(
        payload?.detail ?? "The embedding provider's rate limit was hit.",
        response.headers.get("x-embedding-quota") === "day" ? "day" : "minute",
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null,
      );
    }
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

/** Moves a queued batch to processing; leaves a pause requested meanwhile in place. */
async function markBatchProcessing(batchId: string) {
  "use step";
  await db.update(bulkImportBatches).set({ status: "processing", updatedAt: new Date() })
    .where(and(eq(bulkImportBatches.id, batchId), eq(bulkImportBatches.status, "queued")));
}

/** Completes a requested pause and frees the active slot so another import can run. */
async function pauseIfRequested(batchId: string) {
  "use step";
  const paused = await db.update(bulkImportBatches).set({ status: "paused", active: false, updatedAt: new Date() })
    .where(and(eq(bulkImportBatches.id, batchId), eq(bulkImportBatches.status, "pausing")))
    .returning({ id: bulkImportBatches.id });
  return paused.length > 0;
}

async function finishBatch(batchId: string) {
  "use step";
  const [batch] = await db.select().from(bulkImportBatches).where(eq(bulkImportBatches.id, batchId)).limit(1);
  if (!batch) return;
  const status = batch.failedFiles > 0 ? (batch.indexedFiles > 0 ? "completed_with_errors" : "failed") : "completed";
  await db.update(bulkImportBatches).set({ status, active: false, updatedAt: new Date() }).where(eq(bulkImportBatches.id, batchId));
  // Summarise the newly indexed PDFs and refresh the course roll-ups.
  await triggerSummaryJob();
}

async function failBatch(batchId: string) {
  "use step";
  await db.update(bulkImportBatches).set({ status: "failed", active: false, updatedAt: new Date() })
    .where(eq(bulkImportBatches.id, batchId));
}
