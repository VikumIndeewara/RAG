/**
 * Re-embeds every stored chunk with the processor's current embedding model.
 * Run after changing EMBEDDING_PROVIDER or EMBEDDING_MODEL, because vectors from
 * different models cannot be compared.
 *
 *   npx tsx scripts/reembed-chunks.mts          # dry run: counts only
 *   npx tsx scripts/reembed-chunks.mts --yes    # re-embed and write
 *
 * Reads DATABASE_URL, PDF_PROCESSOR_URL and PDF_PROCESSOR_TOKEN from .env.
 * All vectors are computed first, then written in a single transaction, so a
 * failure part-way leaves the database unchanged.
 */
import "dotenv/config";
import { neon } from "@neondatabase/serverless";

const BATCH_SIZE = 64;
const DIMENSIONS = 1024;
const TABLES = ["chunks", "chat_attachment_chunks"] as const;

const databaseUrl = process.env.DATABASE_URL;
const processorUrl = (process.env.PDF_PROCESSOR_URL ?? "http://localhost:8000").replace(/\/+$/, "");
const processorToken = process.env.PDF_PROCESSOR_TOKEN;
if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
if (!processorToken) throw new Error("PDF_PROCESSOR_TOKEN is not set.");

const write = process.argv.includes("--yes");
const sql = neon(databaseUrl);

async function embedBatch(texts: string[]): Promise<number[][]> {
  const response = await fetch(`${processorUrl}/embed-batch`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-processor-token": processorToken! },
    body: JSON.stringify({ texts }),
    signal: AbortSignal.timeout(180_000),
  });
  const payload = (await response.json().catch(() => null)) as { detail?: string; embeddings?: number[][] } | null;
  if (!response.ok) throw new Error(`Processor returned ${response.status}: ${payload?.detail ?? "unknown error"}`);
  const embeddings = payload?.embeddings;
  if (!embeddings || embeddings.length !== texts.length || !embeddings.every((v) => v.length === DIMENSIONS && v.every(Number.isFinite))) {
    throw new Error("Processor returned invalid embeddings.");
  }
  return embeddings;
}

const updates: ReturnType<typeof sql>[] = [];
for (const table of TABLES) {
  const rows = (await sql.query(`SELECT id, text FROM ${table} ORDER BY id`)) as { id: string; text: string }[];
  console.log(`${table}: ${rows.length} chunk(s)`);
  if (!write) continue;

  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const batch = rows.slice(start, start + BATCH_SIZE);
    const vectors = await embedBatch(batch.map((row) => row.text));
    batch.forEach((row, index) => {
      updates.push(sql.query(`UPDATE ${table} SET embedding = $1::vector WHERE id = $2`, [JSON.stringify(vectors[index]), row.id]));
    });
    console.log(`  embedded ${Math.min(start + BATCH_SIZE, rows.length)}/${rows.length}`);
  }
}

if (!write) {
  console.log("Dry run only. Re-run with --yes to re-embed and write.");
} else {
  await sql.transaction(updates);
  console.log(`Updated ${updates.length} chunk embedding(s).`);
}
