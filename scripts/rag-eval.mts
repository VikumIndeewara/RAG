/**
 * Retrieval evaluation: runs every question in evals/rag-cases.json through the
 * app's real search (embeddings from the PDF processor, hybrid vector +
 * keyword ranking, the 0.40 relevance cutoff) and checks where the expected
 * document appears.
 *
 *   npm run eval:rag                 # against DATABASE_URL and PDF_PROCESSOR_URL
 *   npm run eval:rag -- --min-hit5 0.8 --json evals/last-run.json
 *   npm run eval:rag -- --threshold 0.6   # try a different relevance cutoff
 *
 * Metrics, per question and overall:
 *   hit@1 / hit@3 / hit@5  an expected document is in the top 1 / 3 / 5 chunks
 *   MRR                    mean of 1/rank of the first expected chunk (0 if missing)
 *   found                  an expected document clears the relevance cutoff at all
 *   rejected               off-topic questions (expectNoResults) return nothing
 *                          above the cutoff, so the app says "no relevant material"
 *
 * Personal documents are searched as their owner; shared ones as an anonymous
 * user. Read-only: nothing is written to the database. Each question costs one
 * embedding call.
 */
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";

type EvalCase = { id: string; question: string; expectedDocuments?: string[]; expectNoResults?: boolean };
type CaseResult = { id: string; question: string; rank: number | null; expectedScore: number | null; topDocuments: string[]; topScore: number | null };
type NegativeResult = { id: string; question: string; rejected: boolean; topDocuments: string[]; topScore: number | null };

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
/** A number in [0, 1] if the flag is present; exits on a missing or invalid value. */
function fractionFlag(name: string): number | undefined {
  if (!args.includes(name)) return undefined;
  const raw = flag(name);
  // Number("") is 0, so an empty or blank value must be rejected explicitly.
  const value = raw === undefined || raw.startsWith("--") || raw.trim() === "" ? NaN : Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    console.error(`${name} needs a number between 0 and 1, e.g. ${name} 0.8`);
    process.exit(2);
  }
  return value;
}
const minHit5 = fractionFlag("--min-hit5") ?? null;
const threshold = fractionFlag("--threshold");
const jsonOut = flag("--json");
const RESULT_LIMIT = 15;

const { cases } = JSON.parse(readFileSync("evals/rag-cases.json", "utf8")) as { cases: EvalCase[] };
const { db } = await import("@/app/db/db");
const { sql } = await import("drizzle-orm");
const { searchRelevantChunks } = await import("@/lib/retrieval/search");

// Owner of each expected document, so personal documents are searched as their owner.
const ownerRows = (await db.execute(sql`SELECT DISTINCT title, user_id FROM documents WHERE status = 'indexed'`)).rows as { title: string; user_id: string | null }[];
const ownersByTitle = new Map<string, Set<string | null>>();
for (const row of ownerRows) ownersByTitle.set(row.title, (ownersByTitle.get(row.title) ?? new Set()).add(row.user_id));

const results: CaseResult[] = [];
const negatives: NegativeResult[] = [];
const skipped: string[] = [];
// Off-topic questions are asked as every document owner, so personal documents count too.
const allOwners = [...new Set(ownerRows.map((row) => row.user_id ?? "rag-eval-anonymous"))];
for (const evalCase of cases) {
  if (evalCase.expectNoResults) {
    const found = (await Promise.all(allOwners.map((userId) => searchRelevantChunks({ userId, query: evalCase.question, limit: 3, relevanceThreshold: threshold })))).flat()
      .sort((a, b) => b.semanticScore - a.semanticScore);
    negatives.push({
      id: evalCase.id,
      question: evalCase.question,
      rejected: found.length === 0,
      topDocuments: found.slice(0, 3).map((chunk) => chunk.source.title),
      topScore: found[0]?.semanticScore ?? null,
    });
    continue;
  }
  const expectedDocuments = evalCase.expectedDocuments ?? [];
  const owners = expectedDocuments.flatMap((title) => [...(ownersByTitle.get(title) ?? [])]);
  if (!owners.length) {
    console.warn(`! ${evalCase.id}: none of ${expectedDocuments.join(", ")} is indexed in this database; skipped`);
    skipped.push(evalCase.id);
    continue;
  }
  const userId = owners.find((owner) => owner !== null) ?? "rag-eval-anonymous";
  const chunks = await searchRelevantChunks({ userId, query: evalCase.question, limit: RESULT_LIMIT, relevanceThreshold: threshold });
  const index = chunks.findIndex((chunk) => expectedDocuments.includes(chunk.source.title));
  results.push({
    id: evalCase.id,
    question: evalCase.question,
    rank: index >= 0 ? index + 1 : null,
    expectedScore: index >= 0 ? chunks[index].semanticScore : null,
    topDocuments: chunks.slice(0, 3).map((chunk) => chunk.source.title),
    topScore: chunks[0]?.semanticScore ?? null,
  });
}

const share = (predicate: (r: CaseResult) => boolean) => results.filter(predicate).length / (results.length || 1);
const summary = {
  cases: results.length,
  hitAt1: share((r) => r.rank !== null && r.rank <= 1),
  hitAt3: share((r) => r.rank !== null && r.rank <= 3),
  hitAt5: share((r) => r.rank !== null && r.rank <= 5),
  found: share((r) => r.rank !== null),
  mrr: results.reduce((sum, r) => sum + (r.rank ? 1 / r.rank : 0), 0) / (results.length || 1),
  offTopicCases: negatives.length,
  rejected: negatives.filter((n) => n.rejected).length / (negatives.length || 1),
};

const pct = (value: number) => `${Math.round(value * 100)}%`;
console.log("\nRAG retrieval eval\n");
for (const r of results) {
  const mark = r.rank === null ? "✗" : r.rank <= 3 ? "✓" : "~";
  console.log(`${mark} ${r.rank === null ? "not found" : `rank ${r.rank}`.padEnd(9)}  ${r.id.padEnd(26)} top: ${r.topDocuments[0] ?? "(no results above cutoff)"}${r.topScore !== null ? ` (${r.topScore.toFixed(2)})` : ""}`);
}
for (const n of negatives) {
  console.log(`${n.rejected ? "✓" : "✗"} ${n.rejected ? "rejected " : "matched  "}  ${n.id.padEnd(26)} ${n.rejected ? "no results above cutoff" : `wrongly matched: ${n.topDocuments[0]} (${n.topScore?.toFixed(2)})`}`);
}
console.log(`\n${summary.cases} questions · hit@1 ${pct(summary.hitAt1)} · hit@3 ${pct(summary.hitAt3)} · hit@5 ${pct(summary.hitAt5)} · found ${pct(summary.found)} · MRR ${summary.mrr.toFixed(2)}`);
console.log(`${summary.offTopicCases} off-topic questions · rejected ${pct(summary.rejected)}`);

// Where a cutoff could go: above every off-topic score, below every correct-source score.
const expectedScores = results.map((r) => r.expectedScore).filter((v): v is number => v !== null);
const offTopicScores = negatives.map((n) => n.topScore).filter((v): v is number => v !== null);
if (expectedScores.length && offTopicScores.length) {
  console.log(`cutoff ${threshold ?? "default"} · lowest correct-source score ${Math.min(...expectedScores).toFixed(2)} · highest off-topic score ${Math.max(...offTopicScores).toFixed(2)}`);
}

if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ ranAt: new Date().toISOString(), summary, results, offTopic: negatives }, null, 2));
// A gated run must cover the whole set; skipped cases would inflate the score.
if (minHit5 !== null && skipped.length) {
  console.error(`
${skipped.length} case(s) couldn't run because their documents aren't indexed here: ${skipped.join(", ")}`);
  process.exitCode = 1;
}
if (minHit5 !== null && summary.hitAt5 < minHit5) {
  console.error(`\nhit@5 ${pct(summary.hitAt5)} is below the required ${pct(minHit5)}`);
  process.exitCode = 1;
}
