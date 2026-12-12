import { sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { embedText } from "./embedding";
import { isExtractionMethod, type ExtractionMethod } from "@/lib/processor/extraction-methods";

// gemini-embedding-001 scores even unrelated text around 0.5. The RAG eval
// (npm run eval:rag) found off-topic questions peaking at 0.56 and correct
// sources starting at 0.69, so 0.60 rejects the former without losing the latter.
export const DEFAULT_RELEVANCE_THRESHOLD = 0.60;
const CANDIDATE_LIMIT = 100;
const DEFAULT_RESULT_LIMIT = 15;

export type RetrievedChunk = {
  id: string;
  text: string;
  semanticScore: number;
  lexicalScore: number;
  relevanceScore: number;
  source: {
    documentId: string;
    title: string;
    filename: string;
    sourceUrl: string | null;
    hasSourceFile: boolean;
    chunkIndex: number | null;
    pageStart: number | null;
    pageEnd: number | null;
    headingPath: string[];
    /** Library that extracted the document's text, if known. */
    extractionMethod: ExtractionMethod | null;
  };
};

type SearchRow = {
  id: string;
  text: string;
  semantic_score: number | string;
  lexical_score: number | string;
  relevance_score: number | string;
  document_id: string;
  title: string;
  original_filename: string;
  source_url: string | null;
  has_source_file: boolean;
  start_position: number | null;
  page_start: number | null;
  page_end: number | null;
  heading_path: string[] | null;
  extraction_method: string | null;
};

export type SearchOptions = {
  userId: string;
  query: string;
  limit?: number;
  relevanceThreshold?: number;
};

/** Embed a query and retrieve the signed-in user's and shared chunks that clear the semantic cutoff. */
export async function searchRelevantChunks({
  userId,
  query,
  limit = DEFAULT_RESULT_LIMIT,
  relevanceThreshold = DEFAULT_RELEVANCE_THRESHOLD,
}: SearchOptions): Promise<RetrievedChunk[]> {
  const normalizedQuery = query.trim().replace(/\s+/g, " ");
  if (!normalizedQuery) return [];
  const embedding = await embedText(normalizedQuery);
  const vectorLiteral = `[${embedding.join(",")}]`;
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 50));
  const threshold = Math.max(0, Math.min(relevanceThreshold, 1));

  const result = await db.execute(sql`
    WITH query_data AS (
      SELECT ${vectorLiteral}::vector AS embedding,
             plainto_tsquery('english', ${normalizedQuery}) AS keywords
    ),
    vector_candidates AS (
      SELECT c.id
      FROM chunks c CROSS JOIN query_data q
      WHERE (c.user_id = ${userId} OR c.user_id IS NULL) AND c.document_id IS NOT NULL
      ORDER BY c.embedding <=> q.embedding
      LIMIT ${CANDIDATE_LIMIT}
    ),
    keyword_candidates AS (
      SELECT c.id
      FROM chunks c CROSS JOIN query_data q
      WHERE (c.user_id = ${userId} OR c.user_id IS NULL)
        AND c.document_id IS NOT NULL
        AND to_tsvector('english', c.text) @@ q.keywords
      ORDER BY ts_rank_cd(to_tsvector('english', c.text), q.keywords) DESC
      LIMIT ${CANDIDATE_LIMIT}
    ),
    candidate_ids AS (
      SELECT id FROM vector_candidates
      UNION
      SELECT id FROM keyword_candidates
    ),
    scored AS (
      SELECT c.id,
             c.text,
             greatest(0, least(1, 1 - (c.embedding <=> q.embedding))) AS semantic_score,
             ts_rank_cd(to_tsvector('english', c.text), q.keywords) AS lexical_score,
             d.id AS document_id,
             d.title,
             d.original_filename,
             d.source_url,
             (d.source_data IS NOT NULL) AS has_source_file,
             c.start_position,
             c.page_start,
             c.page_end,
             c.heading_path,
             d.extraction_method
      FROM candidate_ids ids
      JOIN chunks c ON c.id = ids.id
      JOIN documents d ON d.id = c.document_id AND d.status = 'indexed'
        AND (d.user_id = ${userId} OR d.user_id IS NULL)
      CROSS JOIN query_data q
      WHERE (c.user_id = ${userId} OR c.user_id IS NULL)
    ),
    normalized AS (
      SELECT *, max(lexical_score) OVER () AS max_lexical_score
      FROM scored
    )
    SELECT id, text, semantic_score, lexical_score,
           (0.8 * semantic_score + 0.2 * CASE
             WHEN max_lexical_score > 0 THEN lexical_score / max_lexical_score
             ELSE 0
           END) AS relevance_score,
           document_id, title, original_filename, source_url, has_source_file,
           page_start, page_end, heading_path, extraction_method
    FROM normalized
    WHERE semantic_score >= ${threshold}
    ORDER BY relevance_score DESC, semantic_score DESC, id
    LIMIT ${safeLimit}
  `);

  return (result.rows as SearchRow[]).map((row) => ({
    id: row.id,
    text: row.text,
    semanticScore: Number(row.semantic_score),
    lexicalScore: Number(row.lexical_score),
    relevanceScore: Number(row.relevance_score),
    source: {
      documentId: row.document_id,
      title: row.title,
      filename: row.original_filename,
      sourceUrl: row.source_url,
      hasSourceFile: row.has_source_file,
      chunkIndex: row.start_position,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      headingPath: row.heading_path ?? [],
      extractionMethod: isExtractionMethod(row.extraction_method) ? row.extraction_method : null,
    },
  }));
}
