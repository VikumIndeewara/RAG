/**
 * Works out which course a shared document belongs to from its Google Drive
 * folder path, its file name and (as a last resort) a course code the summary
 * model found in its text. Pure functions, so they are unit-tested.
 *
 * Folder layouts in the library vary, for example:
 *   SOR Academics / 3000L / 2nd SEM / STA 3033
 *   1000L / STA 1013          (no semester folder)
 *   1000L / CS                (subject folder, no course code)
 */

export type CourseGrouping = {
  courseCode: string | null;
  level: string | null;
  semester: string | null;
  /** Display name: the course code, or the subject folder when there is none. */
  label: string;
  /** Stable grouping key for course roll-ups. */
  key: string;
};

// "STA 3033", "mat 4112", "CSC1013", "STA-301". Folders are matched case-insensitively.
const FOLDER_COURSE_CODE = /\b([A-Za-z]{2,4})[\s_-]*(\d{3,4})\b/;
// File names only count upper-case prefixes ("STA3033-Course Detail Form"), so words such
// as "Week 1234" or "Note2" aren't mistaken for course codes.
const FILENAME_COURSE_CODE = /(?:^|[^A-Za-z])([A-Z]{2,4})[\s_-]*(\d{3,4})(?!\d)/;
const LEVEL = /\b([1-4])000\s*L\b/i;
// Words that look like a course prefix in "Exam 2025", "Week 1234" or "Set 201" but aren't.
const NOT_COURSE_PREFIXES = new Set([
  "exam", "exams", "year", "yr", "week", "wk", "test", "quiz", "term", "unit", "part", "set", "sets", "note",
  "notes", "lab", "labs", "page", "sem", "batch", "paper", "past", "mid", "end", "final", "tut", "ch", "chap",
]);

/** The first real course code in a text, e.g. "STA 3033", ignoring "Exam 2025" and the like. */
function findCourseCode(text: string, pattern: RegExp): string | null {
  for (const match of text.matchAll(new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`))) {
    if (!NOT_COURSE_PREFIXES.has(match[1].toLowerCase())) return normalizeCode(match[1], match[2]);
  }
  return null;
}
const SEMESTER = /\b(1st|first|2nd|second)\s*sem(?:ester)?\b/i;

function normalizeCode(prefix: string, digits: string) {
  return `${prefix.toUpperCase()} ${digits}`;
}

/** A course code from free text (e.g. the summary model's answer), or null. */
export function normalizeCourseCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return findCourseCode(value.trim(), FOLDER_COURSE_CODE);
}

function levelFromCode(code: string) {
  const digits = code.split(" ")[1];
  const first = Number(digits?.[0]);
  return first >= 1 && first <= 4 ? `${first}000L` : null;
}

export function groupDocument({
  folderSegments,
  filename,
  contentCourseCode = null,
}: {
  /** Imported folder name first, then each subfolder, e.g. ["SOR Academics", "3000L", "2nd SEM", "STA 3033"]. */
  folderSegments: string[];
  filename: string;
  contentCourseCode?: string | null;
}): CourseGrouping {
  const segments = folderSegments.map((segment) => segment.trim()).filter(Boolean);

  let courseCode: string | null = null;
  let level: string | null = null;
  let semester: string | null = null;
  // The deepest folder that isn't a level or semester folder, e.g. "CS".
  let subject: string | null = null;

  for (const segment of segments) {
    const code = findCourseCode(segment, FOLDER_COURSE_CODE);
    if (code) courseCode = code;
    const levelMatch = LEVEL.exec(segment);
    if (levelMatch) level = `${levelMatch[1]}000L`;
    const semesterMatch = SEMESTER.exec(segment);
    if (semesterMatch) semester = /^(1st|first)$/i.test(semesterMatch[1]) ? "1st SEM" : "2nd SEM";
    if (!code && !levelMatch && !semesterMatch) subject = segment;
  }

  if (!courseCode) {
    courseCode = findCourseCode(filename.replace(/\.pdf$/i, ""), FILENAME_COURSE_CODE) ?? normalizeCourseCode(contentCourseCode);
  }
  level ??= courseCode ? levelFromCode(courseCode) : null;

  const label = courseCode ?? subject ?? "Other";
  const key = courseCode ?? `${level ?? "unknown"}|${label}`.toLowerCase();
  return { courseCode, level, semester, label, key };
}
