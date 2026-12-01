const MAX_FILE_SIZE = 20 * 1024 * 1024;
const EMBEDDING_DIMENSIONS = 1024;

type UploadIssue = { error: string; status: 400 | 413 };

export function getUploadFileIssue(file: File | null): UploadIssue | null {
  if (!file) return { error: "Choose a PDF file to upload.", status: 400 };
  if (!file.name.toLowerCase().endsWith(".pdf") || file.type !== "application/pdf") {
    return { error: "Only PDF files are supported.", status: 400 };
  }
  if (file.size > MAX_FILE_SIZE) {
    return { error: "Files must be 20 MB or smaller.", status: 413 };
  }
  return null;
}

type ProcessedChunk = { content: string; embedding: number[] };

export function getProcessorChunks(
  result: unknown,
): { chunks: ProcessedChunk[] } | { error: string } {
  if (
    typeof result !== "object" || result === null || !("chunks" in result) ||
    !Array.isArray(result.chunks) || result.chunks.length === 0
  ) {
    return { error: "The processor returned no document chunks." };
  }

  const chunks: ProcessedChunk[] = [];
  for (const item of result.chunks) {
    if (
      typeof item !== "object" || item === null ||
      !("content" in item) || typeof item.content !== "string" ||
      !("embedding" in item) || !Array.isArray(item.embedding) ||
      item.embedding.length !== EMBEDDING_DIMENSIONS ||
      !item.embedding.every(Number.isFinite)
    ) {
      return { error: "The processor returned an invalid embedding." };
    }
    chunks.push({ content: item.content, embedding: item.embedding as number[] });
  }
  return { chunks };
}
