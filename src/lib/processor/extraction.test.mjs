import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseExtractionMethod, normalizeDoclingUrl } from "./extraction-rules.ts";
import { isExtractionSummary, summarizeExtraction } from "./extraction-methods.ts";

const online = (extractor) => ({ online: true, extractor, error: null });

describe("chooseExtractionMethod", () => {
  const docling = { preferredMethod: "docling", doclingUrl: "https://docling.example" };

  it("uses pypdf without a fallback reason when pypdf is preferred", () => {
    assert.deepEqual(chooseExtractionMethod({ preferredMethod: "pypdf", doclingUrl: null }, null), { method: "pypdf", fallbackReason: null });
  });

  it("uses Docling when it is preferred and online", () => {
    assert.deepEqual(chooseExtractionMethod(docling, online("docling")), { method: "docling", fallbackReason: null });
  });

  it("falls back to pypdf when no Docling URL is set", () => {
    const choice = chooseExtractionMethod({ preferredMethod: "docling", doclingUrl: null }, null);
    assert.equal(choice.method, "pypdf");
    assert.match(choice.fallbackReason, /No Docling server URL/);
  });

  it("falls back to pypdf when the Docling server is offline", () => {
    const choice = chooseExtractionMethod(docling, { online: false, extractor: null, error: "Couldn't connect." });
    assert.equal(choice.method, "pypdf");
    assert.match(choice.fallbackReason, /offline: Couldn't connect/);
  });

  it("falls back to pypdf when the URL points at a pypdf server", () => {
    const choice = chooseExtractionMethod(docling, online("pypdf"));
    assert.equal(choice.method, "pypdf");
    assert.match(choice.fallbackReason, /isn't running Docling/);
  });
});

describe("normalizeDoclingUrl", () => {
  it("strips a trailing slash", () => {
    assert.deepEqual(normalizeDoclingUrl(" https://abc.trycloudflare.com/ ", false), { url: "https://abc.trycloudflare.com" });
  });

  it("rejects http:// in production but allows it in development", () => {
    assert.ok("error" in normalizeDoclingUrl("http://localhost:8080", false));
    assert.deepEqual(normalizeDoclingUrl("http://localhost:8080", true), { url: "http://localhost:8080" });
  });

  it("rejects credentials, queries, fragments and non-URLs", () => {
    for (const input of ["https://user:pass@host.example", "https://host.example/?a=1", "https://host.example/#x", "not a url", "ftp://host.example"]) {
      assert.ok("error" in normalizeDoclingUrl(input, true), input);
    }
  });
});

describe("summarizeExtraction", () => {
  it("groups unique file names by method and skips unknown methods", () => {
    const summary = summarizeExtraction([
      { name: "a.pdf", method: "pypdf" },
      { name: "b.pdf", method: "docling" },
      { name: "a.pdf", method: "pypdf" },
      { name: "old.pdf", method: null },
    ]);
    assert.deepEqual(summary, [{ method: "docling", files: ["b.pdf"] }, { method: "pypdf", files: ["a.pdf"] }]);
    assert.ok(isExtractionSummary(summary));
  });

  it("rejects malformed stored summaries", () => {
    assert.equal(isExtractionSummary([{ method: "ocr", files: [] }]), false);
    assert.equal(isExtractionSummary({ method: "pypdf" }), false);
  });
});
