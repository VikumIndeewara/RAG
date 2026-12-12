import { randomUUID } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/app/db/db";
import { chatAttachmentChunks, chatAttachments } from "@/app/db/schemas/chat-attachment-schema";
import { conversations } from "@/app/db/schemas/conversation-schema";
import { auth } from "@/lib/auth/auth";
import { getProcessorChunks } from "@/app/api/upload/upload-validation";
import { runPdfProcessor, type PdfProcessorRun } from "@/lib/processor/extraction";
import { checkRateLimit, rateLimitResponse } from "@/lib/rateLimit/rate-limit";
import { reportError } from "@/lib/observability/report-error";

export const maxDuration = 240;

const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "image/gif": [".gif"],
};

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to attach files to chat." }, { status: 401 });

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "Choose a PDF file to attach." }, { status: 400 });
  const extension = file.name.toLowerCase().slice(file.name.lastIndexOf("."));
  const isPdf = extension === ".pdf" && file.type === "application/pdf";
  const isImage = Boolean(IMAGE_TYPES[file.type]?.includes(extension));
  if (!isPdf && !isImage) {
    return Response.json({ error: "Attach a PDF or a JPEG, PNG, WebP, or GIF image." }, { status: 400 });
  }
  if (file.size >= MAX_ATTACHMENT_SIZE) {
    return Response.json({ error: "Chat PDFs must be smaller than 5 MB." }, { status: 413 });
  }
  const conversationId = formData?.get("conversationId");
  if (conversationId !== null && typeof conversationId !== "string") {
    return Response.json({ error: "Choose a valid conversation." }, { status: 400 });
  }
  if (typeof conversationId === "string") {
    const [ownedConversation] = await db.select({ id: conversations.id }).from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, session.user.id))).limit(1);
    if (!ownedConversation) return Response.json({ error: "Conversation not found." }, { status: 404 });
    const [attachmentCount] = await db.select({ value: count() }).from(chatAttachments)
      .where(and(eq(chatAttachments.userId, session.user.id), eq(chatAttachments.conversationId, conversationId)));
    if (attachmentCount.value >= 5) return Response.json({ error: "A conversation can use up to five attached PDFs." }, { status: 400 });
  }

  const fileBytes = Buffer.from(await file.arrayBuffer());
  if (isImage) {
    if (!hasImageSignature(fileBytes, file.type)) return Response.json({ error: "This image file is invalid or does not match its file type." }, { status: 400 });
    const attachmentId = randomUUID();
    try {
      await db.insert(chatAttachments).values({
        id: attachmentId,
        userId: session.user.id,
        conversationId: typeof conversationId === "string" ? conversationId : null,
        filename: file.name,
        mimeType: file.type,
        imageData: fileBytes,
      });
    } catch (error) {
      console.error("Failed to save chat image attachment:", error instanceof Error ? { name: error.name, message: error.message } : "Unknown database error");
      return Response.json({ error: "The image could not be saved. Please try again." }, { status: 500 });
    }
    return Response.json({ attachment: { id: attachmentId, conversationId: typeof conversationId === "string" ? conversationId : null, filename: file.name, chunkCount: 0, mimeType: file.type, kind: "image" } });
  }
  if (!fileBytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    return Response.json({ error: "This file is not a valid PDF." }, { status: 400 });
  }

  // Images aren't processed, so only PDF attachments count towards the upload limit.
  const rateLimit = await checkRateLimit("upload", session.user.id, request.headers);
  if (!rateLimit.allowed) return rateLimitResponse(rateLimit.retryAfterSeconds, "You've reached the PDF upload limit.");

  let processorRun: PdfProcessorRun;
  try {
    processorRun = await runPdfProcessor("/process-pdf", file, file.name);
  } catch (error) {
    reportError(error, { area: "chat-attachment", step: "processor" });
    return Response.json({ error: "The PDF processing service is unavailable. Please try again shortly." }, { status: 502 });
  }

  const { response: processorResponse, payload: processedPayload, method: extractionMethod } = processorRun;
  if (!processorResponse.ok) {
    const detail = typeof processedPayload === "object" && processedPayload !== null && "detail" in processedPayload && typeof processedPayload.detail === "string"
      ? processedPayload.detail
      : "The PDF could not be processed.";
    return Response.json({ error: detail }, { status: processorResponse.status });
  }
  const processed = getProcessorChunks(processedPayload);
  if ("error" in processed) return Response.json({ error: processed.error }, { status: 502 });

  const attachmentId = randomUUID();
  const rows = processed.chunks.map((chunk, index) => {
    const pages = chunk.pageNumbers?.filter((page) => page > 0).sort((a, b) => a - b) ?? [];
    return {
      id: randomUUID(),
      attachmentId,
      userId: session.user.id,
      chunkIndex: chunk.chunkIndex ?? index,
      pageStart: pages[0] ?? null,
      pageEnd: pages.at(-1) ?? null,
      headingPath: chunk.headings ?? [],
      embedding: chunk.embedding,
      text: chunk.content,
    };
  });

  try {
    await db.insert(chatAttachments).values({ id: attachmentId, userId: session.user.id, conversationId: typeof conversationId === "string" ? conversationId : null, filename: file.name, mimeType: file.type, extractionMethod });
    for (let start = 0; start < rows.length; start += 50) {
      await db.insert(chatAttachmentChunks).values(rows.slice(start, start + 50));
    }
  } catch (error) {
    await db.delete(chatAttachments).where(eq(chatAttachments.id, attachmentId)).catch(() => undefined);
    reportError(error, { area: "chat-attachment", step: "save" });
    return Response.json({ error: "The PDF was processed but could not be saved. Please try again." }, { status: 500 });
  }

  return Response.json({ attachment: { id: attachmentId, conversationId: typeof conversationId === "string" ? conversationId : null, filename: file.name, chunkCount: rows.length, mimeType: file.type, kind: "pdf", extractionMethod } });
}

function hasImageSignature(bytes: Buffer, mimeType: string) {
  if (mimeType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mimeType === "image/gif") return bytes.subarray(0, 6).toString("ascii").match(/^GIF8[79]a$/) !== null;
  if (mimeType === "image/webp") return bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  return false;
}

export async function DELETE(request: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to manage chat attachments." }, { status: 401 });
  const attachmentId = new URL(request.url).searchParams.get("id");
  if (!attachmentId) return Response.json({ error: "Choose an attachment to remove." }, { status: 400 });

  await db.delete(chatAttachments).where(and(eq(chatAttachments.id, attachmentId), eq(chatAttachments.userId, session.user.id)));
  return Response.json({ ok: true });
}
