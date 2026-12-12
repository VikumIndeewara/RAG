import { sql } from "drizzle-orm";
import { db } from "@/app/db/db";
import { serverEnv } from "@/data/serverenv";
import { checkProcessor } from "@/lib/processor/extraction";

/**
 * Public health check for uptime monitors. Reports the app and the always-on
 * PDF processor; add ?db=1 to also check the database.
 *
 * The database check is opt-in: Neon suspends idle databases to save the free
 * tier's compute hours, and a monitor pinging it every few minutes would keep
 * it awake around the clock.
 */
export async function GET(request: Request) {
  const checkDatabase = new URL(request.url).searchParams.get("db") === "1";
  const started = Date.now();
  const [processor, database] = await Promise.all([
    checkProcessor(serverEnv.PDF_PROCESSOR_URL),
    checkDatabase
      ? db.execute(sql`SELECT 1`).then(() => ({ ok: true }), () => ({ ok: false }))
      : Promise.resolve(null),
  ]);
  const processorOk = processor.online && processor.extractor !== null;
  const healthy = processorOk && (database?.ok ?? true);

  return Response.json({
    status: healthy ? "ok" : "degraded",
    app: "ok",
    processor: processorOk ? "ok" : "down",
    ...(database ? { database: database.ok ? "ok" : "down" } : {}),
    checkedInMs: Date.now() - started,
  }, {
    status: healthy ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
