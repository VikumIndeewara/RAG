const PROCESSOR_URL = process.env.PDF_PROCESSOR_URL ?? "http://localhost:8000";
export const EMBEDDING_DIMENSIONS = 1024;

export async function embedText(text: string): Promise<number[]> {
  const response = await fetch(`${PROCESSOR_URL}/embed`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });

  if (!response.ok) {
    throw new Error("The embedding service could not process the query.");
  }

  const payload: unknown = await response.json().catch(() => null);
  if (
    typeof payload !== "object" || payload === null || !("embedding" in payload) ||
    !Array.isArray(payload.embedding) || payload.embedding.length !== EMBEDDING_DIMENSIONS ||
    !payload.embedding.every((value) => typeof value === "number" && Number.isFinite(value))
  ) {
    throw new Error("The embedding service returned an invalid query vector.");
  }

  return payload.embedding as number[];
}
