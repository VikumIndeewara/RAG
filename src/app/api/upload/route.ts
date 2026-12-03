import { createHash, randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { db } from "@/app/db/db";
import { chunks } from "@/app/db/chunk-schema";
import { documents } from "@/app/db/document-schema";
import { getProcessorChunks, getUploadFileIssue } from "./upload-validation";

const PDF_PROCESSOR_URL = process.env.PDF_PROCESSOR_URL ?? "http://localhost:8000";

function duplicateResponse(filename: string, type: "file" | "text") {
  return Response.json({
    filename,
    duplicate: true,
    duplicateType: type,
    chunkCount: 0,
  });
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown database error";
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

  const fileBytes = Buffer.from(await file.arrayBuffer());
  const fileHash = createHash("sha256").update(fileBytes).digest("hex");

  let documentId: string;
  let existing = await db.select().from(documents).where(eq(documents.fileHash, fileHash)).limit(1);
  if (existing[0]?.status === "complete") {
    return duplicateResponse(file.name, "file");
  }
  if (existing[0]?.status === "duplicate" && existing[0].duplicateOf) {
    const canonical = await db.select().from(documents)
      .where(eq(documents.id, existing[0].duplicateOf)).limit(1);
    if (canonical[0]?.status === "complete") return duplicateResponse(file.name, "file");
    if (canonical[0]?.status === "processing") {
      return Response.json(
        { error: "This PDF is already being processed. Please wait and try again." },
        { status: 409 },
      );
    }
  }
  const claimIsStale = existing[0]?.updatedAt
    ? Date.now() - existing[0].updatedAt.getTime() > 5 * 60 * 1000
    : false;
  if (existing[0]?.status === "processing" && !claimIsStale) {
    return Response.json(
      { error: "This PDF is already being processed. Please wait and try again." },
      { status: 409 },
    );
  }

  if (existing[0]) {
    documentId = existing[0].id;
    await db.update(documents).set({
      status: "processing",
      extractedTextHash: null,
      duplicateOf: null,
      updatedAt: new Date(),
    })
      .where(eq(documents.id, documentId));
  } else {
    documentId = randomUUID();
    const claimed = await db.insert(documents).values({
      id: documentId,
      filename: file.name,
      fileHash,
      status: "processing",
    }).onConflictDoNothing().returning({ id: documents.id });

    if (claimed.length === 0) {
      existing = await db.select().from(documents).where(eq(documents.fileHash, fileHash)).limit(1);
      if (existing[0]?.status === "complete" || existing[0]?.status === "duplicate") {
        return duplicateResponse(file.name, "file");
      }
      return Response.json(
        { error: "This PDF is already being processed. Please wait and try again." },
        { status: 409 },
      );
    }
  }

  const markFailed = async () => {
    await db.update(documents).set({
      status: "failed",
      extractedTextHash: null,
      updatedAt: new Date(),
    })
      .where(eq(documents.id, documentId));
  };

  try {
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
      await markFailed();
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
      await markFailed();
      return Response.json({ error: detail }, { status: response.status });
    }

    const processed = getProcessorChunks(result);
    if ("error" in processed) {
      await markFailed();
      return Response.json({ error: processed.error }, { status: 502 });
    }

    const extractedText = processed.chunks
      .map((chunk) => chunk.content)
      .join("\n")
      .replace(/\r\n?/g, "\n")
      .normalize("NFC")
      .trim();
    const extractedTextHash = createHash("sha256").update(extractedText, "utf8").digest("hex");

    const matchingText = await db.select().from(documents).where(
      and(eq(documents.extractedTextHash, extractedTextHash), ne(documents.id, documentId)),
    ).limit(1);
    if (matchingText[0]) {
      await db.update(documents).set({
        extractedTextHash: null,
        status: "duplicate",
        duplicateOf: matchingText[0].id,
        updatedAt: new Date(),
      }).where(eq(documents.id, documentId));
      return duplicateResponse(file.name, "text");
    }

    try {
      await db.update(documents).set({
        extractedTextHash,
        status: "processing",
        duplicateOf: null,
        updatedAt: new Date(),
      }).where(eq(documents.id, documentId));
    } catch {
      const winner = await db.select().from(documents).where(
        and(eq(documents.extractedTextHash, extractedTextHash), ne(documents.id, documentId)),
      ).limit(1);
      if (winner[0]) {
        await db.update(documents).set({
          extractedTextHash: null,
          status: "duplicate",
          duplicateOf: winner[0].id,
          updatedAt: new Date(),
        }).where(eq(documents.id, documentId));
        return duplicateResponse(file.name, "text");
      }
      throw new Error("Could not reserve the extracted text fingerprint.");
    }

    // A previous failed attempt may have inserted some batches. Remove those rows before retrying.
    await db.delete(chunks).where(eq(chunks.documentId, documentId));

    const rows = processed.chunks.map((item, index) => ({
      id: randomUUID(),
      documentId,
      startPosition: index,
      embedding: item.embedding,
      text: item.content,
    }));

    for (let start = 0; start < rows.length; start += 50) {
      await db.insert(chunks).values(rows.slice(start, start + 50));
    }

    await db.update(documents).set({ status: "complete", updatedAt: new Date() })
      .where(eq(documents.id, documentId));
    return Response.json({ filename: file.name, chunkCount: rows.length });
  } catch (error) {
    try {
      await markFailed();
    } catch (statusError) {
      console.error("Failed to mark document processing as failed:", getErrorMessage(statusError));
    }
    console.error("Failed to save uploaded document chunks:", getErrorMessage(error));
    return Response.json({ error: "The document was processed but could not be saved. Please try again." }, { status: 500 });
  }
}
