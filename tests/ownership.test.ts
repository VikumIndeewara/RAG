/**
 * Ownership tests: every route and data function that reads or changes user
 * data is called as user A, aimed at user B's records. They must never return,
 * change or delete B's data. Shared documents (user_id NULL) stay visible to all.
 *
 * Runs the real route handlers against a real database, with the signed-in
 * session and the embedding service replaced by test doubles.
 *
 * Needs TEST_DATABASE_URL pointing at a NON-production database (e.g. a Neon
 * dev branch); the suite is skipped without it. Test rows use random IDs and
 * are deleted afterwards.
 *
 *   npm run test:ownership
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, describe, it, mock } from "node:test";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (TEST_DATABASE_URL) {
  // The app's db client reads DATABASE_URL at import time.
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.BETTER_AUTH_SECRET ??= "ownership-test-secret-not-used-0000000000";
}

const EMBEDDING = Array.from({ length: 1024 }, () => 1 / 32); // unit vector
let signedInUserId: string | null = null;
let adminCookie: string | null = null;

// Test doubles: the signed-in user, request headers, and the embedding service.
mock.module("server-only", { namedExports: {} });
mock.module("next/headers", {
  namedExports: {
    headers: async () => new Headers(),
    cookies: async () => ({ get: () => (adminCookie ? { value: adminCookie } : undefined), set: () => undefined }),
  },
});
mock.module("@/lib/auth/auth", {
  namedExports: {
    auth: { api: { getSession: async () => (signedInUserId ? { user: { id: signedInUserId } } : null) } },
  },
});
mock.module("@/lib/retrieval/embedding", {
  namedExports: { EMBEDDING_DIMENSIONS: 1024, embedText: async () => EMBEDDING },
});

const run = randomUUID().slice(0, 8);
const id = (name: string) => `ownership-test-${run}-${name}`;
const A = id("user-a");
const B = id("user-b");
const PDF = Buffer.from("%PDF-1.4\n% ownership test file\n%%EOF\n");

const ids = {
  docA: id("doc-a"), docB: id("doc-b"), docShared: id("doc-shared"),
  convA: id("conv-a"), convB: id("conv-b"),
  attA: id("att-a"), attB: id("att-b"),
};

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

describeWithDb("ownership: user A can't reach user B's data", () => {
  // Loaded after the mocks and env are in place.
  let db: typeof import("@/app/db/db").db;
  let schema: typeof import("@/app/db/schema");
  let eq: typeof import("drizzle-orm").eq;
  let inArray: typeof import("drizzle-orm").inArray;

  before(async () => {
    ({ db } = await import("@/app/db/db"));
    schema = await import("@/app/db/schema");
    ({ eq, inArray } = await import("drizzle-orm"));

    await db.insert(schema.user).values([
      { id: A, name: "Ownership Test A", email: `${A}@example.test` },
      { id: B, name: "Ownership Test B", email: `${B}@example.test` },
    ]);
    await db.insert(schema.documents).values([
      { id: ids.docA, userId: A, title: "A's private notes", originalFilename: "a.pdf", sourceData: PDF, contentHash: id("hash-a") },
      { id: ids.docB, userId: B, title: "B's private notes", originalFilename: "b.pdf", sourceData: PDF, contentHash: id("hash-b") },
      { id: ids.docShared, userId: null, title: "Shared notes", originalFilename: "shared.pdf", sourceData: PDF, contentHash: id("hash-shared") },
    ]);
    await db.insert(schema.chunks).values([
      { id: id("chunk-a"), userId: A, documentId: ids.docA, embedding: EMBEDDING, text: `ownership ${run} private to A` },
      { id: id("chunk-b"), userId: B, documentId: ids.docB, embedding: EMBEDDING, text: `ownership ${run} private to B` },
      { id: id("chunk-shared"), userId: null, documentId: ids.docShared, embedding: EMBEDDING, text: `ownership ${run} shared` },
    ]);
    await db.insert(schema.conversations).values([
      { id: ids.convA, userId: A, topic: "A's conversation" },
      { id: ids.convB, userId: B, topic: "B's conversation" },
    ]);
    await db.insert(schema.conversationMessages).values([
      { id: id("msg-a"), conversationId: ids.convA, role: "user", content: "A's question" },
      { id: id("msg-b"), conversationId: ids.convB, role: "user", content: "B's secret question" },
    ]);
    await db.insert(schema.chatAttachments).values([
      { id: ids.attA, userId: A, conversationId: ids.convA, filename: "a-attachment.pdf" },
      { id: ids.attB, userId: B, conversationId: ids.convB, filename: "b-attachment.pdf" },
    ]);
    await db.insert(schema.chatAttachmentChunks).values([
      { id: id("att-chunk-a"), attachmentId: ids.attA, userId: A, chunkIndex: 0, embedding: EMBEDDING, text: "A's attachment" },
      { id: id("att-chunk-b"), attachmentId: ids.attB, userId: B, chunkIndex: 0, embedding: EMBEDDING, text: "B's attachment" },
    ]);
  });

  after(async () => {
    if (!db) return;
    // Deleting the users cascades to their documents, chunks, conversations and attachments.
    await db.delete(schema.user).where(inArray(schema.user.id, [A, B]));
    await db.delete(schema.documents).where(eq(schema.documents.id, ids.docShared));
    // Rate-limit events aren't linked to users, so remove this run's explicitly
    // (keys are "user:" + sha256(userId), as in src/lib/rateLimit/rate-limit.ts).
    const requesterKeys = [A, B].map((userId) => `user:${createHash("sha256").update(userId).digest("hex")}`);
    await db.delete(schema.rateLimitEvents).where(inArray(schema.rateLimitEvents.requesterKey, requesterKeys));
  });

  const asUser = (userId: string | null) => { signedInUserId = userId; };
  const params = <T>(value: T) => ({ params: Promise.resolve(value) });

  describe("resource search", () => {
    it("returns A's own and shared chunks, never B's", async () => {
      const { searchRelevantChunks } = await import("@/lib/retrieval/search");
      const results = await searchRelevantChunks({ userId: A, query: `ownership ${run}`, limit: 50 });
      const documentIds = results.map((result) => result.source.documentId);
      assert.ok(documentIds.includes(ids.docA), "A's document is missing");
      assert.ok(documentIds.includes(ids.docShared), "the shared document is missing");
      assert.ok(!documentIds.includes(ids.docB), "B's document leaked into A's search");
    });

    it("the search API returns no B results to A", async () => {
      asUser(A);
      const { POST } = await import("@/app/api/resources/search/route");
      const response = await POST(new Request("http://test/api/resources/search", {
        method: "POST", body: JSON.stringify({ query: `ownership ${run}` }),
      }));
      assert.equal(response.status, 200);
      const { results } = await response.json() as { results: { source: { documentId: string } }[] };
      assert.ok(!results.some((result) => result.source.documentId === ids.docB), "B's document leaked via the search API");
    });
  });

  describe("PDF file access", () => {
    const getFile = async (documentId: string) => {
      const { GET } = await import("@/app/api/documents/[documentId]/file/route");
      return GET(new Request(`http://test/api/documents/${documentId}/file`), params({ documentId }));
    };

    it("A can open their own PDF and the shared PDF", async () => {
      asUser(A);
      assert.equal((await getFile(ids.docA)).status, 200);
      assert.equal((await getFile(ids.docShared)).status, 200);
    });

    it("A gets 404 for B's PDF", async () => {
      asUser(A);
      assert.equal((await getFile(ids.docB)).status, 404);
    });

    it("signed-out requests are rejected", async () => {
      asUser(null);
      assert.equal((await getFile(ids.docShared)).status, 401);
    });
  });

  describe("conversations", () => {
    it("A's conversation list doesn't include B's", async () => {
      asUser(A);
      const { GET } = await import("@/app/api/chat/conversations/route");
      const { conversations } = await (await GET()).json() as { conversations: { id: string }[] };
      const listed = conversations.map(({ id: conversationId }) => conversationId);
      assert.ok(listed.includes(ids.convA));
      assert.ok(!listed.includes(ids.convB), "B's conversation appears in A's list");
    });

    it("A gets 404 when opening B's conversation", async () => {
      asUser(A);
      const { GET } = await import("@/app/api/chat/conversations/[conversationId]/route");
      const response = await GET(new Request("http://test"), params({ conversationId: ids.convB }));
      assert.equal(response.status, 404);
      assert.ok(!JSON.stringify(await response.json()).includes("secret"), "B's messages leaked");
    });

    it("A can't delete B's conversation", async () => {
      asUser(A);
      const { DELETE } = await import("@/app/api/chat/conversations/[conversationId]/route");
      assert.equal((await DELETE(new Request("http://test"), params({ conversationId: ids.convB }))).status, 404);
      const [still] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, ids.convB));
      assert.ok(still, "B's conversation was deleted");
    });

  });

  describe("chat attachments", () => {
    it("attachment search ignores B's attachment even when A names its ID", async () => {
      const { searchChatAttachmentChunks } = await import("@/lib/chat-attachments/search");
      const passages = await searchChatAttachmentChunks({ userId: A, attachmentIds: [ids.attA, ids.attB], query: "attachment" });
      const attachmentIds = passages.map((passage) => passage.attachmentId);
      assert.ok(attachmentIds.includes(ids.attA));
      assert.ok(!attachmentIds.includes(ids.attB), "B's attachment leaked into A's chat context");
    });

    it("A can't delete B's attachment", async () => {
      asUser(A);
      const { DELETE } = await import("@/app/api/chat/attachments/route");
      await DELETE(new Request(`http://test/api/chat/attachments?id=${ids.attB}`, { method: "DELETE" }));
      const [still] = await db.select().from(schema.chatAttachments).where(eq(schema.chatAttachments.id, ids.attB));
      assert.ok(still, "B's attachment was deleted");
    });

    it("A can't attach a PDF to B's conversation", async () => {
      asUser(A);
      const { POST } = await import("@/app/api/chat/attachments/route");
      const form = new FormData();
      form.append("file", new File([PDF], "x.pdf", { type: "application/pdf" }));
      form.append("conversationId", ids.convB);
      const response = await POST(new Request("http://test/api/chat/attachments", { method: "POST", body: form }));
      assert.equal(response.status, 404);
    });
  });

  describe("chat questions", () => {
    const ask = async (body: object) => {
      const { POST } = await import("@/app/api/chat/search/route");
      return POST(new Request("http://test/api/chat/search", { method: "POST", body: JSON.stringify(body) }));
    };

    it("A can't ask a question inside B's conversation", async () => {
      asUser(A);
      const response = await ask({ query: "show me", conversationId: ids.convB });
      assert.equal(response.status, 404);
      const messages = await db.select().from(schema.conversationMessages).where(eq(schema.conversationMessages.conversationId, ids.convB));
      assert.equal(messages.length, 1, "a message was added to B's conversation");
    });

    it("A can't use B's attachment in a question", async () => {
      asUser(A);
      const response = await ask({ query: "summarise", conversationId: ids.convA, attachmentIds: [ids.attB] });
      assert.equal(response.status, 404);
    });
  });

  // Last, because it deletes A's conversations (and, by cascade, A's attachments).
  describe("bulk delete", () => {
    it("A's 'delete all conversations' leaves B's alone", async () => {
      asUser(A);
      const { DELETE } = await import("@/app/api/chat/conversations/route");
      assert.equal((await DELETE()).status, 200);
      const remaining = await db.select({ id: schema.conversations.id }).from(schema.conversations)
        .where(inArray(schema.conversations.id, [ids.convA, ids.convB]));
      assert.deepEqual(remaining.map((row) => row.id), [ids.convB], "only A's conversation should be gone");
    });
  });

  // Last of all: deletes user A, as "Delete account" does (Better Auth deletes
  // the user row, then src/lib/auth/auth.ts afterDelete clears rate-limit events).
  describe("account deletion", () => {
    it("removes all of A's data and nothing of B's or shared data", async () => {
      // Give A fresh data in every table first (bulk delete above removed some).
      await db.insert(schema.conversations).values({ id: ids.convA, userId: A, topic: "A's conversation" });
      await db.insert(schema.conversationMessages).values({ id: id("msg-a2"), conversationId: ids.convA, role: "user", content: "A again" });
      await db.insert(schema.chatAttachments).values({ id: ids.attA, userId: A, conversationId: ids.convA, filename: "a-attachment.pdf" });
      await db.insert(schema.chatAttachmentChunks).values({ id: id("att-chunk-a2"), attachmentId: ids.attA, userId: A, chunkIndex: 0, embedding: EMBEDDING, text: "A's attachment" });
      const keyFor = (userId: string) => `user:${createHash("sha256").update(userId).digest("hex")}`;
      await db.insert(schema.rateLimitEvents).values([
        { id: id("rl-a"), action: "chat", requesterKey: keyFor(A) },
        { id: id("rl-b"), action: "chat", requesterKey: keyFor(B) },
      ]);

      const { deleteRateLimitEventsForUser } = await import("@/lib/rateLimit/rate-limit");
      await db.delete(schema.user).where(eq(schema.user.id, A));
      await deleteRateLimitEventsForUser(A);

      const count = db.$count.bind(db);
      assert.equal(await count(schema.documents, eq(schema.documents.id, ids.docA)), 0, "A's document survived");
      assert.equal(await count(schema.chunks, eq(schema.chunks.userId, A)), 0, "A's chunks survived");
      assert.equal(await count(schema.conversations, eq(schema.conversations.userId, A)), 0, "A's conversations survived");
      assert.equal(await count(schema.conversationMessages, eq(schema.conversationMessages.conversationId, ids.convA)), 0, "A's messages survived");
      assert.equal(await count(schema.chatAttachments, eq(schema.chatAttachments.userId, A)), 0, "A's attachments survived");
      assert.equal(await count(schema.chatAttachmentChunks, eq(schema.chatAttachmentChunks.userId, A)), 0, "A's attachment chunks survived");
      assert.equal(await count(schema.rateLimitEvents, eq(schema.rateLimitEvents.requesterKey, keyFor(A))), 0, "A's rate-limit events survived");

      assert.equal(await count(schema.documents, eq(schema.documents.id, ids.docB)), 1, "B's document was deleted");
      assert.equal(await count(schema.conversations, eq(schema.conversations.id, ids.convB)), 1, "B's conversation was deleted");
      assert.equal(await count(schema.chatAttachments, eq(schema.chatAttachments.id, ids.attB)), 1, "B's attachment was deleted");
      assert.equal(await count(schema.rateLimitEvents, eq(schema.rateLimitEvents.requesterKey, keyFor(B))), 1, "B's rate-limit events were deleted");
      assert.equal(await count(schema.documents, eq(schema.documents.id, ids.docShared)), 1, "the shared document was deleted");
    });
  });

  // After account deletion, which still needs B's data.
  describe("admin user and document management", () => {
    const userRoute = () => import("@/app/api/admin/users/[userId]/route");
    const documentRoute = () => import("@/app/api/admin/documents/[documentId]/route");

    it("rejects every admin route without an admin session", async () => {
      adminCookie = null;
      asUser(B); // a signed-in ordinary user is still not an admin
      const users = await import("@/app/api/admin/users/route");
      const docs = await import("@/app/api/admin/documents/route");
      assert.equal((await users.GET()).status, 401);
      assert.equal((await docs.GET()).status, 401);
      assert.equal((await (await userRoute()).DELETE(new Request("http://test"), params({ userId: B }))).status, 401);
      assert.equal((await (await documentRoute()).DELETE(new Request("http://test"), params({ documentId: ids.docB }))).status, 401);
      const [still] = await db.select().from(schema.documents).where(eq(schema.documents.id, ids.docB));
      assert.ok(still, "a non-admin deleted a document");
    });

    it("lets an admin list users and documents, with descriptions", async () => {
      const { createAdminSessionToken } = await import("@/lib/auth/admin-auth");
      adminCookie = createAdminSessionToken();
      const { users } = await (await (await import("@/app/api/admin/users/route")).GET()).json() as { users: { id: string; documents: number }[] };
      assert.equal(users.find((item) => item.id === B)?.documents, 1);
      const { documents } = await (await (await import("@/app/api/admin/documents/route")).GET()).json() as { documents: { id: string; owner: unknown; description: { opening: string | null } }[] };
      const sharedDoc = documents.find((item) => item.id === ids.docShared);
      assert.equal(sharedDoc?.owner, null);
      assert.match(sharedDoc?.description.opening ?? "", /shared/);
    });

    it("lets an admin delete a document and its chunks", async () => {
      const response = await (await documentRoute()).DELETE(new Request("http://test"), params({ documentId: ids.docB }));
      assert.equal(response.status, 200);
      assert.equal(await db.$count(schema.documents, eq(schema.documents.id, ids.docB)), 0);
      assert.equal(await db.$count(schema.chunks, eq(schema.chunks.documentId, ids.docB)), 0);
    });

    it("lets an admin delete a user and everything they own", async () => {
      const response = await (await userRoute()).DELETE(new Request("http://test"), params({ userId: B }));
      assert.equal(response.status, 200);
      assert.equal(await db.$count(schema.user, eq(schema.user.id, B)), 0);
      assert.equal(await db.$count(schema.conversations, eq(schema.conversations.userId, B)), 0);
      assert.equal(await db.$count(schema.chatAttachments, eq(schema.chatAttachments.userId, B)), 0);
      assert.equal(await db.$count(schema.documents, eq(schema.documents.id, ids.docShared)), 1, "the shared document was deleted");
      adminCookie = null;
    });
  });
});
