import { sql } from "drizzle-orm";
import { db } from "@/app/db/db";

export type OwnedPdfMetadata = {
  documentId: string;
  filename: string;
  byteLength: number | null;
  createdAt: Date;
};

type PdfMetadataRow = {
  document_id: string;
  original_filename: string;
  byte_length: number | string | null;
  created_at: Date | string;
};

/** Storage boundary for private PDF reads; the database backend can later be replaced by object storage. */
export async function getOwnedPdfMetadata(documentId: string, userId: string): Promise<OwnedPdfMetadata | null> {
  const result = await db.execute(sql`
    SELECT id AS document_id,
           original_filename,
           octet_length(source_data) AS byte_length,
           created_at
    FROM documents
    WHERE id = ${documentId} AND (user_id = ${userId} OR user_id IS NULL)
    LIMIT 1
  `);
  const [row] = result.rows as PdfMetadataRow[];
  if (!row) return null;

  return {
    documentId: row.document_id,
    filename: row.original_filename,
    byteLength: row.byte_length === null ? null : Number(row.byte_length),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/** Reads only the requested byte interval from Postgres, then decodes the returned base64 segment. */
export async function getOwnedPdfRange(
  documentId: string,
  userId: string,
  start: number,
  length: number,
): Promise<Buffer | null> {
  if (length <= 0) return Buffer.alloc(0);

  const result = await db.execute(sql`
    SELECT encode(substring(source_data FROM ${start + 1} FOR ${length}), 'base64') AS encoded_range
    FROM documents
    WHERE id = ${documentId} AND (user_id = ${userId} OR user_id IS NULL) AND source_data IS NOT NULL
    LIMIT 1
  `);
  const [row] = result.rows as { encoded_range: string | null }[];
  return row?.encoded_range ? Buffer.from(row.encoded_range, "base64") : null;
}
