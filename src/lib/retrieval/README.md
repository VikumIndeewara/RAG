# Retrieval engine

`searchRelevantChunks` is the UI-independent retrieval entry point. Pass a signed-in
`userId` and query; it embeds the query through the same Python `create_embeddings`
function/model used by PDF ingestion, retrieves vector and PostgreSQL full-text
candidates, then ranks them with an 80% semantic / 20% lexical score. The semantic
score must meet `DEFAULT_RELEVANCE_THRESHOLD` (currently `0.60`, chosen with the RAG eval: see `evals/README.md`) before a result can
be returned, so keyword overlap alone cannot make a poor semantic match look relevant.
Tune the cutoff against representative in-domain and out-of-domain queries before
changing it.

The resource search page requests the top 50 ranked chunks and presents them in pages
of 10. Chat uses the same retrieval function with its smaller default result limit.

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

New PDF uploads keep the original file in the owner-scoped `documents.source_data`
column. The authenticated `/api/documents/[documentId]/file` route supports inline
PDF preview, byte-range reads, and downloads. Existing documents created before
this column was added have no stored original; re-upload them to enable preview
and download. `documents.source_url` can point to a web source, which the chat
preview panel opens in an iframe when that URL is available. Existing chunks with
no owner or source metadata remain excluded from user-scoped retrieval.
