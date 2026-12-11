/**
 * Re-embeds every stored chunk with the processor's current embedding model.
 * Run after changing EMBEDDING_PROVIDER or EMBEDDING_MODEL, because vectors from
 * different models cannot be compared.
 *
 *   npx tsx scripts/reembed-chunks.mts          # dry run: counts only
 *   npx tsx scripts/reembed-chunks.mts --yes    # re-embed and write
 *
 * Reads DATABASE_URL, PDF_PROCESSOR_URL and PDF_PROCESSOR_TOKEN from .env.
 *
 * Before running: make sure no uploads, chat attachments or Drive imports are
 * in progress in any environment that shares this database, and that every
 * processor already uses the new model. Chunks written while this script runs
 * are not re-embedded.
 *
 * All vectors are computed first, then written in one session transaction (one
 * small statement per chunk), so a failure part-way leaves the database
 * unchanged and no single request grows with the number of chunks.
 */
import "dotenv/config";
import { Pool } from "@neondatabase/serverless";

const BATCH_SIZE = 64;
const DIMENSIONS = 1024;
const TABLES = ["chunks", "chat_attachment_chunks"] as const;

const databaseUrl = process.env.DATABASE_URL;
const processorUrl = (process.env.PDF_PROCESSOR_URL ?? "http://localhost:8000").replace(/\/+$/, "");
const processorToken = process.env.PDF_PROCESSOR_TOKEN;
if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
if (!processorToken) throw new Error("PDF_PROCESSOR_TOKEN is not set.");

const write = process.argv.includes("--yes");
const rollbackTest = process.argv.includes("--rollback-test");

async function embedBatch(texts: string[]): Promise<number[][]> {
  const response = await fetch(`${processorUrl}/embed-batch`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-processor-token": processorToken! },
    body: JSON.stringify({ texts }),
    signal: AbortSignal.timeout(180_000),
    redirect: "error", // never forward the token to a redirect target
  });
  const payload = (await response.json().catch(() => null)) as { detail?: string; embeddings?: number[][] } | null;
  if (!response.ok) throw new Error(`Processor returned ${response.status}: ${payload?.detail ?? "unknown error"}`);
  const embeddings = payload?.embeddings;
  if (!embeddings || embeddings.length !== texts.length || !embeddings.every((v) => v.length === DIMENSIONS && v.every(Number.isFinite))) {
    throw new Error("Processor returned invalid embeddings.");
  }
  return embeddings;
}

type Update = { table: (typeof TABLES)[number]; id: string; vector: string };

const pool = new Pool({ connectionString: databaseUrl });
try {
  const updates: Update[] = [];
  for (const table of TABLES) {
    const { rows } = await pool.query<{ id: string; text: string }>(`SELECT id, text FROM ${table} ORDER BY id`);
    console.log(`${table}: ${rows.length} chunk(s)`);
    if (rollbackTest) {
      // Rewrites existing vectors unchanged, then rolls back; checks the write path only.
      rows.forEach((row) => updates.push({ table, id: row.id, vector: "" }));
      continue;
    }
    if (!write) continue;

    for (let start = 0; start < rows.length; start += BATCH_SIZE) {
      const batch = rows.slice(start, start + BATCH_SIZE);
      const vectors = await embedBatch(batch.map((row) => row.text));
      batch.forEach((row, index) => updates.push({ table, id: row.id, vector: JSON.stringify(vectors[index]) }));
      console.log(`  embedded ${Math.min(start + BATCH_SIZE, rows.length)}/${rows.length}`);
    }
  }

  if (!write && !rollbackTest) {
    console.log("Dry run only. Re-run with --yes to re-embed and write.");
  } else {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let updated = 0;
      for (const update of updates) {
        const result = rollbackTest
          ? await client.query(`UPDATE ${update.table} SET embedding = embedding WHERE id = $1`, [update.id])
          : await client.query(`UPDATE ${update.table} SET embedding = $1::vector WHERE id = $2`, [update.vector, update.id]);
        updated += result.rowCount ?? 0;
      }
      await client.query(rollbackTest ? "ROLLBACK" : "COMMIT");
      console.log(rollbackTest ? `Rollback test OK: ${updated} row(s) touched, nothing written.` : `Updated ${updated} chunk embedding(s).`);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
} finally {
  await pool.end();
}
