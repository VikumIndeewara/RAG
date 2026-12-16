import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { auth } from "@/lib/auth/auth";
import { db } from "@/app/db/db";
import { chunks } from "@/app/db/schemas/chunk-schema";
import { documents } from "@/app/db/schemas/document-schema";
import { resolveExtractionTarget, runPdfProcessor, type PdfProcessorRun } from "@/lib/processor/extraction";
import { checkRateLimit, rateLimitResponse } from "@/lib/rateLimit/rate-limit";
import { reportError } from "@/lib/observability/report-error";
import { getProcessorChunks, getUploadFileIssue } from "./upload-validation";
import { scheduleSummaryJob } from "@/lib/library/start-summary-job";

/** Which PDF processor the next upload will use (Docling only when it's preferred and online). */
export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to upload files." }, { status: 401 });
  const { method } = await resolveExtractionTarget();
  return Response.json({ extractionMethod: method }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return Response.json({ error: "Please sign in to upload files." }, { status: 401 });
  }

  const formData = await request.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "Choose a PDF file to upload." }, { status: 400 });
  }
  const uploadIssue = getUploadFileIssue(file);
  if (uploadIssue) {
    return Response.json({ error: uploadIssue.error }, { status: uploadIssue.status });
  }

  const sourceData = Buffer.from(await file.arrayBuffer());
  const contentHash = createHash("sha256").update(sourceData).digest("hex");
  const [existingDocument] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.userId, session.user.id), eq(documents.contentHash, contentHash)))
    .limit(1);
  if (existingDocument) {
    return Response.json({ error: "This PDF has already been uploaded to your workspace." }, { status: 409 });
  }

  if (!sourceData.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    return Response.json({ error: "This file is not a valid PDF." }, { status: 400 });
  }

  // Counted only for valid, new PDFs that are about to be processed.
  const rateLimit = await checkRateLimit("upload", session.user.id, request.headers);
  if (!rateLimit.allowed) return rateLimitResponse(rateLimit.retryAfterSeconds, "You've reached the PDF upload limit.");

  let processorRun: PdfProcessorRun;
  try {
    processorRun = await runPdfProcessor("/process-pdf", file, file.name);
  } catch (error) {
    reportError(error, { area: "upload", step: "processor" });
    return Response.json(
      { error: "The PDF processing service is unavailable. Please try again shortly." },
      { status: 502 },
    );
  }

  const { response, payload: result, method: extractionMethod, fallbackReason } = processorRun;
  if (!response.ok) {
    const detail =
      typeof result === "object" && result !== null && "detail" in result &&
      typeof result.detail === "string"
        ? result.detail
        : "The PDF could not be processed.";
    return Response.json({ error: detail }, { status: response.status });
  }

  const processed = getProcessorChunks(result);
  if ("error" in processed) {
    return Response.json({ error: processed.error }, { status: 502 });
  }

  const documentId = randomUUID();
  const documentPageCount =
    typeof result === "object" && result !== null && "page_count" in result &&
    typeof result.page_count === "number" && Number.isInteger(result.page_count)
      ? result.page_count
      : null;
  const rows: {
    id: string;
    userId: string;
    documentId: string;
    startPosition: number;
    pageStart: number | null;
    pageEnd: number | null;
    headingPath: string[];
    embedding: number[];
    text: string;
  }[] = [];
  for (const [index, item] of processed.chunks.entries()) {
    const pages = item.pageNumbers?.filter((page) => page > 0).sort((a, b) => a - b) ?? [];
    rows.push({
      id: randomUUID(),
      userId: session.user.id,
      documentId,
      startPosition: item.chunkIndex ?? index,
      pageStart: pages[0] ?? null,
      pageEnd: pages.at(-1) ?? null,
      headingPath: item.headings ?? [],
      embedding: item.embedding as number[],
      text: item.content,
    });
  }

  let documentSaved = false;
  try {
    // "processing" until every chunk is saved, so search and the summary job never see a
    // partly saved document.
    await db.insert(documents).values({
      id: documentId,
      userId: session.user.id,
      title: file.name.replace(/\.pdf$/i, ""),
      originalFilename: file.name,
      sourceData,
      contentHash,
      pageCount: documentPageCount,
      extractionMethod,
      status: "processing",
    });
    documentSaved = true;
    for (let start = 0; start < rows.length; start += 50) {
      await db.insert(chunks).values(rows.slice(start, start + 50));
    }
    await db.update(documents).set({ status: "indexed" }).where(eq(documents.id, documentId));
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return Response.json({ error: "This PDF has already been uploaded to your workspace." }, { status: 409 });
    }
    // Remove the half-saved document (its chunks cascade) so the same PDF can be uploaded again.
    if (documentSaved) await db.delete(documents).where(eq(documents.id, documentId)).catch(() => undefined);
    reportError(error, { area: "upload", step: "save" });
    return Response.json({ error: "The document was processed but could not be saved. Please try again." }, { status: 500 });
  }

  // Summarise the new document in the background (for overviews and the file list).
  scheduleSummaryJob();
  return Response.json({ filename: file.name, chunkCount: rows.length, extractionMethod, fallbackReason });
}
