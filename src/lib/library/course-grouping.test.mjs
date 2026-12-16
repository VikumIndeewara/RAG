import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupDocument, normalizeCourseCode } from "./course-grouping.ts";

describe("groupDocument", () => {
  it("reads level, semester and course from a full folder path", () => {
    assert.deepEqual(
      groupDocument({ folderSegments: ["SOR Academics", "3000L", "2nd SEM", "STA 3033"], filename: "Note2_CRD.pdf" }),
      { courseCode: "STA 3033", level: "3000L", semester: "2nd SEM", label: "STA 3033", key: "STA 3033" },
    );
  });

  it("handles a level folder without a semester folder", () => {
    const grouping = groupDocument({ folderSegments: ["1000L", "STA 1013"], filename: "Lecture 1.pdf" });
    assert.equal(grouping.courseCode, "STA 1013");
    assert.equal(grouping.level, "1000L");
    assert.equal(grouping.semester, null);
  });

  it("normalizes lower-case course folders", () => {
    assert.equal(groupDocument({ folderSegments: ["SOR Academics", "4000L", "mat 4112"], filename: "a.pdf" }).courseCode, "MAT 4112");
  });

  it("falls back to an upper-case course code in the file name", () => {
    const grouping = groupDocument({ folderSegments: ["1000L", "CS"], filename: "W04L01 CSC1013 Number Representation 1.pdf" });
    assert.equal(grouping.courseCode, "CSC 1013");
    assert.equal(grouping.level, "1000L");
  });

  it("does not treat ordinary words in file names as course codes", () => {
    const grouping = groupDocument({ folderSegments: ["1000L", "CS"], filename: "Week 1234 notes.pdf" });
    assert.equal(grouping.courseCode, null);
    assert.equal(grouping.label, "CS");
    assert.equal(grouping.key, "1000l|cs");
  });

  it("uses a course code found in the text when folder and name have none", () => {
    const grouping = groupDocument({ folderSegments: ["2nd SEM"], filename: "Note1_Introduction.pdf", contentCourseCode: "sta3033" });
    assert.equal(grouping.courseCode, "STA 3033");
    assert.equal(grouping.level, "3000L");
    assert.equal(grouping.semester, "2nd SEM");
  });

  it("prefers the folder over the file name and the text", () => {
    const grouping = groupDocument({ folderSegments: ["3000L", "MAT 316"], filename: "MT 316 Chapter 2.pdf", contentCourseCode: "MAT 999" });
    assert.equal(grouping.courseCode, "MAT 316");
  });

  it("ignores exam, year and week folders below a course folder", () => {
    const grouping = groupDocument({ folderSegments: ["SOR Academics", "3000L", "STA 3033", "Exam 2025"], filename: "paper.pdf" });
    assert.equal(grouping.courseCode, "STA 3033");
    assert.equal(grouping.key, "STA 3033");
    assert.equal(groupDocument({ folderSegments: ["1000L", "Week 1234"], filename: "EXAM 2025 paper.pdf" }).courseCode, null);
  });

  it("groups uncategorized files under Other", () => {
    assert.deepEqual(groupDocument({ folderSegments: [], filename: "notes.pdf" }),
      { courseCode: null, level: null, semester: null, label: "Other", key: "unknown|other" });
  });
});

describe("normalizeCourseCode", () => {
  it("accepts common spellings and rejects anything else", () => {
    assert.equal(normalizeCourseCode("csc 315"), "CSC 315");
    assert.equal(normalizeCourseCode("STA-3033"), "STA 3033");
    assert.equal(normalizeCourseCode(null), null);
    assert.equal(normalizeCourseCode("no code here"), null);
  });
});
