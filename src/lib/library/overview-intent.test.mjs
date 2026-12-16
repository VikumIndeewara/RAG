import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectOverviewIntent } from "./overview-intent.ts";

describe("detectOverviewIntent", () => {
  it("recognises the suggestion buttons", () => {
    assert.deepEqual(detectOverviewIntent("Summarize my resources"), { kind: "library" });
    assert.deepEqual(detectOverviewIntent("Find key insights"), { kind: "library" });
  });

  it("recognises other library-wide phrasings", () => {
    assert.deepEqual(detectOverviewIntent("Can you give me an overview of all my notes?"), { kind: "library" });
    assert.deepEqual(detectOverviewIntent("What are the main topics covered?"), { kind: "library" });
  });

  it("recognises a course overview and normalises the code", () => {
    assert.deepEqual(detectOverviewIntent("summarize sta3033"), { kind: "course", courseCode: "STA 3033" });
    assert.deepEqual(detectOverviewIntent("Key insights from the MAT 316 notes"), { kind: "course", courseCode: "MAT 316" });
  });

  it("leaves topic questions to normal search", () => {
    assert.equal(detectOverviewIntent("Summarize the notes on ANOVA"), null);
    assert.equal(detectOverviewIntent("Give me a summary of completely randomized design"), null);
    assert.equal(detectOverviewIntent("What is a contrast?"), null);
    assert.equal(detectOverviewIntent("my resources"), null);
  });

  it("leaves follow-ups about the conversation to normal search", () => {
    assert.equal(detectOverviewIntent("Summarize this"), null);
    assert.equal(detectOverviewIntent("Give me the key points of that"), null);
    assert.equal(detectOverviewIntent("summarize these notes"), null);
  });
});
