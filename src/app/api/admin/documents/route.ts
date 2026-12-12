import { sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { adminRequiredResponse, isAdminRequest } from "@/lib/auth/admin-request";
import { isExtractionMethod } from "@/lib/processor/extraction-methods";

type DocumentRow = {
  id: string;
  title: string;
  original_filename: string;
  user_id: string | null;
  owner_name: string | null;
  owner_email: string | null;
  status: string;
  page_count: number | null;
  extraction_method: string | null;
  bytes: number | string | null;
  chunk_count: number;
  created_at: string | Date;
  excerpt: string | null;
  topics: string[] | null;
};

/** A short, free description built from the document's own text: its section headings and opening. */
function describe(topics: string[] | null, excerpt: string | null) {
  const cleanTopics = (topics ?? []).map((topic) => topic.trim()).filter((topic) => topic.length > 1).slice(0, 5);
  const cleanExcerpt = (excerpt ?? "")
    .replace(/<!--.*?-->/g, " ")
    .replace(/[#*_`>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const opening = cleanExcerpt.length > 180 ? `${cleanExcerpt.slice(0, 180).replace(/\s+\S*$/, "")}…` : cleanExcerpt;
  return { topics: cleanTopics, opening: opening || null };
}

/** Every document, shared ones first, then grouped by owner, newest first. */
export async function GET() {
  if (!await isAdminRequest()) return adminRequiredResponse();

  const result = await db.execute(sql`
    SELECT d.id, d.title, d.original_filename, d.user_id, u.name AS owner_name, u.email AS owner_email,
           d.status, d.page_count, d.extraction_method, octet_length(d.source_data) AS bytes, d.created_at,
           (SELECT count(*) FROM chunks c WHERE c.document_id = d.id)::int AS chunk_count,
           (SELECT c.text FROM chunks c WHERE c.document_id = d.id ORDER BY c.start_position NULLS LAST, c.id LIMIT 1) AS excerpt,
           (SELECT array_agg(t.topic) FROM (
              SELECT c.heading_path[array_length(c.heading_path, 1)] AS topic, min(c.start_position) AS first_position
              FROM chunks c
              WHERE c.document_id = d.id AND array_length(c.heading_path, 1) > 0
              GROUP BY 1 ORDER BY first_position NULLS LAST LIMIT 8
           ) t) AS topics
    FROM documents d
    LEFT JOIN "user" u ON u.id = d.user_id
    ORDER BY d.user_id IS NOT NULL, u.name NULLS FIRST, d.created_at DESC
  `);

  const documents = (result.rows as DocumentRow[]).map((row) => ({
    id: row.id,
    title: row.title,
    filename: row.original_filename,
    owner: row.user_id ? { id: row.user_id, name: row.owner_name ?? "Unknown user", email: row.owner_email } : null,
    status: row.status,
    pageCount: row.page_count,
    extractionMethod: isExtractionMethod(row.extraction_method) ? row.extraction_method : null,
    bytes: row.bytes === null ? null : Number(row.bytes),
    chunkCount: row.chunk_count,
    createdAt: new Date(row.created_at).toISOString(),
    description: describe(row.topics, row.excerpt),
  }));
  return Response.json({ documents }, { headers: { "Cache-Control": "private, no-store" } });
}
