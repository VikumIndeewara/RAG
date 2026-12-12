import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scrubEvent } from "./scrub-event.ts";

describe("scrubEvent", () => {
  it("removes IP addresses, cookies, headers, bodies, query strings, user data and local variables", () => {
    const event = scrubEvent({
      message: "Chat answer generation failed",
      user: { id: "user-1", email: "a@example.com", ip_address: "203.0.113.9" },
      request: {
        url: "https://app.example/api/chat/search?q=my+private+question",
        cookies: { "better-auth.session_token": "secret" },
        headers: { "x-forwarded-for": "203.0.113.9", cookie: "session=secret" },
        data: { query: "What is in my private notes?" },
        query_string: "q=my+private+question",
        env: { REMOTE_ADDR: "203.0.113.9" },
      },
      exception: { values: [{ stacktrace: { frames: [{ function: "answer", vars: { question: "private" } }] } }] },
      breadcrumbs: [
        { category: "ui.click", message: "button[aria-label=\"Remove my-medical-notes.pdf\"]" },
        { category: "console", message: "Loaded my-medical-notes.pdf" },
      ],
    });
    const serialized = JSON.stringify(event);
    for (const leaked of ["203.0.113.9", "secret", "private", "a@example.com", "user-1", "my-medical-notes.pdf"]) {
      assert.ok(!serialized.includes(leaked), `event still contains ${leaked}: ${serialized}`);
    }
    assert.equal(event.message, "Chat answer generation failed");
    assert.equal(event.request.url, "https://app.example/api/chat/search");
    assert.equal(event.exception.values[0].stacktrace.frames[0].function, "answer");
  });

  it("handles events without request or exception data", () => {
    assert.deepEqual(scrubEvent({ message: "x" }), { message: "x" });
  });
});
