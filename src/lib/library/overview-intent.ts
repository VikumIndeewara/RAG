/**
 * Recognises requests for an overview of the whole library ("Summarize my
 * resources", "Find key insights") or of one course ("summarize STA 3033").
 * Such questions have no topic to search for, so they are answered from the
 * stored summaries instead of the top matching passages. Pure, so it is unit-tested.
 */

export type OverviewIntent = { kind: "library" } | { kind: "course"; courseCode: string };

const OVERVIEW_WORDS = new Set([
  "summary", "summaries", "summarize", "summarise", "summarizing", "summarising", "overview", "overviews",
  "insights", "insight", "takeaways", "themes", "topics", "outline", "highlights",
]);
// Words that may appear around the request without naming a topic.
const NEUTRAL_WORDS = new Set([
  "give", "me", "an", "a", "the", "of", "all", "my", "our", "whole", "entire", "full", "complete", "please",
  "can", "could", "would", "you", "i", "want", "need", "find", "what", "are", "is", "show", "provide", "write",
  "make", "get", "quick", "brief", "short", "general", "high", "level", "from", "in", "for", "across", "about",
  // Not "this", "that" or "it": "Summarize this" refers to the conversation, so normal search
  // (with the follow-up rewritten from conversation memory) answers it.
  "and", "with", "key", "main", "important", "points", "list", "covered", "cover", "covers",
  "resources", "resource", "notes", "library", "documents", "document", "docs", "files", "materials", "material",
  "pdfs", "courses", "course", "content", "everything", "data", "uploads", "lectures", "lecture", "subjects", "modules",
]);
const COURSE_CODE = /\b([A-Za-z]{2,4})[\s_-]*(\d{3,4})\b/;

export function detectOverviewIntent(question: string): OverviewIntent | null {
  const code = COURSE_CODE.exec(question);
  const text = (code ? question.replace(code[0], " ") : question).toLowerCase();
  const words = text.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  if (!words.some((word) => OVERVIEW_WORDS.has(word))) return null;
  // Any other word is a topic ("summarize the notes on ANOVA"), so normal search answers it.
  if (!words.every((word) => OVERVIEW_WORDS.has(word) || NEUTRAL_WORDS.has(word))) return null;
  return code ? { kind: "course", courseCode: `${code[1].toUpperCase()} ${code[2]}` } : { kind: "library" };
}
