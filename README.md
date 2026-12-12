# SOR Study Assistant

A retrieval-augmented (RAG) study assistant for Statistics & Operations
Research lecture material. Students upload their notes, search them by
meaning, and chat with an assistant that answers **only from those notes**,
citing the exact document and page for every claim. If nothing relevant is
found, it says so instead of guessing.

## Features

- **Grounded chat:** answers are generated only from retrieved passages, with
  `[S1]`-style citations that open the source PDF at the cited page. Off-topic
  questions get "No relevant material found".
- **Resource search:** hybrid search (vector similarity plus keyword ranking)
  across your own uploads and shared materials.
- **Uploads and chat attachments:** PDFs are extracted, chunked and embedded.
  You can attach PDFs or images to a single conversation.
- **Two PDF extractors:**
  - **pypdf:** always on and lightweight.
  - **Docling:** layout, tables and OCR. It runs on an admin's computer through
    a tunnel and is used automatically whenever it's online. The app falls back
    to pypdf when it isn't.
- **Admin dashboard:**
  - usage metrics and a database storage meter;
  - users and documents lists with delete;
  - Google Drive bulk import;
  - extractor settings.
- **Accounts:** GitHub and Google sign-in, profile page, and self-service
  account deletion.
- **Responsive UI:** works on phones, tablets and desktop. It has a drawer
  navigation, a composer that grows as you type, full-screen source sheets,
  light and dark themes, and keyboard-accessible dialogs.
- **Production safeguards:**
  - per-user and per-IP rate limits;
  - a global daily AI spend cap;
  - a health check endpoint;
  - privacy-safe error tracking with Sentry (no personal data is sent);
  - ownership tests that block data leaks between users.

## Architecture

```
Browser ──> Next.js app on Vercel (UI, auth, API routes)
              ├──> Neon Postgres + pgvector   users, documents, chunks, vectors, chats
              ├──> Groq / Gemini              answer generation (Groq first, Gemini fallback)
              ├──> PDF processor (pypdf)      always on, e.g. Render: extraction + embeddings
              └──> PDF processor (Docling)    optional, an admin's PC via a Cloudflare tunnel
                                              (falls back to pypdf when it's offline)
```

Both processors are FastAPI services with the same API. They create
1024-dimension embeddings with Gemini `gemini-embedding-001`, so search works
the same whichever one indexed a document.

## Tech stack

| Area | Technology |
|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript |
| Auth | Better Auth (GitHub, Google) |
| Database | Neon Postgres with pgvector, Drizzle ORM |
| Background jobs | Vercel Workflow (Google Drive imports) |
| AI | Groq (`openai/gpt-oss-120b`), Gemini (fallback chat and embeddings) |
| PDF processing | FastAPI with pypdf or Docling, in Docker |
| Monitoring | Sentry, `/api/health` |
| CI | GitHub Actions, CodeRabbit reviews |

## Repository layout

```
src/app/                    Pages and API routes (chat, search, upload, admin, profile)
src/lib/                    Server logic: retrieval, AI, auth, processor client, rate limits
src/db/migrations/          SQL migrations (applied with drizzle-kit)
src/services/pdf-processor/       Docling processor (FastAPI, Docker)
src/services/pdf-processor-lite/  pypdf processor (FastAPI, Docker)
tests/ownership.test.ts     Cross-user data isolation tests
evals/                      RAG retrieval evaluation set and results
scripts/                    Re-embedding, the RAG eval, and the Docling helper
docs/                       Guides (Docling local setup)
```

## Getting started (local development)

### Prerequisites

- Node.js 24+
- A [Neon](https://neon.tech) database. Use a **dev branch**, not production
  (see below).
- A Gemini API key, used for embeddings and fallback chat.
- A Groq API key, used for chat answers.
- Either Docker, or Python 3.12, to run a PDF processor.

### 1. Install and configure

```powershell
npm install
Copy-Item .env.example .env
```

Fill in `.env`. Every variable is described in `.env.example`. The required
ones are `DATABASE_URL`, `BETTER_AUTH_SECRET`, `GROQ_API_KEY`,
`GEMINI_API_KEY` and `PDF_PROCESSOR_TOKEN`. To use sign-in locally, add the
GitHub or Google OAuth keys.

> **Use a separate Neon branch locally, never production.** Migrations,
> tests and scripts then can't change or delete production data. A normal
> Neon branch is a **copy** of production, including real users' documents
> and conversations, so anything you run locally can still read them, and
> scripts such as `scripts/reembed-chunks.mts` send that text to the
> embedding API. If real data shouldn't be used, create a **schema-only**
> branch in Neon (tables, no rows) or use anonymised data.
>
> **Schema-only branch setup.** A schema-only branch has the tables but an
> empty migration history (`drizzle.__drizzle_migrations`), so
> `npm run db:migrate` would try to create every table again and fail. Copy
> production's history onto the branch **right after creating it**, so the
> history matches the schema it was copied from:
>
> 1. In the Neon SQL Editor, on **production**, run this. It only reads, and
>    it outputs one `INSERT` per applied migration:
>    ```sql
>    SELECT string_agg(
>      format('INSERT INTO drizzle.__drizzle_migrations (hash, created_at, name, applied_at) VALUES (%L, %s, %L, %L);',
>             hash, coalesce(created_at::text, 'NULL'), name, applied_at),
>      E'\n' ORDER BY id)
>    FROM drizzle.__drizzle_migrations;
>    ```
> 2. Copy the output and run it on the **new branch**.
> 3. From then on, use `npm run db:migrate` as usual (step 2 below). It
>    applies only the migrations the branch doesn't have yet, and records
>    them, so nothing is skipped or applied twice.

### 2. Create the database tables

```powershell
npm run db:migrate
```

### 3. Start a PDF processor

The lightweight pypdf processor is enough for development:

```powershell
cd src/services/pdf-processor-lite
pip install -r requirements.txt
$env:PDF_PROCESSOR_TOKEN = "<same value as in .env>"
$env:GEMINI_API_KEY = "<your Gemini key>"
uvicorn main:app --port 8000
```

`PDF_PROCESSOR_URL` defaults to `http://localhost:8000` in development. For
higher-quality extraction with Docling, see
[docs/DOCLING_LOCAL_SETUP.md](docs/DOCLING_LOCAL_SETUP.md).

### 4. Run the app

```powershell
npm run dev
```

Open http://localhost:3000. The admin dashboard is at `/admin`; set
`ADMIN_USERNAME` and `ADMIN_PASSWORD` in `.env` to use it.

## Testing

| Command | What it checks |
|---|---|
| `npm run lint` and `npx tsc --noEmit` | Lint and types |
| `npm test` | Unit tests: upload validation, extractor selection, Sentry privacy scrubbing |
| `npm run test:ownership` | Calls the real API routes as one user against another user's data. Needs `TEST_DATABASE_URL` pointing to a **non-production** database |
| `npm run eval:rag` | Retrieval quality: hit@1/3/5, MRR, and off-topic rejection. See [evals/README.md](evals/README.md) |

CI runs lint, types, unit tests, ownership tests and a production build on
every pull request, and builds and smoke-tests both processor images.

## Deployment

| Part | Where | Notes |
|---|---|---|
| Next.js app | Vercel | Set the production environment variables; `PDF_PROCESSOR_URL` must be `https://` |
| pypdf processor | Render (free plan) | Docker image `pdf-processor-lite`, published by CI on merges to `main` |
| Docling processor | An admin's computer | Optional; see [docs/DOCLING_LOCAL_SETUP.md](docs/DOCLING_LOCAL_SETUP.md) |
| Database | Neon | Production branch for Vercel; dev branch for local and preview deployments |

Deployment details for the processors are in
[src/services/pdf-processor/README.md](src/services/pdf-processor/README.md).
Pre-launch steps are in [LAUNCH_CHECKLIST.md](LAUNCH_CHECKLIST.md).

## More documentation

- [docs/DOCLING_LOCAL_SETUP.md](docs/DOCLING_LOCAL_SETUP.md): run Docling on
  your computer and connect it through a tunnel.
- [src/services/pdf-processor/README.md](src/services/pdf-processor/README.md):
  processor API, environment and deployment.
- [evals/README.md](evals/README.md): the RAG evaluation set and how to use it.
- [AUTH_SETUP.md](AUTH_SETUP.md): sign-in and Google Drive import setup.
- [SOFTWARE_ARCHITECTURE.md](SOFTWARE_ARCHITECTURE.md): detailed architecture
  notes.
- [LAUNCH_CHECKLIST.md](LAUNCH_CHECKLIST.md): operator checklist.

## Privacy and security

- Every user's documents, conversations and attachments are private to them.
  The ownership tests enforce this in CI.
- The PDF processors accept requests only with the shared
  `PDF_PROCESSOR_TOKEN`.
- Sentry error reports contain no IP addresses, cookies, headers, request
  bodies, breadcrumbs or user details.
- Users can delete their account and all their data from their profile page.
