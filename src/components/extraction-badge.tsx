import {
  EXTRACTION_METHOD_INFO,
  type ExtractionMethod,
  type ExtractionSummary,
} from "@/lib/processor/extraction-methods";

/** Small label naming the library that extracted a PDF's text; hover for a description. */
export function ExtractionBadge({ method }: { method: ExtractionMethod | null | undefined }) {
  if (!method) return null;
  const info = EXTRACTION_METHOD_INFO[method];
  return <span className={`extraction-badge extraction-${method}`} title={`${info.summary}: ${info.description}`}>
    {info.label}
  </span>;
}

/** One line under an answer saying which libraries read its sources, expandable for details. */
export function ExtractionNote({ summary }: { summary: ExtractionSummary | undefined }) {
  if (!summary?.length) return null;
  const labels = summary.map(({ method }) => EXTRACTION_METHOD_INFO[method].label);
  return <details className="extraction-note">
    <summary>Sources read with {labels.join(" and ")}</summary>
    <ul>{summary.map(({ method, files }) => {
      const info = EXTRACTION_METHOD_INFO[method];
      return <li key={method}>
        <span><ExtractionBadge method={method} /> <strong>{info.summary}.</strong> {info.description}</span>
        <small>{files.join(", ")}</small>
      </li>;
    })}</ul>
  </details>;
}
