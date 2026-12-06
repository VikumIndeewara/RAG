import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { db } from "@/app/db/db";
import { chunks } from "@/app/db/chunk-schema";
import { documents } from "@/app/db/document-schema";
import { getProcessorChunks, getUploadFileIssue } from "./upload-validation";

const PDF_PROCESSOR_URL = process.env.PDF_PROCESSOR_URL ?? "http://localhost:8000";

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

  const processorForm = new FormData();
  processorForm.append("file", file, file.name);

  let response: Response;
  try {
    response = await fetch(`${PDF_PROCESSOR_URL}/process-pdf`, {
      method: "POST",
      body: processorForm,
      cache: "no-store",
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    return Response.json(
      { error: "The PDF processing service is unavailable. Please try again shortly." },
      { status: 502 },
    );
  }

  const result: unknown = await response.json().catch(() => null);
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

  try {
    await db.insert(documents).values({
      id: documentId,
      userId: session.user.id,
      title: file.name.replace(/\.pdf$/i, ""),
      originalFilename: file.name,
      sourceData,
      contentHash,
      pageCount: documentPageCount,
    });
    for (let start = 0; start < rows.length; start += 50) {
      await db.insert(chunks).values(rows.slice(start, start + 50));
    }
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return Response.json({ error: "This PDF has already been uploaded to your workspace." }, { status: 409 });
    }
    console.error(
      "Failed to save uploaded document chunks:",
      error instanceof Error ? { name: error.name, message: error.message } : "Unknown database error",
    );
    return Response.json({ error: "The document was processed but could not be saved. Please try again." }, { status: 500 });
  }

  return Response.json({ filename: file.name, chunkCount: rows.length });
}
