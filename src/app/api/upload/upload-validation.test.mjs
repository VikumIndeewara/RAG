import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getProcessorChunks, getUploadFileIssue } from "./upload-validation.ts";

describe("getUploadFileIssue", () => {
  it("requires a file", () => {
    assert.deepEqual(getUploadFileIssue(null), {
      error: "Choose a PDF file to upload.",
      status: 400,
    });
  });

  it("accepts a PDF extension without regard to case", () => {
    const file = new File(["pdf"], "notes.PDF", { type: "application/pdf" });
    assert.equal(getUploadFileIssue(file), null);
  });

  it("rejects non-PDF extensions and MIME types", () => {
    assert.equal(
      getUploadFileIssue(new File(["text"], "notes.txt", { type: "text/plain" }))?.status,
      400,
    );
    assert.equal(
      getUploadFileIssue(new File(["pdf"], "notes.pdf", { type: "application/octet-stream" }))?.error,
      "Only PDF files are supported.",
    );
  });

  it("accepts files at 20 MiB and rejects larger files", () => {
    const maxSize = 20 * 1024 * 1024;
    const atLimit = new File([new Uint8Array(maxSize)], "limit.pdf", { type: "application/pdf" });
    const overLimit = new File([new Uint8Array(maxSize + 1)], "large.pdf", { type: "application/pdf" });

    assert.equal(getUploadFileIssue(atLimit), null);
    assert.deepEqual(getUploadFileIssue(overLimit), {
      error: "Files must be 20 MB or smaller.",
      status: 413,
    });
  });
});

describe("getProcessorChunks", () => {
  it("accepts non-empty chunks with finite 1024-dimension embeddings", () => {
    const embedding = Array.from({ length: 1024 }, (_, index) => index / 1024);
    assert.deepEqual(getProcessorChunks({ chunks: [{ content: "hello", embedding }] }), {
      chunks: [{ content: "hello", embedding }],
    });
  });

  it("rejects missing or empty chunk arrays", () => {
    assert.deepEqual(getProcessorChunks(null), {
      error: "The processor returned no document chunks.",
    });
    assert.deepEqual(getProcessorChunks({ chunks: [] }), {
      error: "The processor returned no document chunks.",
    });
  });

  it("rejects malformed chunks, wrong dimensions, and non-finite values", () => {
    assert.deepEqual(getProcessorChunks({ chunks: [{ content: "missing vector" }] }), {
      error: "The processor returned an invalid embedding.",
    });
    assert.deepEqual(getProcessorChunks({ chunks: [{ content: "short", embedding: [1] }] }), {
      error: "The processor returned an invalid embedding.",
    });
    const invalidVector = Array(1024).fill(0);
    invalidVector[13] = Number.NaN;
    assert.deepEqual(getProcessorChunks({ chunks: [{ content: "invalid", embedding: invalidVector }] }), {
      error: "The processor returned an invalid embedding.",
    });
  });
});
