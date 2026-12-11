/** PDF extraction methods and their user-facing descriptions. Safe to import in client components. */

export const EXTRACTION_METHODS = ["docling", "pypdf"] as const;
export type ExtractionMethod = (typeof EXTRACTION_METHODS)[number];

export function isExtractionMethod(value: unknown): value is ExtractionMethod {
  return typeof value === "string" && (EXTRACTION_METHODS as readonly string[]).includes(value);
}

export const EXTRACTION_METHOD_INFO: Record<ExtractionMethod, { label: string; summary: string; description: string }> = {
  docling: {
    label: "Docling",
    summary: "Layout-aware extraction",
    description:
      "Reads each page's layout with AI models. It keeps headings, tables and reading order, and uses OCR for scanned pages.",
  },
  pypdf: {
    label: "pypdf",
    summary: "Plain text extraction",
    description:
      "Reads the PDF's built-in text page by page. It is fast and lightweight, but has no OCR and flattens tables and columns.",
  },
};

/** Which extractor read the files behind an answer, grouped by method. */
export type ExtractionSummary = { method: ExtractionMethod; files: string[] }[];

export function summarizeExtraction(sources: { name: string; method: ExtractionMethod | null }[]): ExtractionSummary {
  return EXTRACTION_METHODS.flatMap((method) => {
    const files = Array.from(new Set(sources.filter((source) => source.method === method).map((source) => source.name)));
    return files.length ? [{ method, files }] : [];
  });
}

export function isExtractionSummary(value: unknown): value is ExtractionSummary {
  return Array.isArray(value) && value.every((item) =>
    typeof item === "object" && item !== null && isExtractionMethod(item.method) &&
    Array.isArray(item.files) && item.files.every((file: unknown) => typeof file === "string"));
}
