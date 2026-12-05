# Retrieval engine

`searchRelevantChunks` is the UI-independent retrieval entry point. Pass a signed-in
`userId` and query; it embeds the query through the same Python `create_embeddings`
function/model used by PDF ingestion, retrieves vector and PostgreSQL full-text
candidates, then ranks them with an 80% semantic / 20% lexical score. The semantic
score must meet `DEFAULT_RELEVANCE_THRESHOLD` (currently `0.42`) before a result can
be returned, so keyword overlap alone cannot make a poor semantic match look relevant.
Tune the cutoff against representative in-domain and out-of-domain queries before
changing it.

The API route at `/api/chat/search` authenticates the request and supplies the user
scope. Retrieval itself is reusable from another server route or background job.
Each result includes the document ID, title, original filename, page range, and
heading path.

## Schema and source pointers

The migration `20261204210000_add_retrieval_metadata` adds a `documents` table and
adds user/document ownership, page range, and heading path to `chunks`. The minimum
fields needed to scope retrieval and locate passages are:

- Document: owner, title, original filename, and document ID.
- Chunk: owner/document IDs, `start_position` as the chunk index, page start/end, heading path, text, and
  embedding.

The existing upload flow does not store the original PDF in object storage. Search
results therefore point to the original by filename and page/heading location;
`documents.source_url` is reserved for a future storage URL. To make results open
the original file directly, add private object storage and populate that URL (or a
storage key) during upload. Existing chunks have no owner or source metadata and
are intentionally excluded from user-scoped retrieval until their documents are
re-uploaded or otherwise mapped to an owner and source.
