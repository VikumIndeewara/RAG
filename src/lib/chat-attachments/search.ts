import { sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { embedText } from "@/lib/retrieval/embedding";
import { isExtractionMethod, type ExtractionMethod } from "@/lib/processor/extraction-methods";

export type ChatAttachmentPassage = {
  id: string;
  attachmentId: string;
  filename: string;
  text: string;
  chunkIndex: number;
  pageStart: number | null;
  pageEnd: number | null;
  similarity: number;
  extractionMethod: ExtractionMethod | null;
};

type AttachmentSearchRow = {
  id: string;
  attachment_id: string;
  filename: string;
  text: string;
  chunk_index: number;
  page_start: number | null;
  page_end: number | null;
  similarity: number | string;
  extraction_method: string | null;
};

/** Search only the signed-in user's explicitly selected chat attachments. */
export async function searchChatAttachmentChunks({
  userId,
  attachmentIds,
  query,
  limit = 12,
}: {
  userId: string;
  attachmentIds: string[];
  query: string;
  limit?: number;
}): Promise<ChatAttachmentPassage[]> {
  const safeIds = Array.from(new Set(attachmentIds.filter((id) => typeof id === "string" && id.length <= 200)));
  const normalizedQuery = query.trim().replace(/\s+/g, " ");
  if (!safeIds.length || !normalizedQuery) return [];

  const embedding = await embedText(normalizedQuery);
  const vectorLiteral = `[${embedding.join(",")}]`;
  const idParameters = sql.join(safeIds.map((id) => sql`${id}`), sql`, `);
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 12));
  const result = await db.execute(sql`
    WITH query_data AS (SELECT ${vectorLiteral}::vector AS embedding),
    ranked AS (
      SELECT c.id, c.attachment_id, a.filename, a.extraction_method, c.text, c.chunk_index,
             c.page_start, c.page_end, c.embedding <=> q.embedding AS distance,
             row_number() OVER (PARTITION BY c.attachment_id ORDER BY c.embedding <=> q.embedding, c.id) AS attachment_rank
      FROM chat_attachment_chunks c
      JOIN chat_attachments a ON a.id = c.attachment_id AND a.user_id = ${userId}
      CROSS JOIN query_data q
      WHERE c.user_id = ${userId} AND c.attachment_id IN (${idParameters})
    )
    SELECT id, attachment_id, filename, extraction_method, text, chunk_index, page_start, page_end,
           greatest(0, least(1, 1 - distance)) AS similarity
    FROM ranked
    WHERE attachment_rank <= 4
    ORDER BY distance, id
    LIMIT ${safeLimit}
  `);

  return (result.rows as AttachmentSearchRow[]).map((row) => ({
    id: row.id,
    attachmentId: row.attachment_id,
    filename: row.filename,
    text: row.text,
    chunkIndex: row.chunk_index,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    similarity: Number(row.similarity),
    extractionMethod: isExtractionMethod(row.extraction_method) ? row.extraction_method : null,
  }));
}

export function formatChatAttachmentContext(passages: ChatAttachmentPassage[]) {
  return passages.map((passage, index) => {
    const page = passage.pageStart
      ? `page ${passage.pageStart}${passage.pageEnd && passage.pageEnd !== passage.pageStart ? `-${passage.pageEnd}` : ""}`
      : `chunk ${passage.chunkIndex + 1}`;
    return `[A${index + 1}] ${passage.filename} (${page})\n${passage.text}`;
  }).join("\n\n---\n\n");
}
