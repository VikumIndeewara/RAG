# Project Name: Lecture Notes RAG Search

## Summary
A web app that lets a university student (Statistics & Operations Research, University of Peradeniya, Sri Lanka) search their own lecture materials by topic. It retrieves relevant passages from the notes using vector search and links to the exact source location. **Core requirement: no hallucinations.** Only content that exists in the notes may be shown.

## Core Rules (always follow)
1. Retrieval first: show source passages, not free-form AI answers.
2. If any text is generated, use only retrieved chunks as context and cite chunk IDs; temperature 0.
3. If best match is below a similarity threshold, return "No relevant material found".
4. Every result shows course, lecture, heading path, and page/slide number.

## User Flow
1. User logs in (GitHub or Google) so usage can be tracked and rate limited.
2. User searches a topic (e.g. "simplex degeneracy", "maximum likelihood").
3. Results list below the search bar; clicking one opens the source at the exact page/slide/section.
4. Too many searches in a time window leads to rate limiting.

## UI
- Single page with a search bar; optional filters (course, semester, material type).
- Each result: thumbnail, title, short matched snippet, course/lecture label, match %.
- Render math with KaTeX.

## Ingestion
Long-running, durable background jobs with retry on failure.
- Typed PDFs/slides: text extraction, chunk by heading hierarchy (Course > Chapter > Section).
- Scanned/handwritten notes: OCR, flag low-confidence text.
- Past papers: chunk by question, keep year and question number.
- Lecture recordings (optional): transcribe, chunk sentence by sentence with timestamps.
- Chunks must be self-contained (do not split a definition, theorem or worked example), store heading path as metadata and prepend it before embedding, use 10-15% overlap, hash content to skip unchanged files.

## Retrieval
Embed query with the same model as chunks, cosine similarity top-K, optionally hybrid with keyword search (BM25) and a reranker, apply similarity threshold, group chunks from the same section, show as match %.

## Database (PostgreSQL + pgvector suggested)
- documents: title, course, semester, material type, description, thumbnail, file URL
- chunks: text, heading path, page/slide/timestamp, document_id, embedding
- users, rate_limits, search_history (query, results, clicked result, timestamp)

## Suggested Stack
Next.js/React + Tailwind + KaTeX; FastAPI or Next.js API routes; Auth.js; PyMuPDF, Tesseract, Whisper; pgvector; Redis/Upstash for rate limiting; a durable workflow runner for ingestion.

## Evaluation
Test set of 30-50 queries with known correct sources; measure recall@K and MRR; include out-of-scope queries that must return "no relevant material"; if generation is used, verify every claim is supported by a cited chunk.

## Roadmap
1. MVP: PDF ingestion, embeddings, search, results with source links
2. Auth and rate limiting
3. Hybrid search and reranking
4. OCR for scanned notes
5. Lecture transcription
6. Optional grounded summaries with citations

