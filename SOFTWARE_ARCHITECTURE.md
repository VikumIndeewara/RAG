# SOR Study Assistant — Software Architecture

> Reverse-engineered from the repository source, first on 2026-12-08 and last updated on 2026-12-13 (through PR #23: Drive subfolder import and service-account key handling). This document describes the checked-in implementation, not a target architecture. Deployment facts come from the CI workflows, Dockerfiles, README and docs in the repository; production environment values are not included. No secret values are included.

## 1. Project overview

SOR Study Assistant is a user-scoped study assistant for Statistics and Operations Research (SOR) course materials. Its core path is: ingest PDF course notes, split and embed their contents, retrieve relevant passages for a query, and generate a grounded answer with source references. The system prompt in `src/lib/ai/answer.ts` identifies the intended domain as the SOR course at the University of Peradeniya and restricts answers to statistics, operations research, mathematics, and computer science.

The application supports three related document flows:

1. **Workspace resources:** PDFs up to 20 MiB are processed, stored in PostgreSQL, and searchable across later chats and the resource-search page.
2. **Shared library (Google Drive bulk import):** an administrator imports every PDF in a shared Google Drive folder, including subfolders up to 5 levels deep and at most 500 PDFs per import. These documents have `user_id = NULL` and are searchable by every signed-in user.
3. **Chat attachments:** PDFs and JPEG/PNG/WebP/GIF images smaller than 5 MiB are attached to a conversation. PDFs are chunked and embedded separately from workspace documents; images are stored as bytes and sent to a vision-capable model.

There are two roles:

- **Signed-in users:** they see their own documents plus the shared library, and only their own conversations and attachments. User ownership is the central data-isolation boundary.
- **The administrator:** a single account configured by environment variables (`ADMIN_USERNAME`, `ADMIN_PASSWORD`), separate from Better Auth users. It signs in at `/admin/login` with an HMAC-signed cookie, and can see usage metrics, list and delete users and documents, run Drive imports and choose the PDF extractor.

There is no tenant hierarchy or per-document sharing beyond "own" and "shared with everyone".

### Main capabilities found

- Google and GitHub OAuth sign-in through Better Auth, when each provider's credentials are configured.
- Workspace PDF upload, duplicate detection by SHA-256 of exact file bytes, document storage, and chunk storage.
- Hybrid workspace retrieval using pgvector cosine similarity and PostgreSQL English full-text search.
- Resource search with up to 50 ranked results, one displayed entry per normalized document title, and pagination of 10 entries.
- RAG chat with saved conversations, message history, citations, source previews, follow-up query rewriting, and rolling conversation summaries.
- Conversation-scoped PDF and image attachments, with attachment-specific retrieval and image context.
- User-controlled AI model selection in settings, though the API currently exposes only one selectable primary model.
- Conversation deletion (one or all), inline PDF source preview, and private PDF byte-range delivery.
- Self-service account deletion from the profile page (Better Auth `deleteUser`), removing everything the user owns.
- Two PDF extractors with the same API: an always-on **pypdf** processor, and an optional **Docling** processor (layout, tables, OCR) that an administrator runs on their own computer behind a Cloudflare tunnel. Docling is used when it's preferred and online; otherwise uploads fall back to pypdf automatically.
- An admin dashboard: usage metrics and database storage meter, user and document lists with delete (in pop-up dialogs), Google Drive bulk import with progress and retry of failed files, and extractor settings.
- Production safeguards: per-user and per-IP rate limits, a global daily AI question cap, a public `/api/health` endpoint, privacy-scrubbed Sentry error reporting, and cross-user ownership tests in CI.
- A responsive UI for phone, tablet and desktop: navigation drawer, account menu (Profile, Sign out), full-screen source sheet on phones, keyboard-accessible dialogs.
- Persistent light/dark theme choice in browser local storage.

### Boundaries and architectural style

The project is a small **Next.js App Router monolith with route-handler APIs**, a shared Drizzle/PostgreSQL data layer, and two separate Python/FastAPI processing services (pypdf and Docling). Business orchestration is mostly in API route handlers and focused `src/lib` modules. User uploads, chat attachments and chat generation run synchronously within HTTP request lifetimes. The one long-running job, the Google Drive bulk import, runs as a durable **Vercel Workflow** (`src/workflows/bulk-drive-import.ts`): each Drive listing, save and PDF is a retryable step. There is no message broker, separate worker fleet, dedicated repository layer or general-purpose service bus.

The relational database also acts as the vector store using pgvector. The original workspace PDF and image attachment bytes are stored in PostgreSQL `bytea`; there is no object-storage integration. Both processors create 1,024-dimension embeddings with Gemini `gemini-embedding-001` by default, so search works the same whichever processor indexed a document.

## 2. Technology stack

Versions below are from `package.json`; ranges are shown as declared. Python dependencies are pinned in each processor's `requirements.txt` (`src/services/pdf-processor/` and `src/services/pdf-processor-lite/`), and both images use `python:3.12-slim`.

| Category | Technology | Version/configuration | Use in this application |
|---|---|---|---|
| Frontend/full stack | Next.js App Router | `16.4.6` | Pages, layouts, server route handlers, server-side environment and database access. |
| UI | React / React DOM | `19.3.0` | Client components, state and effect hooks, forms, session-aware views. |
| Styling | Tailwind CSS | `4.3.3` | Imported in `globals.css`; most page design is custom CSS. |
| CSS bundling | `@tailwindcss/turbopack` | `4.3.3` | Turbopack CSS loader configured in `next.config.ts`. |
| Language | TypeScript | `^5` | Application, API, schema, and provider code. |
| Language | Python | 3.12 (Docker base image `python:3.12-slim`) | PDF processing and embeddings services. |
| API service | FastAPI, Uvicorn, python-multipart | `0.165.0`, `0.55.0`, `0.0.34` | Processor endpoints (`/`, `/process-pdf`, `/extract-pdf`, `/embed`, `/embed-batch`), multipart upload, `X-Processor-Token` check. |
| PDF parsing (full) | Docling | `2.154.0` | Layout, tables and OCR in `src/services/pdf-processor/` (Docker image with models baked in at build time). |
| PDF parsing (lite) | pypdf | `7.3.1` | Text-only extraction in `src/services/pdf-processor-lite/`; small enough for a 512 MB host. |
| Chunking | Docling `HybridChunker` / lite token chunker | Docling: 1,000-token target; lite: 500-token chunks | Structure-aware chunks with headings and pages (Docling); line-based chunks with page numbers (lite). |
| Tokenization | `tiktoken` | `0.14.0` | Counts tokens with the `text-embedding-3-small` encoding for chunk sizing in both processors. |
| Python AI clients | `google-genai`, `openai` | `3.8.0`, `3.62.2` | Gemini embeddings (default); OpenAI-compatible embeddings as an alternative provider. |
| Background jobs | Vercel Workflow (`workflow`) | `^5.9.0`; `withWorkflow` in `next.config.ts` | Durable Google Drive bulk import: each step retries independently and resumes after restarts. |
| Error tracking | Sentry (`@sentry/nextjs`) | `11.27.0` | Server and client error reporting when `NEXT_PUBLIC_SENTRY_DSN` is set; personal data is scrubbed before sending. |
| Google Drive | Drive API v3 over `fetch` | Service-account JWT (RS256) signed with `node:crypto` | Lists folders and downloads PDFs for bulk import; read-only scope. |
| Database | PostgreSQL on Neon | Separate production and dev branches | Auth, documents, chunks, conversations, messages, attachments, imports, settings, rate-limit events. |
| Vector search | pgvector | PostgreSQL extension `vector` | `vector(1024)` columns, cosine distance, HNSW indexes. |
| Database access | Drizzle ORM | `^1.0.0-rc.6` | Typed schemas, relational queries, raw parameterized SQL for hybrid retrieval and byte ranges. |
| Serverless DB driver | `@neondatabase/serverless` | `^1.2.1` | Used via `drizzle-orm/neon-http` for Neon's HTTP connection. |
| Schema/migrations | Drizzle Kit | `^1.0.0-rc.6` | Configured with `drizzle.config.ts`; scripts expose migrate, generate, push, and studio. Migration layout has caveats documented below. |
| Authentication | Better Auth | `^1.7.28` | Database-backed sessions/accounts, OAuth providers, Next.js route handler integration, React session client. |
| Input/config validation | Zod and `@t3-oss/env-nextjs` | `^4.6.7`, `^0.13.11` | Validates server environment variables. Request validation is mostly hand-written in route handlers. |
| LLM API | Groq OpenAI-compatible Chat Completions | Fixed URL in `src/lib/ai/models.ts`; primary `openai/gpt-oss-120b` | Answer generation, query rewriting, conversation summarization. Accessed with `fetch`, not an SDK. |
| LLM API | Gemini OpenAI-compatible endpoint | Fixed Google Generative Language URL; fallback `gemini-3.8-flash` | Automatic fallback and current image-answer path. Accessed with `fetch`. |
| Embedding API | Gemini `gemini-embedding-001` | `EMBEDDING_PROVIDER=gemini` (default), 1,024 dimensions, re-normalized after truncation | Used by both processors for ingestion and query embeddings. `EMBEDDING_PROVIDER=openai-compatible` switches to an OpenAI-compatible endpoint (e.g. a local LM Studio model); every stored vector must come from the same model. |
| Markdown | `react-markdown`, `remark-gfm` | `^10.1.0`, `^4.0.1` | Assistant response rendering and GitHub-flavored Markdown. |
| Math rendering | `remark-math`, `rehype-katex`, KaTeX | `^6.0.1`, `^7.0.1`, `^0.19.1` | Markdown math parsing and KaTeX rendering. Delimiters `\(...\)` and `\[...\]` are normalized in `markdown-content.tsx`. |
| Browser/API transport | Fetch, `XMLHttpRequest`, `FormData` | Browser built-ins | JSON APIs, multipart uploads, and progress reporting for the workspace upload screen. |
| OAuth integrations | Google, GitHub | Credentials are optional server env | OAuth only; enabled conditionally in `src/lib/auth/auth.ts`. |
| Hosting/deployment | Vercel (Next.js), Render (pypdf processor), Docker Hub images | `Dockerfile` per processor; images built and pushed by `.github/workflows/processor-image.yml` | Production on Vercel with a preview deployment per PR. The Docling image runs on an administrator's computer behind a Cloudflare quick tunnel (`scripts/docling.ps1`, `docs/DOCLING_LOCAL_SETUP.md`). |
| CI | GitHub Actions | `.github/workflows/ci.yml`, `processor-image.yml` | Typecheck, lint, unit tests, ownership tests against a test database, Next build, Python syntax check, processor image build and smoke test. CodeRabbit reviews pull requests. |

### Other direct development dependencies

`dotenv ^18.0.10`, `eslint ^9`, `eslint-config-next 16.4.6`, `tsx ^4.23.15`, `@types/node ^20`, `@types/react ^19`, `@types/react-dom ^19`, and `babel-plugin-react-compiler 1.0.0` are declared. `next.config.ts` enables `reactCompiler`, `cacheComponents`, and `partialPrefetching`.

### Provider/model details

- The active embedding implementation is `embeddings.py`, identical in both processors (CI checks that the lite copy matches). `EMBEDDING_PROVIDER` selects `gemini` (default; `GEMINI_API_KEY` or `GOOGLE_API_KEY`, model `EMBEDDING_MODEL` defaulting to `gemini-embedding-001`, 1,024-dimension output re-normalized because Gemini only normalizes full 3,072-dimension vectors; each request is tried up to 4 times on a timeout, 429 or 5xx) or `openai-compatible` (an OpenAI-compatible endpoint at `EMBEDDING_BASE_URL`, default local LM Studio at port 1235 with model `text-embedding-qwen3-embedding-0.6b`; the `lm-studio` key string is a local placeholder, not a credential).
- `src/services/pdf-processor/embeddings101.py` is a fully commented earlier implementation and is inactive.
- LLM calls use OpenAI-compatible request/response shapes. The provider URLs and model IDs (`openai/gpt-oss-120b` on Groq, `gemini-3.8-flash` fallback) are hard-coded in `src/lib/ai/models.ts`.

## 3. System architecture

### High-level system diagram

```mermaid
flowchart LR
  U[Student browser]
  A[Admin browser]
  N[Next.js App Router UI and API on Vercel]
  W[Vercel Workflow: Drive import]
  BA[Better Auth]
  DB[(Neon PostgreSQL with pgvector)]
  P[pypdf processor on Render]
  D[Docling processor on admin PC via Cloudflare tunnel]
  E[Gemini embeddings]
  G[Groq Chat Completions]
  GE[Gemini OpenAI-compatible endpoint]
  O[Google and GitHub OAuth]
  GD[Google Drive API]
  S[Sentry]

  U -->|Pages, JSON, multipart| N
  A -->|Admin cookie| N
  U -->|OAuth sign-in| BA
  N --> BA
  BA <--> DB
  BA <--> O
  N <--> DB
  N -->|/process-pdf, /embed| P
  N -.->|when preferred and online| D
  N -->|start import| W
  W --> GD
  W -->|/extract-pdf, /embed-batch| P
  W -.-> D
  W --> DB
  P --> E
  D --> E
  N -->|answer, rewrite, summary| G
  N -->|fallback or image answer| GE
  N -.->|scrubbed errors| S
```

The browser does not call PostgreSQL, Groq, Gemini, Google Drive or the processors directly. It calls Next.js endpoints; server routes enforce session, admin and ownership checks, call libraries, and persist results. The processors are separate services reached over HTTPS with a shared `X-Processor-Token`.

### Component interaction diagram

```mermaid
flowchart TB
  subgraph Browser
    Chat[Chat page]
    Search[Resource search page]
    Upload[Upload page]
    AuthUI[Auth and profile pages]
    AdminUI[Admin dashboard]
    Preview[Markdown and source preview components]
  end

  subgraph NextServer[Next.js server]
    Routes[App Router API handlers]
    Auth[Better Auth configuration]
    Retrieval[Hybrid retrieval module]
    AttachSearch[Attachment vector search]
    Memory[Conversation memory and rewrite modules]
    Answer[Grounded answer module]
    PDFStore[Private PDF range storage module]
    Extraction[Extractor selection and fallback]
    RateLimit[Rate limiter]
    AdminAuth[Admin session check]
    Workflow[Drive import workflow]
    ORM[Drizzle database client]
  end

  DB[(Neon PostgreSQL and pgvector)]
  Processor[pypdf or Docling processor]
  Embed[Gemini embeddings]
  LLM[Groq and Gemini]
  Drive[Google Drive API]

  Chat --> Routes
  Search --> Routes
  Upload --> Routes
  AdminUI --> Routes
  AuthUI --> Auth
  Routes --> RateLimit
  Routes --> AdminAuth
  Routes --> Extraction
  Routes --> Workflow
  Extraction --> Processor
  Workflow --> Drive
  Workflow --> Extraction
  Workflow --> ORM
  RateLimit --> ORM
  Preview --> Routes
  Routes --> Auth
  Routes --> Retrieval
  Routes --> AttachSearch
  Routes --> Memory
  Routes --> Answer
  Routes --> PDFStore
  Routes --> ORM
  Retrieval --> Processor
  AttachSearch --> Processor
  Routes --> Processor
  Processor --> Embed
  Retrieval --> ORM
  AttachSearch --> ORM
  Memory --> ORM
  Answer --> LLM
  ORM --> DB
  Auth --> DB
  PDFStore --> DB
```

### Architectural components

| Component | Responsibility | Evidence |
|---|---|---|
| App Router UI | Chat, search, upload, OAuth entry, profile with account deletion, admin dashboard, responsive previews and local UI state | `src/app/page.tsx`, `src/app/resources/search/resource-search-page.tsx`, `src/app/upload/upload-page.tsx`, `src/app/auth/page.tsx`, `src/app/profile/page.tsx`, `src/app/admin/*` |
| API route handlers | Authenticate requests, rate-limit, validate payloads, coordinate DB/service calls, return JSON or PDF bytes | `src/app/api/**/route.ts` |
| Auth | Better Auth instance with Drizzle adapter, conditional Google/GitHub providers, Next cookie plugin, `deleteUser` enabled | `src/lib/auth/auth.ts`, `auth-client.ts`; route adapter `src/app/api/auth/[...all]/route.ts` |
| Admin auth | Env-configured credentials, HMAC-signed 8-hour `sor-admin-session` cookie (httpOnly, sameSite strict, secure in production), constant-time comparisons | `src/lib/auth/admin-auth.ts`, `admin-request.ts` |
| Rate limiting | Postgres-backed sliding windows via the `consume_rate_limit` SQL function; per user or hashed IP, plus a global daily AI question cap | `src/lib/rateLimit/rate-limit.ts` |
| Retrieval | Query vectorization, semantic and lexical candidate generation, weighted ranking, metadata shaping; includes the user's own and shared (`user_id IS NULL`) documents | `src/lib/retrieval/embedding.ts`, `src/lib/retrieval/search.ts` |
| Chat AI | Conversation-aware query rewrite, grounded prompt construction, LLM fallback, citation cleanup | `src/lib/chat/*`, `src/lib/ai/*` |
| Extractor selection | Reads the preferred extractor and Docling URL from `app_settings`, health-checks Docling, falls back to pypdf (also mid-request on connection or gateway errors) | `src/lib/processor/extraction.ts`, `extraction-rules.ts`, `client.ts` |
| Drive import | Durable workflow: breadth-first folder walk with depth/file limits, PDF download, extraction, embedding, persistence, per-file retries | `src/workflows/bulk-drive-import.ts`, `src/lib/bulkUpload/*` |
| Observability | Sentry init on server and client, event scrubbing, `reportError` helper | `src/instrumentation.ts`, `src/instrumentation-client.ts`, `src/lib/observability/*` |
| Database | Auth and application records, bytea files, vectors, JSONB message metadata | `src/app/db/*` |
| PDF processors | PDF validation, Docling or pypdf parsing, chunking, embedding generation | `src/services/pdf-processor/*`, `src/services/pdf-processor-lite/*` |
| Storage helper | Owner-or-shared PDF metadata and range reads from PostgreSQL | `src/lib/storage/pdf-storage.ts` |

### Deployment architecture

```mermaid
flowchart TB
  Browser[User and admin browsers]
  subgraph Vercel
    Next[Next.js production deployment]
    Preview[Preview deployment per pull request]
    WF[Vercel Workflow runs]
  end
  subgraph Neon
    Prod[(production branch)]
    Dev[(dev branch)]
  end
  Render[pypdf processor on Render, Docker Hub image]
  AdminPC[Docling container on an admin PC]
  Tunnel[Cloudflare quick tunnel, *.trycloudflare.com]
  Gemini[Gemini API: embeddings and fallback chat]
  Groq[Groq API]
  Drive[Google Drive API]
  Sentry[Sentry]

  Browser --> Next
  Browser --> Preview
  Next --> Prod
  Preview --> Dev
  Next --> WF
  WF --> Prod
  WF --> Drive
  Next --> Render
  Next -.-> Tunnel --> AdminPC
  Render --> Gemini
  AdminPC --> Gemini
  Next --> Groq
  Next --> Gemini
  Next -.-> Sentry
```

- **Next.js** runs on Vercel. Production uses the Neon **production** branch. Preview deployments and local development use a separate **dev** branch, so tests, migrations and scripts never touch production data.
- **pypdf processor:** always on (e.g. Render free tier), set by `PDF_PROCESSOR_URL`, which must be `https://` in production.
- **Docling processor:** optional. An administrator runs the `vikumz2k/pdf-processor` image locally and exposes it through a Cloudflare quick tunnel; `scripts/docling.ps1 start|status|stop` automates this. The tunnel URL changes each time it starts and is pasted into the admin dashboard, which stores it in `app_settings`.
- **Images:** both processor images are built, smoke-tested and (on `main`) pushed to Docker Hub by `processor-image.yml`. Render redeploys the lite image through a deploy hook.
- **Migrations:** applied with `npm run db:migrate` (drizzle-kit). Production changes are applied deliberately, before the code that needs them is deployed.

## 4. Project structure

```text
.
├── src/
│   ├── app/
│   │   ├── page.tsx                         # Main chat UI and client orchestration
│   │   ├── layout.tsx                       # Root metadata, global CSS, ThemeProvider
│   │   ├── globals.css, chat.css            # Shared and chat UI styles
│   │   ├── global-error.tsx                 # Root error boundary (reports to Sentry)
│   │   ├── auth/page.tsx                    # OAuth entry screen
│   │   ├── profile/page.tsx                 # Profile, sign-out, Delete account dialog
│   │   ├── upload/page.tsx                  # Upload metadata; delegates UI to upload-page.tsx
│   │   ├── upload/upload-page.tsx           # PDF selection, progress, /api/upload client
│   │   ├── resources/search/                 # Responsive resource search page and CSS
│   │   ├── admin/                            # Admin login, dashboard, records dialogs, extractor settings
│   │   ├── api/
│   │   │   ├── auth/[...all]/route.ts       # Better Auth Next handler (incl. delete-user)
│   │   │   ├── upload/route.ts              # Workspace PDF ingestion endpoint
│   │   │   ├── upload/upload-validation.ts  # Shared upload validation/processor payload parser
│   │   │   ├── chat/search/route.ts          # Chat RAG orchestration
│   │   │   ├── chat/models/route.ts          # Available model endpoint
│   │   │   ├── chat/conversations/           # List/delete all and item GET/DELETE
│   │   │   ├── chat/attachments/route.ts     # Attachment POST/DELETE
│   │   │   ├── resources/search/route.ts      # Workspace search endpoint
│   │   │   ├── documents/[documentId]/file/  # Owner-or-shared PDF stream/range endpoint
│   │   │   ├── health/route.ts               # Public health check (?db=1 adds the database)
│   │   │   └── admin/                        # login, logout, overview, users, documents, imports, extraction
│   │   └── db/                               # Drizzle schemas, relations, Neon client
│   ├── components/
│   │   ├── markdown-content.tsx              # Markdown, math, citation links
│   │   ├── source-preview-panel.tsx          # Web/PDF preview, modal sheet on phones
│   │   ├── extraction-badge.tsx              # Shows which extractor indexed a document
│   │   ├── theme-provider.tsx                # Persistent light/dark theme context
│   │   └── brand-logo.tsx                    # Shared public logo component
│   ├── data/                                 # Server/client environment validation
│   ├── lib/
│   │   ├── ai/                               # Model config and grounded answer generation
│   │   ├── auth/                             # Better Auth server/client, admin auth
│   │   ├── bulkUpload/                       # Drive API client, folder walk, private-key normalizer
│   │   ├── chat/                             # Memory, summary, standalone question
│   │   ├── chat-attachments/                 # Attachment vector search/context formatting
│   │   ├── observability/                    # Sentry options, event scrubbing, reportError
│   │   ├── processor/                        # Processor client, extractor selection and fallback
│   │   ├── rateLimit/                        # Postgres-backed rate limiter
│   │   ├── retrieval/                        # Embedding proxy and hybrid search
│   │   └── storage/                          # Owner-or-shared PDF range reads
│   ├── workflows/bulk-drive-import.ts        # Vercel Workflow for Google Drive imports
│   ├── instrumentation.ts, instrumentation-client.ts  # Sentry init
│   ├── services/pdf-processor/               # FastAPI + Docling service (Docker)
│   ├── services/pdf-processor-lite/          # FastAPI + pypdf service (Docker)
│   └── db/migrations/                        # Nested SQL migration folders and snapshots
├── tests/ownership.test.ts                   # Cross-user isolation tests (real test database)
├── evals/                                    # RAG retrieval eval cases and baseline
├── scripts/                                  # rag-eval, reembed-chunks, docling.ps1 helper
├── docs/DOCLING_LOCAL_SETUP.md               # Running Docling locally behind a tunnel
├── .github/workflows/                        # CI and processor image pipelines
├── public/                                   # Static assets; includes ZeeStarLogo.jpg
├── drizzle.config.ts                         # Drizzle Kit PostgreSQL config
├── next.config.ts                            # Next/Turbopack/React compiler, withWorkflow
├── package.json                              # Scripts and direct npm dependencies
├── AUTH_SETUP.md                             # OAuth setup notes
├── LAUNCH_CHECKLIST.md                       # Pre-launch operational checklist
└── README.md                                 # Project overview and local setup
```

There is no dedicated `hooks/`, separate worker fleet, queue, repository, or domain-service directory. Schemas live in `src/app/db/schemas/` (auth, document, chunk, conversation, chat-attachment, bulk-import, app-settings, rate-limit) and are re-exported by `src/app/db/schema.ts`. `embeddings101.py` is commented-out legacy code, and `parser.py` exposes a parse helper that is not called by `main.py` (the active endpoint calls the shared `converter` directly).

## 5. Database architecture

### Database technology and data model

The application uses PostgreSQL accessed through Drizzle's Neon HTTP driver (`drizzle-orm/neon-http`). The schema enables pgvector and stores 1,024-dimensional vectors in the same database as users, documents, and conversations. The schema definitions in `src/app/db/*.ts` are the current application model; migrations may not form a clean, reproducible chain (see migration caveat below).

All dates use SQL `timestamp` columns. Foreign keys to users and parent rows generally use `ON DELETE CASCADE`, so deleting a `user` row removes their sessions, accounts, documents, chunks, conversations and attachments in one statement. There are no explicit role enums, check constraints for message or status values, unique chunk positions, or resource ACL tables; "shared with everyone" is expressed as `documents.user_id IS NULL`.

The database has 14 tables: 4 Better Auth tables, 6 for documents, chats and attachments, and 4 operational tables (`bulk_import_batches`, `bulk_import_files`, `app_settings`, `rate_limit_events`).

### Tables and columns

#### `user` (Better Auth)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Better Auth user identifier. |
| `name` | text | required | Display name. |
| `email` | text | required, unique | Login identity. |
| `email_verified` | boolean | required, default `false` | Provider/account verification state. |
| `image` | text | nullable | Profile image URL. |
| `created_at` | timestamp | required, default `now()` | Creation time. |
| `updated_at` | timestamp | required, default `now()` | Update time. |

#### `session` (Better Auth)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Session ID. |
| `expires_at` | timestamp | required | Expiry. |
| `token` | text | required, unique | Session token. |
| `created_at`, `updated_at` | timestamp | required, default `now()` | Audit timestamps. |
| `ip_address`, `user_agent` | text | nullable | Session metadata. |
| `user_id` | text | required, FK → `user.id`, cascade | Owning user. |

Index: `session_user_id_idx(user_id)`.

#### `account` (Better Auth OAuth/account linkage)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Account row ID. |
| `account_id`, `provider_id` | text | required | External account/provider identifiers. |
| `user_id` | text | required, FK → `user.id`, cascade | Owning user. |
| `access_token`, `refresh_token`, `id_token` | text | nullable | OAuth tokens. |
| `access_token_expires_at`, `refresh_token_expires_at` | timestamp | nullable | Token expiries. |
| `scope`, `password` | text | nullable | Provider scopes / Better Auth credential field. Password auth UI is not implemented. |
| `created_at`, `updated_at` | timestamp | required, default `now()` | Audit timestamps. |

Index: `account_user_id_idx(user_id)`. No compound unique index on provider/account ID is declared in this schema.

#### `verification` (Better Auth)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Verification row ID. |
| `identifier`, `value` | text | required | Verification target/token data. |
| `expires_at` | timestamp | required | Expiry. |
| `created_at`, `updated_at` | timestamp | nullable, default `now()` | Timestamps. |

Index: `verification_identifier_idx(identifier)`. No user FK is declared.

#### `documents` (workspace resources and shared library)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Document ID. |
| `user_id` | text | nullable, FK → `user.id`, cascade | Owner scope. `NULL` means a shared document (Drive import), visible to every signed-in user. |
| `title` | text | required | UI title; PDF basename without `.pdf`. |
| `original_filename` | text | required | Original upload name and download filename. |
| `source_url` | text | nullable | External source URL. Drive imports set `https://drive.google.com/file/d/{id}/view`; user uploads leave it empty. |
| `drive_file_id` | text | nullable, unique | Google Drive file ID for imported documents, so a file is imported once across all batches. |
| `status` | text | required, default `indexed` | `processing` while a Drive import writes chunks, then `indexed`. Retrieval only uses `indexed` documents. |
| `source_data` | bytea | nullable | Original PDF bytes. |
| `content_hash` | text | nullable, unique with owner | SHA-256 of file bytes for deduplication. |
| `page_count` | integer | nullable | Processor-reported PDF page count. |
| `extraction_method` | text | nullable | `docling` or `pypdf`, shown as a badge in the UI; null for non-PDFs. |
| `created_at` | timestamp | required, default `now()` | Upload time. |

Indexes: `documents_user_id_idx(user_id)`, unique `documents_user_content_hash_unique(user_id, content_hash)` and unique `documents_drive_file_id_unique(drive_file_id)`. PostgreSQL unique indexes allow multiple NULL values.

#### `chunks` (workspace document passages)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Passage ID. |
| `user_id` | text | nullable, FK → `user.id`, cascade | Owner filter; active upload fills it. Legacy rows may be null and are excluded from scoped search. |
| `document_id` | text | nullable, FK → `documents.id`, cascade | Parent resource; active upload fills it. |
| `start_position` | integer | nullable | Processor chunk index. |
| `page_start`, `page_end` | integer | nullable | Source PDF page range. |
| `heading_path` | text[] | required, default `{}` | Docling heading hierarchy. |
| `embedding` | vector(1024) | required | pgvector embedding. |
| `text` | text | required | Passage content. |
| `created_at`, `updated_at` | timestamp | required, default `now()` | Timestamps. |

Indexes: `chunks_user_id_idx`, `chunks_document_id_idx`, HNSW `embedding_index` using `vector_cosine_ops`. Migration `20261204210000_add_retrieval_metadata` also creates a GIN expression index on `to_tsvector('english', text)`, but that index is not declared in the current Drizzle schema.

#### `conversations`

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Conversation ID. |
| `user_id` | text | required, FK → `user.id`, cascade | Owner. |
| `topic` | text | required | Sidebar title; initially the first question truncated to 120 characters. |
| `memory_summary` | text | nullable | Rolling summary of older messages. |
| `summarized_message_count` | integer | required, default `0` | Count of message rows incorporated into summary. |
| `created_at`, `updated_at` | timestamp | required, default `now()` | Ordering/updated time. |

Index: `conversations_user_updated_idx(user_id, updated_at)`.

#### `conversation_messages`

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Message ID. |
| `conversation_id` | text | required, FK → `conversations.id`, cascade | Parent conversation. |
| `role` | text | required | Runtime values `user` and `assistant`; no DB enum/check constraint. |
| `content` | text | required | User question or assistant answer. |
| `model` | text | nullable | Model recorded for assistant answer. |
| `metadata` | jsonb | nullable | Typed in TS as `{ results: unknown[]; citations: unknown[] }`; used to restore/search source citations. |
| `created_at` | timestamp | required, default `now()` | Message order. |

Index: `conversation_messages_conversation_created_idx(conversation_id, created_at)`.

#### `chat_attachments`

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Attachment ID. |
| `user_id` | text | required, FK → `user.id`, cascade | Owner. |
| `conversation_id` | text | nullable, FK → `conversations.id`, cascade | Null while staged before first message; otherwise conversation. |
| `filename` | text | required | Uploaded filename. |
| `mime_type` | text | required, default `application/pdf` | PDF or supported image type. |
| `image_data` | bytea | nullable | Raw image bytes. PDF bytes are not stored in this table. |
| `extraction_method` | text | nullable | `docling` or `pypdf` for PDF attachments. |
| `created_at` | timestamp | required, default `now()` | Upload time. |

Index: `chat_attachments_user_created_idx(user_id, created_at)`.

#### `chat_attachment_chunks`

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Attachment passage ID. |
| `attachment_id` | text | required, FK → `chat_attachments.id`, cascade | Parent PDF attachment. |
| `user_id` | text | required, FK → `user.id`, cascade | Repeated owner scope. |
| `chunk_index` | integer | required | Chunk order. |
| `page_start`, `page_end` | integer | nullable | PDF page range. |
| `heading_path` | text[] | required, default `{}` | Docling headings. |
| `embedding` | vector(1024) | required | Attachment vector. |
| `text` | text | required | Passage content. |
| `created_at` | timestamp | required, default `now()` | Creation time. |

Indexes: `chat_attachment_chunks_user_idx`, `chat_attachment_chunks_attachment_idx`, and HNSW `chat_attachment_chunks_embedding_idx` using cosine operators.

#### `bulk_import_batches` (one Google Drive import)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Batch ID. |
| `folder_id`, `folder_name` | text | required | Shared Drive folder being imported. |
| `status` | text | required, default `queued` | `queued`, `processing`, `completed`, `completed_with_errors` or `failed`. |
| `active` | boolean | required, default `false` | True while running; a partial unique index allows only one active import. |
| `total_files`, `indexed_files`, `failed_files`, `skipped_files` | integer | required, default `0` | Progress counters shown in the dashboard. `total_files` updates during the folder scan. |
| `workflow_run_id` | text | nullable | Vercel Workflow run ID. |
| `scan_note` | text | nullable | Set when the scan hit a limit (500 PDFs, or folders deeper than 5 levels); shown in the dashboard. |
| `created_at`, `updated_at` | timestamp | required, default `now()` | Timestamps. |

Indexes: `bulk_import_batches_created_at_idx(created_at)` and partial unique `bulk_import_batches_one_active_unique(active) WHERE active = true`.

#### `bulk_import_files` (one PDF found in an import)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Row ID. |
| `batch_id` | text | required, FK → `bulk_import_batches.id`, cascade | Parent import. |
| `drive_file_id` | text | required, unique with batch | Drive file ID; a PDF listed in two folders is stored once per batch. |
| `filename`, `mime_type` | text | required | Drive file name and type (`application/pdf`). |
| `folder_path` | text | nullable | Subfolder path below the imported folder, e.g. `1000L/1stSEM`; null at the top level. Shown next to failed files. |
| `status` | text | required, default `pending` | `pending`, `processing`, `indexed`, `skipped` (already imported elsewhere) or `failed`. |
| `document_id` | text | nullable, FK → `documents.id`, set null | The resulting shared document. |
| `attempt_count` | integer | required, default `0` | Processing attempts (max 3 per run). |
| `error` | text | nullable | Last failure message for the dashboard. |
| `updated_at` | timestamp | required, default `now()` | Last change. |

Indexes: `bulk_import_files_batch_status_idx(batch_id, status)` and unique `bulk_import_files_batch_drive_file_unique(batch_id, drive_file_id)`.

#### `app_settings` (admin-editable settings)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `key` | text | PK | Setting name. Currently only `pdf_extraction`. |
| `value` | jsonb | required | For `pdf_extraction`: `{ preferredMethod: "docling" \| "pypdf", doclingUrl }`. |
| `updated_at` | timestamp | required, default `now()` | Last change. |

If the row is missing or unreadable, uploads use pypdf.

#### `rate_limit_events` (sliding-window rate limits)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK | Event ID. |
| `action` | text | required | `search`, `chat`, `upload`, `admin_login` or `ai_questions`. |
| `requester_key` | text | required | `user:<sha256(user id)>`, `ip:<sha256(ip)>`, or a global key for the daily AI cap. No raw IDs or IPs are stored. |
| `created_at` | timestamp | required, default `now()` | Event time. |

Indexes: `(action, requester_key, created_at)` and `(created_at)`. Rows are written and pruned by the `consume_rate_limit(...)` SQL function, which takes a per-requester advisory lock so concurrent requests can't exceed the limit. There is no FK to `user`; a user's events are deleted explicitly when the account is deleted.

### Entity relationship diagram

```mermaid
erDiagram
  user ||--o{ session : has
  user ||--o{ account : links
  user ||--o{ documents : owns
  user o|--o{ chunks : scopes
  documents o|--o{ chunks : contains
  user ||--o{ conversations : owns
  conversations ||--o{ conversation_messages : contains
  user ||--o{ chat_attachments : owns
  conversations o|--o{ chat_attachments : groups
  chat_attachments ||--o{ chat_attachment_chunks : contains
  user ||--o{ chat_attachment_chunks : scopes
  bulk_import_batches ||--o{ bulk_import_files : contains
  documents o|--o{ bulk_import_files : "produced by"

  user {
    text id PK
    text name
    text email UK
    boolean email_verified
    text image
    timestamp created_at
    timestamp updated_at
  }
  session {
    text id PK
    timestamp expires_at
    text token UK
    text user_id FK
    text ip_address
    text user_agent
    timestamp created_at
    timestamp updated_at
  }
  account {
    text id PK
    text account_id
    text provider_id
    text user_id FK
    text access_token
    text refresh_token
    text id_token
    timestamp access_token_expires_at
    timestamp refresh_token_expires_at
    text scope
    text password
    timestamp created_at
    timestamp updated_at
  }
  verification {
    text id PK
    text identifier
    text value
    timestamp expires_at
    timestamp created_at
    timestamp updated_at
  }
  documents {
    text id PK
    text user_id FK
    text title
    text original_filename
    text source_url
    text drive_file_id UK
    text status
    bytea source_data
    text content_hash
    integer page_count
    text extraction_method
    timestamp created_at
  }
  chunks {
    text id PK
    text user_id FK
    text document_id FK
    integer start_position
    integer page_start
    integer page_end
    text_array heading_path
    vector_1024 embedding
    text text
    timestamp created_at
    timestamp updated_at
  }
  conversations {
    text id PK
    text user_id FK
    text topic
    text memory_summary
    integer summarized_message_count
    timestamp created_at
    timestamp updated_at
  }
  conversation_messages {
    text id PK
    text conversation_id FK
    text role
    text content
    text model
    jsonb metadata
    timestamp created_at
  }
  chat_attachments {
    text id PK
    text user_id FK
    text conversation_id FK
    text filename
    text mime_type
    bytea image_data
    text extraction_method
    timestamp created_at
  }
  chat_attachment_chunks {
    text id PK
    text attachment_id FK
    text user_id FK
    integer chunk_index
    integer page_start
    integer page_end
    text_array heading_path
    vector_1024 embedding
    text text
    timestamp created_at
  }
  bulk_import_batches {
    text id PK
    text folder_id
    text folder_name
    text status
    boolean active
    integer total_files
    integer indexed_files
    integer failed_files
    integer skipped_files
    text workflow_run_id
    text scan_note
    timestamp created_at
    timestamp updated_at
  }
  bulk_import_files {
    text id PK
    text batch_id FK
    text drive_file_id
    text filename
    text mime_type
    text folder_path
    text status
    text document_id FK
    integer attempt_count
    text error
    timestamp updated_at
  }
  app_settings {
    text key PK
    jsonb value
    timestamp updated_at
  }
  rate_limit_events {
    text id PK
    text action
    text requester_key
    timestamp created_at
  }
```

`verification`, `app_settings` and `rate_limit_events` have no FKs. `documents.user_id` (shared documents), `chunks.user_id`, `chunks.document_id`, `chat_attachments.conversation_id` and `bulk_import_files.document_id` are nullable by schema. The ERD uses optional cardinalities for those relations. Cascade behavior is defined in the FK declarations/migrations.

### Data integrity, normalization, and key queries

- The model is relational and mostly normalized: document metadata is separated from passage rows; conversation metadata is separated from messages; attachments are separated from PDF chunks.
- Embeddings are stored in the same row as each passage, avoiding a separate vector service and enabling ownership/source joins in one SQL query.
- `searchRelevantChunks` performs a parameterized CTE query: creates a query vector and `plainto_tsquery('english')`; retrieves up to 100 nearest vectors and up to 100 full-text matches for the user; unions candidate IDs; joins chunks/documents with owner predicates; computes scores; filters semantic similarity; sorts by final score.
- `searchChatAttachmentChunks` scopes by both user and selected attachment IDs, ranks within each attachment, returns at most four passages per PDF and at most twelve overall. It uses cosine distance only, with no minimum similarity threshold.
- Conversation list orders by `(user_id, updated_at desc)`. Conversation detail orders messages by creation time. Deletion routes explicitly delete messages before deleting conversation rows even though the FK cascades.
- Workspace PDF deduplication uses `(user_id, content_hash)`; exact-byte equality only. The migration backfill assigns hashes to only the first row per duplicate group; other historical duplicates are left with NULL hashes (unique indexes allow multiple NULLs).
- There is no separate `resources` table. “Resource” in the UI refers to `documents` and their `chunks`.
- Retrieval and the PDF file endpoint use the predicate `(user_id = <current user> OR user_id IS NULL)`, so the shared library is readable by every signed-in user but only the administrator can delete it.
- Drive imports deduplicate on `documents.drive_file_id` (globally) and on `(batch_id, drive_file_id)` within a batch; a file already indexed by an earlier import is marked `skipped`.

### Migration history and caveat

Migrations live in `src/db/migrations/<timestamp>_<name>/migration.sql` (19 folders as of this update) and are applied with `npm run db:migrate`, which records each one in `drizzle.__drizzle_migrations`.

| Migration | Adds |
|---|---|
| `20261127191841_spotty_excalibur` … `20261207150000_add_chat_attachment_images` | Auth tables, pgvector chunks, document ownership and retrieval metadata, original PDF bytes, content hash, conversations, messages and memory summaries, chat attachments and images. |
| `20261208120000_bulk_drive_import` | `bulk_import_batches`, `bulk_import_files`, `documents.drive_file_id`, `documents.status`, nullable `documents.user_id`. |
| `20261209120000_add_rate_limits` | `rate_limit_events` and the `consume_rate_limit` function. |
| `20261211120000_pdf_extraction_methods` | `app_settings`; `extraction_method` on documents and chat attachments (existing PDFs backfilled as `docling`). |
| `20261212120000_scope_rate_limit_cleanup` | Prunes expired events per action and requester, so a short window can't erase a longer window's events. |
| `20261212130000_drop_global_rate_limit_sweep` | Removes the global 7-day sweep (could delete live events and deadlock). |
| `20261213120000_drive_import_folder_paths` | `bulk_import_files.folder_path`, `bulk_import_batches.scan_note`. |

Neon dev branches: a normal branch copies production data; a schema-only branch has the tables but an empty migration history, so the README describes copying production's `drizzle.__drizzle_migrations` rows onto it before running `db:migrate`.

Two empty migration directories (`20261203153000_retrieval_engine`, `20261203154500_document_page_count`) are present in the working tree but no SQL files were found inside them.

There is an important migration consistency concern: `20261204210000_add_retrieval_metadata/migration.sql` creates `documents` and adds chunk columns using `IF NOT EXISTS`; `20261205174041_slow_ares/migration.sql` then repeats `CREATE TABLE documents` and several `ALTER TABLE chunks ADD COLUMN` statements without `IF NOT EXISTS`. Sequentially applying both to a database that received the earlier DDL would fail. Migration folders are nested (Drizzle Kit v1 layout, no `meta/_journal.json`). Production and the dev branch have their history recorded in `drizzle.__drizzle_migrations` (20 rows after `20261213120000_drive_import_folder_paths`), so `db:migrate` applies only new migrations there; a brand-new empty database should not be assumed to migrate cleanly from these files alone.

## 6. End-to-end data flows

### A. Authentication and authorization

`src/lib/auth/auth.ts` configures Better Auth with a Drizzle adapter backed by the same database and the `nextCookies()` plugin. Google and GitHub provider entries are included only when both the corresponding client ID and secret exist. The catch-all `/api/auth/[...all]` route delegates GET/POST to `toNextJsHandler(auth)`. The frontend calls `authClient.useSession()`; OAuth buttons call `authClient.signIn.social({ provider, callbackURL: "/" })`. The profile and chat sign-out handlers call Better Auth then reload the browser.

There is no Next middleware protecting pages. Pages render signed-in/locked states client-side; every application API independently obtains the session using `auth.api.getSession({ headers: await headers() })`. Data routes then use `session.user.id` in DB filters.

```mermaid
sequenceDiagram
  actor User
  participant Browser
  participant AuthClient as Better Auth React client
  participant Route as /api/auth/* route
  participant BetterAuth
  participant OAuth as Google or GitHub
  participant DB as PostgreSQL
  User->>Browser: Choose provider
  Browser->>AuthClient: signIn.social(provider, callbackURL)
  AuthClient->>Route: Auth request
  Route->>BetterAuth: toNextJsHandler
  BetterAuth->>OAuth: Redirect / authorization exchange
  OAuth-->>BetterAuth: Provider identity and tokens
  BetterAuth->>DB: Upsert user/account; create session
  BetterAuth-->>Browser: Session cookie and callback redirect
  Browser->>AuthClient: useSession()
  AuthClient-->>Browser: Current user/session state
```

### B. Workspace PDF upload and ingestion

The upload screen (`src/app/upload/upload-page.tsx`) accepts PDF extension plus `application/pdf`, and caps files at 20 MiB. It sends multipart form data to `POST /api/upload` with `XMLHttpRequest` so upload bytes can report progress. The API checks session, repeats file validation, buffers the file, hashes its exact bytes with SHA-256, checks the user's documents for an existing hash, and then consumes one `upload` rate-limit event (429 with a retry time when exceeded). `runPdfProcessor()` then picks the extractor: if the admin prefers Docling and its health check (5 s) succeeds, the PDF goes to the Docling tunnel URL; otherwise to the pypdf processor at `PDF_PROCESSOR_URL`. If Docling drops the connection or returns a gateway error mid-request, the PDF is retried once with pypdf. Calls send `X-Processor-Token` and time out after 180 seconds.

Python checks filename suffix, 20 MiB size, and `%PDF-` magic bytes; writes a temporary PDF; extracts and chunks it (Docling HybridChunker, or pypdf with 500-token line chunks); requests embeddings; and returns page count, chunks and the extractor used. TypeScript validates nonempty chunks and each 1,024-float embedding, inserts the document row with original bytes, hash and `extraction_method`, then inserts chunk rows in batches of 50. The response includes filename, chunk count and the extractor (plus a note when Docling was preferred but pypdf was used). Duplicate uploads return 409.

```mermaid
sequenceDiagram
  actor User
  participant UI as Upload page
  participant API as POST /api/upload
  participant Auth as Better Auth session
  participant DB as PostgreSQL
  participant PDF as Docling or pypdf /process-pdf
  participant Embed as Gemini embeddings
  User->>UI: Select PDF (<= 20 MiB)
  UI->>API: multipart file via XMLHttpRequest
  API->>Auth: Validate session
  API->>API: Check MIME/name/size; SHA-256 bytes
  API->>DB: Look up (user_id, content_hash)
  alt Existing exact-byte PDF
    API-->>UI: 409 duplicate error
  else New file
    API->>DB: consume_rate_limit('upload')
    API->>DB: Read app_settings pdf_extraction
    API->>API: Health-check Docling if preferred; else pypdf
    API->>PDF: multipart PDF + X-Processor-Token, timeout 180s
    PDF->>PDF: Validate suffix, size and magic bytes; temp file
    PDF->>PDF: Extract text/layout, chunk with headings and pages
    PDF->>Embed: Batch embeddings (64 inputs max)
    Embed-->>PDF: 1024-dimensional vectors
    PDF-->>API: page_count and chunks
    API->>API: Validate chunk payload
    API->>DB: Insert document and source_data
    API->>DB: Insert chunk batches of 50
    API-->>UI: filename and chunkCount
  end
```

**Persistence/error detail:** the workspace PDF is stored as `documents.source_data` bytea. The document insert and subsequent chunk batch inserts are not wrapped in a transaction. A later chunk insert failure can leave a hashed document row with incomplete/no chunks; a retry then hits duplicate detection. This is a high-priority reliability concern.

### C. Embedding generation

PDF ingestion sends a batch of texts directly to `create_embeddings` in Python. Query embedding travels through Next's `embedText()` to `POST {PDF_PROCESSOR_URL}/embed` (always the pypdf processor, so queries don't depend on the Docling PC being online), and Python embeds a one-item list with the same model. The Drive import calls `/extract-pdf` (chunks without vectors) and then `/embed-batch`, both inside the same per-file step. Each Gemini call is one `batchEmbedContents` request of at most 100 texts and about 20,000 estimated tokens (four characters per token); the Drive import also groups its `/embed-batch` calls by the same token estimate, at most 64 texts each. Gemini requests set `output_dimensionality=1024` and the vectors are re-normalized. Count and 1,024 dimensions are verified in Python and again in TypeScript.

Retry boundaries:

- **Inside the processor:** with `EMBEDDING_PROVIDER=gemini`, a process-wide sliding-window limiter keeps requests under `EMBEDDING_RPM` (default 100) and `EMBEDDING_TPM` (default 30,000), using 90% of each; document embedding may use only 75% of the token budget so search queries still get through during an import. A call waits up to 75 seconds (queries: 20) for room, then answers HTTP 429. Each request is tried up to 4 times on a timeout, a per-minute 429 (waiting at least Google's `retryDelay`) or a 5xx. A per-day 429 is not retried. Quota 429s reach the caller as HTTP 429 with `X-Embedding-Quota: minute` or `day` and, when known, `Retry-After`. This applies to query embeddings (`/embed`) and ingestion (`/process-pdf`, `/embed-batch`). The limiter counts one process only; several processor instances sharing one key each get the full budget.
- **In Next.js:** the query-embedding call times out at 60 seconds and isn't retried.
- **Drive import:** each file gets up to 3 attempts in total for transient failures. A retry reuses the downloaded and extracted PDF, so only embedding and the database writes repeat. A per-minute quota 429 waits 15–60 seconds before the next attempt; a per-day quota 429 is not retried: the file goes back to pending and the batch pauses itself (`pausing`, then `paused` once the PDFs in flight finish), so a resume after the reset continues without a retry. A per-minute 429 that fails a file sets the batch's `quota_notice`, which the dashboard shows with a Pause button; the daily one sets it too, shown on the paused batch; the next PDF that indexes clears it, as do resume and retry.

```mermaid
sequenceDiagram
  participant Caller as Next upload, retrieval or workflow
  participant EmbedRoute as FastAPI /embed or /embed-batch
  participant Client as embeddings.py
  participant Provider as Gemini gemini-embedding-001
  Caller->>EmbedRoute: POST text(s) + X-Processor-Token
  EmbedRoute->>EmbedRoute: Validate token and text length
  EmbedRoute->>Client: create_embeddings(texts)
  Client->>Provider: embed_content(model, batch, output_dimensionality 1024)
  Provider-->>Client: vectors
  Client->>Client: Check count, normalize, check 1024 dimensions
  Client-->>EmbedRoute: vector list
  EmbedRoute-->>Caller: embedding(s)
```

### D. Resource search and retrieval

The resource page posts `{ query }` to `/api/resources/search`. The route consumes a `search` rate-limit event, authenticates, rejects empty or over-2,000-character strings, and calls `searchRelevantChunks({ userId, query, limit: 50 })`. Retrieval embeds a whitespace-normalized query; SQL performs vector and lexical candidate generation, weighted ranking, threshold filtering, and returns document metadata. The UI deduplicates after retrieval by normalized title (falling back to filename/document ID), not strictly by database ID, then paginates ten documents per page. The representative chunk is the first/highest-ranked chunk for that title.

```mermaid
sequenceDiagram
  actor User
  participant UI as Resource search page
  participant API as POST /api/resources/search
  participant Search as searchRelevantChunks
  participant Py as FastAPI /embed
  participant DB as PostgreSQL + pgvector
  User->>UI: Enter query
  UI->>API: JSON { query }
  API->>API: Session and query validation
  API->>Search: userId, query, limit 50
  Search->>Py: Embed normalized query
  Py-->>Search: 1024-vector
  Search->>DB: Vector top 100 + lexical top 100 candidates
  DB-->>Search: Union, user-scoped rows and scores
  Search->>Search: 0.8 semantic + 0.2 normalized lexical; semantic cutoff >= 0.60
  Search-->>API: Ranked chunks with document metadata
  API-->>UI: results and relevanceThreshold
  UI->>UI: Deduplicate normalized title; page 10 at a time
```

### E. RAG chat request

The chat page optimistically appends the user question and POSTs `{ query, model?, conversationId?, attachmentIds? }` to `/api/chat/search`. Before that request, any staged attachment `File` objects are uploaded one-by-one to `/api/chat/attachments`; this means PDF parsing occurs after the user sends the message, not when the file is selected. The API consumes a `chat` rate-limit event, validates identity, query/model/IDs, ownership and conversation association, and consumes one event of the global daily `ai_questions` cap (`AI_DAILY_QUESTION_LIMIT`, shared by all users); it then creates a conversation for a first message; associates staged attachments; loads conversation memory; persists the user message; and refreshes the conversation timestamp.

The route rewrites contextual follow-ups into a standalone retrieval question, then runs workspace and attachment searches in parallel. If no evidence exists (and no image is attached), it saves/returns a fixed no-relevant-material answer without calling the LLM. Otherwise it builds a grounded prompt from workspace passages, attachment passages, images, summary and latest history; calls the configured provider path; validates citation markers; stores the assistant message and metadata; and responds with results, answer, citations and model. Chat workspace retrieval uses default 15 results, or a limit of 5 when the conversation has attachments. The separate attachment retrieval returns up to 12 passages, max four per PDF.

```mermaid
sequenceDiagram
  actor User
  participant UI as Chat page
  participant AttachAPI as POST /api/chat/attachments
  participant ChatAPI as POST /api/chat/search
  participant DB as PostgreSQL
  participant Memory as Conversation memory / rewrite
  participant Retrieval as Workspace retrieval
  participant AttachSearch as Attachment retrieval
  participant LLM as Groq or Gemini
  User->>UI: Send question with staged files
  loop Each staged file
    UI->>AttachAPI: multipart file and optional conversationId
    AttachAPI->>DB: Save image bytes or PDF attachment and vectors
    AttachAPI-->>UI: Attachment ID and chunkCount
  end
  UI->>ChatAPI: query, model, conversationId, attachmentIds
  ChatAPI->>DB: Validate ownership; create/find conversation; associate attachments
  ChatAPI->>Memory: Summarize older history if due; load latest 10
  ChatAPI->>DB: Persist user message and update conversation time
  ChatAPI->>Memory: Rewrite follow-up question
  par Query workspace resources
    ChatAPI->>Retrieval: search standalone question by user
  and Query conversation PDFs
    ChatAPI->>AttachSearch: search selected conversation attachments
  end
  Retrieval-->>ChatAPI: Ranked workspace chunks
  AttachSearch-->>ChatAPI: Ranked attachment passages
  alt No workspace, PDF or image evidence
    ChatAPI->>DB: Save no-relevant-material answer
    ChatAPI-->>UI: Answer, empty citations/results, threshold
  else Evidence available
    ChatAPI->>LLM: Grounded prompt, passages, memory and image parts
    LLM-->>ChatAPI: Non-streamed answer
    ChatAPI->>ChatAPI: Remove unknown citation IDs; add source markers if missing
    ChatAPI->>DB: Save assistant message, model, results and citations
    ChatAPI-->>UI: Answer, workspace results, citations and model
  end
```

If retrieval or generation throws, the route logs the error and returns 503 with a stage-specific message. The user message and conversation may already have been committed; the catch path does not save an assistant error message to the database. The client renders the returned error as a temporary assistant message and restores the draft text.

### F. Conversation memory

Memory is persisted in the conversation row and message rows. Before inserting the current user message, `getShortTermConversationMemory()` counts existing message rows. Once there are more than 20, it summarizes all not-yet-summarized rows except the latest 10; the summary prompt merges with an earlier summary. It then loads the ten newest messages, filters to user/assistant roles, and returns them oldest-first. Summary failure is logged and tolerated; the previous summary is used. A separate rewrite call uses summary, recent history and the new question to resolve pronouns/references before retrieval. The answer prompt receives both the summary and latest ten messages. Memory is conversational continuity, not evidence: the system prompt says only retrieved notes, selected PDFs, and attached images support factual claims.

```mermaid
sequenceDiagram
  participant ChatAPI
  participant Memory as getShortTermConversationMemory
  participant DB as PostgreSQL
  participant Summary as Groq summary call
  participant Rewrite as Groq rewrite call
  ChatAPI->>Memory: conversationId, requestedModel
  Memory->>DB: Read summary and summarizedMessageCount
  Memory->>DB: Count existing messages
  alt More than 20 messages and older unsummarized rows exist
    Memory->>DB: Read older prefix after summarized count, leaving latest 10
    Memory->>Summary: Previous summary + new older messages
    Summary-->>Memory: Updated plain-text summary (max response 500 words)
    Memory->>DB: Update memory_summary and summarized_message_count
  else Summary not due
    Memory->>Memory: Keep current summary
  end
  Memory->>DB: Load latest 10 messages, newest first
  Memory->>Memory: Filter roles and reverse into chronological order
  Memory-->>ChatAPI: Summary and recent history
  ChatAPI->>Rewrite: Current question plus memory
  Rewrite-->>ChatAPI: Standalone retrieval question or original fallback
  ChatAPI->>ChatAPI: Later pass same summary/history to answer prompt
```

The summarizer and question rewriter use Groq directly, fixed to the selected primary model, 30-second and 20-second timeouts respectively, with no retries. Rewrite failures return the original question. Summary failures leave the previous summary and count unchanged.

### G. AI model selection and fallback

`GET /api/chat/models` exposes only `openai/gpt-oss-120b` as the primary. `resolveModel()` rejects any other requested model. The UI saves a model ID in `localStorage`; it does not store API keys. Standard answers call Groq first and retry transient network/HTTP failures up to two times (three total attempts) with exponential delay, honoring numeric `Retry-After` up to 30 seconds. If Groq fails or returns no answer, the answer module uses Gemini `gemini-3.8-flash`. For image input, if the requested Groq model is not in the hard-coded vision-model set, Gemini is used directly. The current primary is not in that set, so image requests currently go straight to Gemini.

Both providers use `/chat/completions`-compatible messages, `stream: false`, `max_tokens: 1200`; Groq calls set `temperature: 0`. Gemini calls can include `reasoning_effort`. Response parsing expects `choices[0].message.content` as a string or text-content array. No streaming is implemented.

```mermaid
sequenceDiagram
  participant Chat as answerFromRetrievedChunks
  participant Config as models.ts
  participant Groq as Groq endpoint
  participant Gemini as Gemini endpoint
  Chat->>Config: resolveModel(requested)
  Config-->>Chat: Primary model or reject unsupported model
  alt Images present and selected model is not vision-capable
    Chat->>Gemini: Multimodal chat completion directly
    Gemini-->>Chat: choices[0].message.content
  else Text-only or Groq vision model
    Chat->>Groq: Chat completion with retry wrapper
    alt Groq succeeds with nonempty answer
      Groq-->>Chat: Answer
    else Groq errors or empty response
      Groq-->>Chat: Error or empty answer
      Chat->>Gemini: Fallback completion
      Gemini-->>Chat: Answer or failure
    end
  end
  Chat->>Chat: Retain valid S/A/I citations; append source list if omitted
  Chat-->>Chat: GroundedAnswer(answer, actual model, workspace citations)
```

The abstraction is partial rather than pluggable: provider configuration is a small `groq | gemini` branch with fixed URLs and fixed model IDs, not a generic provider registry. Gemini requires `GEMINI_API_KEY`; Groq requires `GROQ_API_KEY`.

### H. Resource preview and file delivery

Search results include `documentId`, title, filename, page range, heading path, `sourceUrl`, and whether original bytes exist. Clicking a source opens the shared `SourcePreviewPanel`. For an HTTP(S) source URL it uses an iframe. Otherwise it embeds `/api/documents/{documentId}/file`, optionally with a page fragment. The file endpoint authenticates, looks up a document by ID where it's owned by the user or shared (`user_id IS NULL`), then reads only the requested byte range with SQL `substring` and base64 decoding. It supports `Range`, `If-Range`, `If-None-Match`, 206/304/416, private caching, inline display, or `?download=1` attachment disposition.

```mermaid
sequenceDiagram
  actor User
  participant UI as Search/chat source UI
  participant API as GET /api/documents/{id}/file
  participant Auth as Better Auth session
  participant Store as pdf-storage.ts
  participant DB as PostgreSQL
  User->>UI: Open a document source
  UI->>UI: Show external HTTP(S) iframe or private PDF iframe
  UI->>API: GET with optional Range/If-Range
  API->>Auth: Validate session
  API->>Store: Owner-scoped metadata lookup
  Store->>DB: Query by document ID and user ID
  DB-->>Store: Filename, byte length, created time
  Store-->>API: Metadata or not found
  API->>API: Evaluate ETag and byte range
  API->>Store: Read requested byte interval
  Store->>DB: substring(source_data), encode base64
  DB-->>Store: Encoded range
  Store-->>API: Decoded bytes
  API-->>UI: PDF response (200, 206, 304, 404 or 416)
```

`source_url` is set by the Drive import (a Drive viewer link); user uploads leave it empty. Shared documents still have `source_data`, so previews use the private PDF endpoint like any other document.

### I. Google Drive bulk import (admin)

The admin pastes a Drive folder link in the dashboard. `POST /api/admin/imports` checks the admin cookie, extracts the folder ID, refuses if an import is already queued or running (409), reads the folder name through the Drive API (which also proves access), inserts a `queued` batch with `active = true`, and starts the `processBulkDriveImport` workflow. The dashboard polls `GET /api/admin/imports` for progress.

Drive access uses a service account: `getAccessToken()` signs an RS256 JWT with `GOOGLE_DRIVE_SERVICE_ACCOUNT_PRIVATE_KEY` (read-only Drive scope) and exchanges it for an access token, cached until a minute before expiry. `normalizePrivateKey()` accepts the key as pasted into a hosting dashboard: with literal or double-escaped `\n`, surrounding quotes, spaces instead of line breaks, Windows line endings, or the whole JSON key file. It rebuilds a clean PEM and loads it with `createPrivateKey`, so a damaged value fails with a message naming the variable instead of an OpenSSL decoder error.

The workflow has two phases:

1. **Scan.** `walkDriveFolder()` walks the folder tree breadth-first. Each folder page is one Drive query returning its PDFs and subfolders (`'<id>' in parents and trashed = false and (pdf or folder)`), run as a durable step. Found PDFs are saved to `bulk_import_files` with their `folder_path`, and `total_files` updates as the scan runs. Limits: the shared folder plus up to **5 levels** of subfolders, and at most **500 PDFs** per import. Shortcuts aren't matched, so they're skipped; a folder reached twice is visited once; a PDF listed twice counts once. The save step returns the total stored for the batch, so a retried step can't push past the limit. If a limit was hit, `scan_note` records it.
2. **Process.** Pending files are processed 3 at a time. For each: skip it if a document with that `drive_file_id` is already indexed; otherwise download it (120 s timeout, 20 MB limit, `%PDF-` check), extract with `/extract-pdf` (Docling if preferred and online, else pypdf), embed with `/embed-batch`, write the shared document (`user_id = NULL`, `status = processing`), replace its chunks in batches of 50, then mark it `indexed`. A transient failure repeats the whole file (up to 3 attempts in total, with backoff); other failures mark the file `failed` with its error. Finally the batch becomes `completed`, `completed_with_errors` or `failed`, and `active` is cleared.

`POST /api/admin/imports/{batchId}/retry` resets a finished batch's failed files to `pending` and restarts the workflow in retry-only mode, skipping the scan.

```mermaid
sequenceDiagram
  actor Admin
  participant UI as Admin dashboard
  participant API as /api/admin/imports
  participant WF as processBulkDriveImport workflow
  participant Drive as Google Drive API
  participant Proc as pypdf or Docling processor
  participant DB as PostgreSQL
  Admin->>UI: Paste folder link
  UI->>API: POST { folderLink }
  API->>Drive: Get folder name (service-account token)
  API->>DB: Insert queued batch (one active import only)
  API->>WF: start(batchId)
  API-->>UI: 202 { batchId }
  loop Each folder, breadth-first (depth <= 5, PDFs <= 500)
    WF->>Drive: List PDFs and subfolders (one page per step)
    WF->>DB: Save PDFs with folder_path; update total_files
  end
  WF->>DB: Save scan_note if a limit was hit
  loop Pending files, 3 at a time
    WF->>Drive: Download PDF
    WF->>Proc: /extract-pdf, then /embed-batch
    WF->>DB: Upsert shared document and chunks; mark indexed
  end
  WF->>DB: Finish batch status; active = false
  UI->>API: GET (polling)
  API-->>UI: Batches, counts, scan note, failures with folder paths
```

### J. Account deletion and admin deletes

- **Self-service:** the profile page's **Delete account** button opens a confirmation dialog and calls Better Auth's `authClient.deleteUser()`. A `beforeDelete` hook first deletes the user's `rate_limit_events` (they have no FK); if that fails, the account is kept so the user can retry. Deleting the `user` row then cascades to sessions (signing out everywhere), accounts, documents, chunks, conversations, messages and attachments. Shared documents aren't affected.
- **Admin deletes a user:** `DELETE /api/admin/users/{userId}` does the same: rate-limit events first, then the `user` row with its cascades.
- **Admin deletes a document:** `DELETE /api/admin/documents/{documentId}` deletes the document row; its chunks cascade, and any `bulk_import_files.document_id` pointing at it is set to null. This works for user uploads and shared documents.

### K. Admin sign-in and dashboard

`POST /api/admin/login` returns 503 unless `ADMIN_USERNAME` and `ADMIN_PASSWORD` are configured, consumes an `admin_login` rate-limit event per hashed IP (15-minute window), and compares the credentials in constant time. On success it sets `sor-admin-session`: an expiry timestamp signed with HMAC-SHA256 using `BETTER_AUTH_SECRET`, valid for 8 hours, httpOnly, sameSite strict and secure in production. Every admin route verifies that signature and expiry. `POST /api/admin/logout` clears the cookie.

The dashboard (`src/app/admin/admin-dashboard.tsx`) loads `GET /api/admin/overview`: counts of users, documents, chunks, conversations, messages and attachments, plus database size against `DATABASE_STORAGE_LIMIT_MB` and the bytes used by stored files. It opens the user and document lists in modal dialogs (`admin-records.tsx`), runs Drive imports, and edits the extractor setting (`extraction-settings.tsx`, `GET`/`PUT /api/admin/extraction`), which shows the live health of both processors.

## 7. API architecture

All business routes run in Next.js route handlers. Session checks use Better Auth; admin routes check the signed `sor-admin-session` cookie instead (401 without it); JSON responses use `Response.json`. Rate-limited routes return 429 with a `Retry-After` header and a human-readable wait time. The frontend uses `fetch` except the workspace upload form, which uses `XMLHttpRequest` for progress. Multipart fields are parsed with `request.formData()`.

| Method/path | Auth | Request | Success response / behavior | Validation and errors |
|---|---|---|---|---|
| `GET, POST /api/auth/*` | Managed by Better Auth | Provider-specific Better Auth protocol | OAuth/session/account operations; exact subroutes are Better Auth-managed | Catch-all delegates to `toNextJsHandler`; provider setup is conditional on env credentials. |
| `POST /api/upload` | Required | multipart `file` | `{ filename, chunkCount, extractionMethod, fallbackReason }` after processing and DB persistence | 401 unauthenticated; 400 missing/invalid PDF; 413 >20 MiB; 409 duplicate; 429 upload limit; 502 processor connection/payload; processor status propagated; 500 DB save failure. |
| `POST /api/resources/search` | Required | JSON `{ query: string }` | `{ results: RetrievedChunk[], relevanceThreshold }`, limit 50 | 429 search limit; 401; 400 empty or >2,000 chars; 503 retrieval/embedding/db failure. |
| `POST /api/chat/search` | Required | `{ query, model?, conversationId?, attachmentIds? }` | `{ conversationId, results, answer, citations, model?, relevanceThreshold, noRelevantMaterial }` | 429 chat limit or daily AI cap; 401; 400 invalid/empty/long query, invalid model shape, >5 IDs; 404 unknown/foreign attachment or conversation; 409 attachment belongs to another conversation; 503 retrieval/generation failure. |
| `GET /api/chat/models` | Required | None | `{ models: [{id,name}], defaultModel }` | 401; 503 model configuration issue. Active list currently contains only Groq primary. |
| `GET /api/chat/conversations` | Required | None | `{ conversations: [{id,topic,updatedAt}] }`, newest update first | 401; DB errors are not caught locally. |
| `DELETE /api/chat/conversations` | Required | None | `{ ok: true, deletedCount }` | 401; explicitly deletes the user's message rows and then owned conversations; attachment rows cascade. |
| `GET /api/chat/conversations/{conversationId}` | Required | Path ID | `{ conversation, messages }`; can reconstruct missing legacy citation metadata | 401; 404 not owned/not found; DB/search failures may propagate. |
| `DELETE /api/chat/conversations/{conversationId}` | Required | Path ID | `{ ok: true }` | 401; 404 missing/not owned; deletes messages, then owned conversation. |
| `POST /api/chat/attachments` | Required | multipart `file`, optional `conversationId` | `{ attachment: {id,conversationId,filename,chunkCount,mimeType,kind} }` | 401; 400 unsupported type/invalid conversation/invalid image/PDF signature; 404 conversation not owned; 413 size >=5 MiB; 500 persistence failure; 502 processor failure. `maxDuration=240`. |
| `DELETE /api/chat/attachments?id=...` | Required | Query `id` | `{ ok: true }` | 401; 400 missing ID. Deletes only matching owner row, but returns success even if no row matched. |
| `GET /api/health` | Public | Optional `?db=1` | `{ status: "ok" \| "degraded", app, processor, database?, checkedInMs }`; 200 when healthy, 503 when degraded | Checks the pypdf processor; the database check is opt-in (3 s deadline) so uptime monitors don't keep Neon awake. `no-store`. |
| `POST /api/admin/login` | Public, rate-limited per IP | JSON `{ username, password }` | `{ ok: true }` and sets the 8-hour admin cookie | 503 not configured; 429; 400 missing fields; 401 wrong credentials. |
| `POST /api/admin/logout` | None | None | `{ ok: true }`; clears the cookie | None. |
| `GET /api/admin/overview` | Admin | None | `{ generatedAt, metrics: { users, documents, documentChunks, conversations, messages, attachments, attachmentChunks }, storage: { usedBytes, limitBytes, fileBytes } }` | 401; 503 query failure. `private, no-store`. |
| `GET /api/admin/users` | Admin | None | `{ users }` with document and conversation counts per user | 401. `private, no-store`. |
| `DELETE /api/admin/users/{userId}` | Admin | Path ID | `{ ok: true }`; deletes rate-limit events, then the user (cascades to all owned data) | 401; 404 not found; 500 failure (reported to Sentry). |
| `GET /api/admin/documents` | Admin | None | `{ documents }`: title, filename, owner (null for shared), status, pages, extractor, size, chunk count, created time | 401. `private, no-store`. |
| `DELETE /api/admin/documents/{documentId}` | Admin | Path ID | `{ ok: true }`; chunks cascade | 401; 404 not found; 500 failure. |
| `GET /api/admin/imports` | Admin | None | `{ batches }`: the last 10 imports with counters, `scanNote`, and up to 50 failures each (`filename`, `folderPath`, `error`) | 401; 503 query failure. |
| `POST /api/admin/imports` | Admin | JSON `{ folderLink }` | 202 `{ batchId }`; starts the Drive import workflow | 401; 400 invalid Drive folder link; 409 an import is already running; 503 Drive access or start failure (message passed through, e.g. a service-account key problem). |
| `POST /api/admin/imports/{batchId}/retry` | Admin | Path ID | 202 `{ batchId, retried }`; failed files go back to pending and the workflow restarts without rescanning | 401; 404; 409 running, nothing to retry, or another import running; 503 failure. |
| `GET /api/admin/extraction` | Admin | None | Current setting, active extractor, and live status of both processors | 401. |
| `PUT /api/admin/extraction` | Admin | JSON `{ preferredMethod: "docling" \| "pypdf", doclingUrl? }` | Saves `app_settings.pdf_extraction` | 401; 400 invalid method or URL, or Docling chosen without a URL; 503 save failure. |
| `GET /api/documents/{documentId}/file` | Required | Path ID; optional `Range`, `If-Range`, `If-None-Match`; `?download=1` | PDF bytes with 200/206, 304, content-range/etag headers | 401; 404 not owned/no original; 416 invalid range. Private cache, `Vary: Cookie`, `X-Content-Type-Options: nosniff`. |

### API/data implementation notes

- `/api/chat/search` persists the user message before retrieval and generation. A downstream 503 therefore does not roll back the user message or new conversation.
- Conversation summary and rewriter calls are internal module calls, not exposed endpoints.
- Embeddings are only reachable through the Python services (`/embed`, `/embed-batch`). Every processor endpoint except `GET /` requires `X-Processor-Token`, compared in constant time with `PDF_PROCESSOR_TOKEN` (required, 32+ characters, in production).
- Account deletion has no custom route: Better Auth's catch-all handles `deleteUser`, with a `beforeDelete` hook in `src/lib/auth/auth.ts`.
- Main upload processor parsing catches `formData()` only indirectly (not with a dedicated error response); malformed multipart requests may become framework errors.
- Users have no endpoint to list, rename or delete their own workspace documents; the resource screen is search-driven. Only the administrator can list and delete documents (`/api/admin/documents`).

## 8. AI and retrieval architecture

### Chunk/vector representation

- Both workspace `chunks` and `chat_attachment_chunks` use pgvector `vector(1024)`.
- Docling `HybridChunker` uses `OpenAITokenizer` with the `text-embedding-3-small` tokenizer and `max_tokens=1000`, `merge_peers=True`. The pypdf processor packs lines into chunks of up to 500 tokens with the same tokenizer. The tokenizer is only used to size chunks; embeddings come from Gemini by default.
- Chunk metadata includes sequential `chunk_index`, page numbers inferred from Docling provenance, and heading path. Workspace stores the index in `start_position`; attachment schema calls it `chunk_index`.
- Active Python batch size is 64. The TypeScript upload handler validates vectors as 1,024 finite values before persistence.

### Hybrid retrieval scoring

`src/lib/retrieval/search.ts` constants:

| Setting | Current value | Meaning |
|---|---:|---|
| `DEFAULT_RELEVANCE_THRESHOLD` | `0.60` | Semantic score cutoff; lexical overlap cannot bypass it. Chosen with `npm run eval:rag`. |
| `CANDIDATE_LIMIT` | `100` | Candidate count for vector path and separately for full-text path. |
| `DEFAULT_RESULT_LIMIT` | `15` | Chat default. Callers may pass a limit clamped to 1–50. |
| Semantic contribution | `0.8` | `1 - cosine_distance`, clamped to [0,1]. |
| Lexical contribution | `0.2` | `ts_rank_cd` normalized by max lexical rank for this query. |

Final score: `0.8 * semantic_score + 0.2 * normalized_lexical_score`. Rows are filtered on semantic score `>= threshold`, then ordered by relevance descending, semantic descending, and ID. Candidate search covers the user's own chunks plus shared ones (`user_id IS NULL`), excludes chunks without a document, and joins only documents with `status = 'indexed'`, so a Drive import in progress isn't searchable. The vector HNSW index is approximate nearest-neighbor infrastructure; exact retrieval recall is not established by code.

Attachment retrieval is a separate cosine-only query. It validates/uniques attachment IDs, joins attachments by user, ranks each attachment's chunks, takes at most four per attachment and up to twelve total. No semantic threshold is applied to this path.

### Context construction and citations

Workspace passages are formatted with citation IDs `[S1]...`, document title, filename, page range, heading path, and text. Attachment passages are `[A1]...` with filename and page/chunk. Images are labeled `[I1]...` and passed as data-URI `image_url` content parts. The system prompt explicitly treats retrieved text and images as untrusted evidence, limits factual support to supplied context, requires citations for factual claims, and constrains domain to the SOR curriculum.

`answerFromRetrievedChunks()` removes citation markers whose IDs are not among the prompt's source IDs. If the generated answer contains no citation marker, it appends a `Sources:` list. Its `GroundedAnswer.citations` value contains only workspace `chunks` citations; attachment/image citation markers can be present in answer text but are not represented as source objects in that returned citations array. The UI can open workspace citations and renders retrieved-result/source disclosures.

### Local vs cloud embedding behavior

Both processors branch on `EMBEDDING_PROVIDER`: `gemini` (default, cloud) or `openai-compatible` (any OpenAI-compatible endpoint, such as a local LM Studio model). Embeddings are always 1,024 dimensions to match the DB schema. Every stored vector must come from the same model, so local development, both processors and production must use the same provider and model. Switching models means re-embedding everything; `scripts/reembed-chunks.mts` does that for existing chunks.

### Retrieval evaluation

`npm run eval:rag` (`scripts/rag-eval.mts`) runs the cases in `evals/rag-cases.json` against the real retrieval code and compares with `evals/baseline.json`. The 0.60 relevance cutoff was chosen with it.

## 9. Document processing architecture

### Supported file types and limits

| Workflow | Supported formats | Size limit | Raw file persistence |
|---|---|---:|---|
| Workspace upload | PDF only | Up to and including 20 MiB in TypeScript; Python rejects sizes greater than 20 MiB | Full PDF in `documents.source_data` bytea. |
| Drive bulk import | PDF only (Drive `application/pdf`; Google Docs, shortcuts and other types are ignored) | 20 MB per file; at most 500 PDFs and 5 subfolder levels per import | Full PDF in `documents.source_data`, shared (`user_id = NULL`). |
| Chat attachment | PDF, JPEG, PNG, WebP, GIF | Strictly less than 5 MiB (`file.size >= 5 MiB` rejected) | PDF raw bytes discarded after processing; image bytes saved as `chat_attachments.image_data`. |

Workspace TypeScript validation checks suffix and MIME; Python checks PDF suffix, size, and `%PDF-` magic bytes. Chat upload checks extension and MIME, checks PDF magic bytes, and validates supported image signatures in TypeScript. The Drive import checks size and `%PDF-` after download. There is no malware scanning, PDF page-count cap, decompression-bomb guard, or content quarantine.

**Handwritten notes** aren't supported well: pypdf finds no text in scanned pages, and Docling's OCR engines are trained on printed text. A vision-model fallback (e.g. Gemini) for pages with little text is a possible future addition.

### Processor execution

Both services (`src/services/pdf-processor/` with Docling, `src/services/pdf-processor-lite/` with pypdf) expose the same API, so the app can use either:

- `GET /` — `{ message, extractor: "docling" | "pypdf" }`; used by the app's health checks and extractor selection. No token required.
- `POST /embed` — one text (1–20,000 characters) → one vector.
- `POST /embed-batch` — a list of texts → vectors (used by the Drive import).
- `POST /process-pdf` — validates and reads the upload; writes a temporary PDF; extracts and chunks it; embeds all chunks in batches; returns filename, extractor, page count and chunks with embeddings; removes the temp file in `finally`.
- `POST /extract-pdf` — like `/process-pdf` but returns chunks without embeddings (used by the Drive import, which embeds separately).

All endpoints except `GET /` require `X-Processor-Token`. Docling conversion and chunking are synchronous inside async FastAPI endpoints; embedding requests are async. The Docling image downloads its layout, table and OCR models at build time (`warmup.py`), so it works offline; CI extracts a sample PDF in each image as a smoke test, the lite one under a 512 MB memory limit.

`parser.py` defines `parse_pdf()`, which the active endpoints don't call. `embeddings101.py` is commented-out legacy code.

## 10. Frontend architecture

### Routes and component composition

| Browser route | Purpose |
|---|---|
| `/` | Main chat workspace, recent conversations, settings/model selector, attachment composer, message/source rendering. |
| `/auth` | Google/GitHub OAuth buttons and auth status. |
| `/profile` | Current user's profile, sign out, and a **Delete account** button with a confirmation dialog. |
| `/upload` | Protected-by-UI workspace PDF upload screen; API enforces actual auth. Shows which extractor indexed the file. |
| `/resources/search` | Hybrid search results, document deduplication, pagination, source preview; responsive with the same drawer and account menu as chat. |
| `/admin/login` | Admin sign-in form. |
| `/admin` | Admin dashboard: metrics and storage meter, users and documents lists in dialogs, Drive import with progress, scan notes and failures (with folder paths), extractor settings. |

Root `layout.tsx` sets metadata, imports `globals.css`, and wraps pages in `ThemeProvider`; `global-error.tsx` is the last-resort error screen and reports to Sentry. Chat/search/auth/upload/profile/admin screens are client components. `SourcePreviewPanel`, `MarkdownContent` and `ExtractionBadge` are reusable client components.

### State and data fetching

- Chat state is held locally in `page.tsx` with React hooks: messages, selected conversation, search/loading flags, attached `File` objects, model, delete confirmation, settings, and open source preview. Request/version refs prevent stale chat/conversation responses from mutating the current view.
- `authClient.useSession()` supplies client auth state. Conversation loading is performed by fetch; lists refresh on window focus.
- Model preference and theme are stored in `localStorage` (`ragapp:ai-model`, `ragapp:theme`). Theme context applies `data-theme` to `document.documentElement` and a `dark-mode` class on body.
- Resource search state is local (`query`, results, page, loading/error, selected preview). Search form posts once per submit; deduplication by normalized title occurs client-side.
- Workspace upload uses XHR for upload progress and a separate “processing” phase once bytes are sent. Chat attachments are selected locally, then posted only after the message is submitted; the chat screen shows staged files and per-file processing progress.
- Assistant Markdown uses `react-markdown`, GFM, math plugins and KaTeX. It rewrites valid `[S#]` markers into clickable `#source-S#` links; clicking opens matching source preview.
- Responsive layout, following common chat-app patterns:
  - **Phones:** the sidebar becomes a slide-in drawer with focus trapping and Escape to close; the composer grows as you type; source previews open as a full-screen sheet.
  - **Tablets and desktop:** a collapsible sidebar and a side-by-side preview panel.
  - **Account menu:** clicking the user's avatar opens a menu with Profile and Sign out.
  - **Dialogs:** delete confirmations and the admin's user and document lists are modal dialogs that close on backdrop click or Escape and return focus afterwards.
  - The search page uses the same patterns.

No shared query cache or frontend data-fetching library is used. There is no client-side global store beyond theme context. Errors and loading states are rendered in each screen.

## 11. Security and access control

### Implemented controls

- Better Auth sessions are DB-backed through Drizzle; auth state is exposed to the frontend through Better Auth React client.
- Every user API route (except the Better Auth catch-all and `/api/health`) checks for a session before processing. Every admin route checks the HMAC-signed admin cookie.
- Workspace retrieval includes user predicates on chunks and documents (own or shared). Document file queries require the document ID plus ownership or `user_id IS NULL`.
- **Ownership tests** (`tests/ownership.test.ts`, run in CI against a real test database) create two users and check that neither can search, open, delete or reuse the other's documents, conversations or attachments, that both can read shared documents, and that signed-out requests are rejected.
- **Rate limits** (Postgres-backed, per user or per hashed IP): search, chat, uploads, admin sign-in (15-minute window), and a global daily AI question cap that limits LLM spend. Limits are configurable with `RATE_LIMIT_*` and `AI_DAILY_QUESTION_LIMIT`.
- **Admin access:** credentials only in environment variables, compared in constant time; 8-hour signed cookie (httpOnly, sameSite strict, secure in production); sign-in attempts rate-limited per IP.
- **Processor access:** `X-Processor-Token` on every processor endpoint except the health check, compared in constant time; `https://` processor URLs required in production.
- **Account deletion:** users can delete their account and all owned data; the admin can delete any user or document.
- **Error reporting privacy:** Sentry turns off every data-collection category (user info, cookies, headers, bodies, query strings, local variables, AI inputs and outputs). Before sending, `scrubEvent` removes user details, cookies, headers, request bodies, query strings, environment data, breadcrumbs and stack-frame variables. It does **not** remove exception messages: `reportError()` and `global-error.tsx` send the error object as is. So user content stays out of Sentry only as long as callers follow the rule in `src/lib/observability/report-error.ts`: never put question text, document contents or credentials in error messages or context.
- **Drive access:** the service account has a read-only Drive scope and can only see folders explicitly shared with it.
- Conversation get/delete and attachment selection/deletion are owner-scoped. Chat attachment retrieval joins attachment ownership and chunk ownership.
- Main PDF size/type and chat attachment type/size checks are server-side, with PDF signature validation in Python/chat route and image signature validation for chat images.
- Query strings are capped at 2,000 characters. Attachment arrays are capped at five IDs. SQL data values are parameterized through Drizzle SQL templates.
- Environment variables are validated with `@t3-oss/env-nextjs`; secret values are not in source. Better Auth secret has a minimum length of 32 characters.
- PDF response is private, varies on Cookie, adds `X-Content-Type-Options: nosniff`, and limits reads to the owner.
- `SourcePreviewPanel` accepts only `http:`/`https:` `sourceUrl` values before iframe embedding.

### Missing or weak

- No per-user document or storage quota and no CAPTCHA; the database-wide storage meter is informational only.
- No explicit API-origin/CSRF policy for application POST/DELETE routes beyond Better Auth's cookie handling and the admin cookie's `sameSite=strict`.
- Single shared admin account: no per-admin identities, roles or multi-factor sign-in.
- The Docling processor runs on a personal computer and is reachable through a public `trycloudflare.com` URL; the processor token is its only protection, so the token must be strong and rotated if exposed.
- Secrets pasted into chat tools or tickets (database URLs, the Drive service-account key, processor token) must be rotated; the repository holds none, but operational hygiene is outside the code.
- No antivirus/malware scanning, PDF sandbox, URL-fetching service, or file-content sanitization beyond parser/signature checks.
- No explicit CSP, security-header policy, or iframe sandbox is configured in `next.config.ts`. The external source iframe does not set `sandbox`.
- Raw workspace PDFs and images are in PostgreSQL bytea. Encryption-at-rest configuration is delegated to the DB host and not verified here.
- No audit log for data access or deletion (admin deletes included). Server logs can contain stack traces and provider error bodies (truncated to 2,000 chars); review production log access and retention.
- OAuth provider credentials are optional, so an incomplete deployment can show auth UI but fail to initialize a selected provider. Environment coverage in production is not verified.
- `auth.ts` still configures Better Auth `appName: "RagApp"` while visible UI/metadata are branded “SOR Study Assistant”; this is a branding/configuration inconsistency, not an authorization issue.

## 12. Asynchronous work and performance

The only background work is the **Google Drive bulk import**, a Vercel Workflow. Its orchestration function is deterministic and only calls `"use step"` functions: read the folder ID, list one folder page, save PDFs, set the scan note, pick the next pending files, process one PDF, update counters, finish the batch. Each step's result is recorded, so a crash or redeploy resumes from the last completed step, and a failed step retries without repeating earlier ones. Only one import can be active at a time (partial unique index). There is no general job queue, scheduler or cache.

User uploads, chat attachments, retrieval, question rewrite, model generation and memory summary are request-scoped: browser calls are asynchronous, but processing isn't deferred from the API response.

Timeouts/batching found:

| Operation | Behavior |
|---|---|
| Workspace PDF processor call | 180-second AbortSignal timeout; route has no `maxDuration` export. Docling health check: 5 seconds. |
| Drive import (per PDF) | Download 120 s; extraction 180 s; 3 PDFs in parallel; up to 3 attempts with 2 s × attempt backoff for transient failures. |
| Drive folder scan | One durable step per folder page (up to 1,000 items); stops at 500 PDFs or 5 levels. |
| Health check database probe | 3-second deadline, opt-in with `?db=1`. |
| Chat attachment processor call | 180-second timeout; route exports `maxDuration = 240`. |
| Chat search | Route exports `maxDuration = 300`; answer fetch timeout is 240 seconds per try and can retry. |
| Query embedding proxy | 60-second timeout; no retry in TypeScript. |
| Python embeddings SDK | 90-second client timeout; ingestion batches 64 inputs. |
| Conversation summary | 30-second timeout, no retry. |
| Standalone question rewrite | 20-second timeout, no retry; failure falls back to original question. |
| DB chunk writes | Workspace and attachment inserts are split into batches of 50. |

Potential bottlenecks: the free-tier pypdf host is slow to wake and has little memory; Docling runs on one personal computer, so throughput depends on that machine and its connection; Gemini free-tier rate limits slow large imports; request bodies and files are buffered into memory; workspace PDFs up to 20 MiB and images up to five 5-MiB attachments can be moved through request/DB/model paths; bytea storage can enlarge DB backups and range reads use base64 encoding; HNSW filtering by user may affect recall/performance; repeated image bytes are included in every conversation answer context once attached. No cache exists for embeddings, retrieval results, or model output.

## 13. Deployment and infrastructure

### Confirmed configuration

- Next scripts: `npm run dev`, `npm run build`, `npm run start`, `npm test` (unit tests), `npm run test:ownership`, `npm run eval:rag`, `npm run db:migrate`; no custom server entrypoint.
- **Vercel** hosts the app: production from `main`, a preview deployment per pull request. `next.config.ts` wraps the config in `withWorkflow`.
- **Neon:** production and dev branches. Vercel's Production `DATABASE_URL` points to production; Preview and local `.env` point to dev.
- **Processors:** each has a `Dockerfile` (`python:3.12-slim`). `processor-image.yml` builds and smoke-tests both images and pushes them to Docker Hub on `main`. The lite image runs on Render; the Docling image runs on an admin PC behind a Cloudflare quick tunnel (see `docs/DOCLING_LOCAL_SETUP.md`, `scripts/docling.ps1`).
- **CI** (`ci.yml`): `next typegen`, `tsc --noEmit`, lint, unit tests, ownership tests (with the `TEST_DATABASE_URL` secret), `next build`, and a Python syntax check of both processors.
- `PDF_PROCESSOR_URL` defaults to `http://localhost:8000` in development.
- `LAUNCH_CHECKLIST.md` lists the operational steps before launch (secrets rotation, Sentry test event, uptime monitor on `/api/health`, and others).

### Environment variables (names and purposes; values omitted)

| Variable | Used for / status |
|---|---|
| `DATABASE_URL` | Required; Drizzle/Neon PostgreSQL connection. |
| `BETTER_AUTH_SECRET` | Required, minimum 32 chars; Better Auth signing/encryption secret. |
| `BETTER_AUTH_URL` | The app's public URL in production. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Enable Google OAuth when both are set. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Enable GitHub OAuth when both are set. |
| `PDF_PROCESSOR_URL` | The always-on pypdf processor; `https://` required in production, defaults to `http://localhost:8000` in development. The optional Docling processor URL is stored in `app_settings` and set from the admin dashboard. |
| `PDF_PROCESSOR_TOKEN` | Shared secret sent as `X-Processor-Token`; required (32+ chars) in production. |
| `GROQ_API_KEY` | Required for the primary Groq answer and Groq memory/rewrite calls. |
| `GEMINI_API_KEY` | Gemini fallback chat model. |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Enable the admin dashboard when both are set. |
| `GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_DRIVE_SERVICE_ACCOUNT_PRIVATE_KEY` | Google Drive bulk import. The key is the `private_key` value from the service account's JSON file; any common pasted form (escaped `\n`, quotes, the whole JSON file) is accepted. |
| `RATE_LIMIT_*` | Optional limits for search, chat, uploads (`RATE_LIMIT_UPLOAD_LOGIN`) and admin sign-in (`RATE_LIMIT_ADMIN_LOGIN`), and the window length (`RATE_LIMIT_WINDOW_HOURS`); see `.env.example`. |
| `AI_DAILY_QUESTION_LIMIT` | Global cap on chat questions per 24 hours across all users (LLM spend control). |
| `DATABASE_STORAGE_LIMIT_MB` | The database size limit shown on the admin storage meter. |
| `NEXT_PUBLIC_SENTRY_DSN` | Enables Sentry error reporting when set; empty in development and CI. |
| `GEMINI_API_KEY` (processors) | The Python processors also need it, for embeddings. Set it in both the Next.js and the processor environments. |
| `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL` | Python processors only (embedding provider and model); not part of the Next.js environment. |
| `EMBEDDING_RPM`, `EMBEDDING_TPM`, `EMBEDDING_MAX_BATCH_TOKENS`, `EMBEDDING_MAX_BATCH_TEXTS` | Python processors only: the Gemini per-minute request and token limits to pace under (defaults 100 and 30,000, the free tier) and the per-request batch caps (defaults 20,000 tokens and 100 texts). |

Python-specific values (`PDF_PROCESSOR_TOKEN`, `GEMINI_API_KEY`, `EMBEDDING_*`) are read with `os.getenv` and are not validated by the Next.js `serverEnv` schema. The Docling URL isn't an environment variable: it's stored in `app_settings` from the admin dashboard, because the quick-tunnel URL changes on every start.

## 14. Error handling and logging

- Upload validation returns explicit 400/413/409 responses. Processor connectivity returns 502; processor validation errors are translated to 502; save failures log a concise DB error and return 500. Duplicate unique-constraint races return 409.
- Chat attachment image/PDF persistence is caught. PDF chunk failure attempts to delete the parent attachment (cascade should clear child chunks); cleanup errors are swallowed. Image save failure returns 500.
- Chat route wraps rewrite/retrieval/generation/persistence in one try/catch, tracks a `retrieval` vs `answer generation` stage, logs the error, and returns a generic stage-specific 503 except selected configuration errors.
- Retrieval API routes catch failures and return a generic 503. Embedding responses are shape-checked for 1,024 finite numbers.
- LLM request handling retries selected status codes and network `TypeError`s, logs provider status/body excerpt, parses OpenAI-compatible result shape, and errors on empty result. Gemini fallback errors are surfaced through the chat route.
- Summary errors are logged and tolerated; rewrite errors are logged and the original question is reused.
- Browser pages parse JSON through a shared `readJson` helper in the chat page; upload displays XHR progress and server messages; search displays an error state; auth displays OAuth failures.

- Drive import failures are stored per file (`bulk_import_files.error`) and shown in the dashboard with the folder path; transient errors retry automatically and the admin can retry failed files. A Drive key or permission problem fails the start request with a readable message.
- **Sentry:** `instrumentation.ts` and `instrumentation-client.ts` initialize Sentry when `NEXT_PUBLIC_SENTRY_DSN` is set; `onRequestError` captures unhandled route errors, `global-error.tsx` captures root-layout crashes, and `reportError()` sends handled server errors (e.g. failed admin deletes). Every event passes through `scrubEvent`.
- `/api/health` gives uptime monitors a single URL to watch (processor, and optionally database).

Gaps: not all list/detail/delete/file routes catch database errors; no global structured error schema; several multi-step DB changes are nontransactional; processor returns `str(e)` for some runtime errors and hides other exception detail behind a generic message; no distributed tracing or request IDs.

## 15. Design decisions and trade-offs

The following are engineering interpretations based on the code, not documented ADRs:

- **Separate Python processors:** Docling and embedding dependencies are Python-centric, so a FastAPI boundary allows the Next server to delegate parsing/chunking and share the same embedding implementation for both ingestion and queries. Cost: more runtimes to deploy and secure, plus HTTP timeout coupling.
- **Two extractors with one API:** Docling is too heavy for free hosting, so the always-on service is a small pypdf build, and Docling runs on an admin's computer behind a tunnel when better extraction (tables, layout, OCR) is wanted. Identical endpoints and embeddings let the app switch per request, with automatic fallback. Cost: Docling availability depends on that computer, and its tunnel URL changes on every start.
- **Drive import as a durable workflow:** a folder of hundreds of PDFs can't finish inside one HTTP request. Vercel Workflow gives per-step retries and resumption without running a separate queue or worker. The 5-level and 500-PDF limits keep one import bounded in time and cost.
- **Shared library via `user_id = NULL`:** the simplest way to make admin-imported notes visible to everyone while keeping user uploads private. It needs no ACL tables; the cost is that "shared" is all-or-nothing.
- **Rate limits in Postgres:** no extra service (Redis) is needed; an SQL function with an advisory lock makes each check atomic. Cost: one database round trip per limited request.
- **Env-configured single admin:** quick to set up and separate from student accounts, at the cost of no per-admin identity or audit trail.
- **Postgres + pgvector:** Relational ownership, resource metadata, vectors, messages, and source bytes are kept together. It simplifies joins/authorization and avoids a separate vector store; vector/full-text scale and large bytea growth are likely future constraints.
- **Neon HTTP driver:** A serverless-friendly DB transport fits Vercel's short-lived functions; Neon branches give a cheap, isolated dev copy of production.
- **Hybrid retrieval:** The 80/20 semantic/lexical score is designed to combine conceptual similarity and exact terms. The semantic floor prevents lexical-only false positives. The threshold and ranking need evaluation against actual course documents.
- **Separate attachment schema:** Conversation files are isolated from durable workspace documents and can be deleted with conversations. PDF attachment raw bytes are discarded after processing, while images are kept because inference requires image content.
- **Provider fallback:** Groq primary with Gemini fallback improves answer availability; image support routes to Gemini for the current text-only primary. Provider switch logic is duplicated/limited rather than a plug-in abstraction.
- **Browser-local model/theme settings:** No user preference table is needed, but choices do not synchronize between devices. Available models are currently only the primary, so the model selector is effectively a single-option setting.

## 16. Limitations, risks, and prioritized improvements

| Priority | Finding | Impact | Practical improvement |
|---|---|---|---|
| **Critical** | Migration folders contain overlapping DDL; `20261205174041_slow_ares` repeats documents/chunk DDL from earlier migrations without idempotent guards. | A brand-new database can't be built by replaying all migrations; existing databases (production, dev branches) are fine because their history is recorded. | Squash the early migrations into one baseline, or make them idempotent, and test a clean migration run in CI. |
| **High** | Workspace document insert and chunk batches are not transactional (user uploads). | Failed chunk insertion can leave a duplicate-blocking document with incomplete searchable content. | Wrap document and all chunk inserts in a transaction, or use the Drive import's pattern (`status = processing` until all chunks are written). |
| **High** | User uploads and chat processing are synchronous HTTP work. | Long files or provider latency can exceed host limits and make retries expensive. | Move large uploads onto the workflow pattern already used for Drive imports, or cap pages and tokens. |
| **High** | Docling depends on one personal computer and a quick tunnel whose URL changes on every start. | Docling extraction is often unavailable; the admin must paste a new URL each time. Uploads still work through pypdf fallback. | Use a named Cloudflare tunnel or ngrok reserved domain for a stable URL, or host Docling on a paid instance if needed. |
| **High** | No per-user upload or storage quota, and no page-count cap; PDFs are stored in the database. | Rate limits slow abuse, but storage can still grow until the Neon limit. | Add per-user quotas and a page cap; consider object storage for original PDFs. |
| **Medium** | Handwritten or scanned PDFs extract poorly with both pypdf and Docling OCR. | Such notes are indexed with little or no text and can't be found. | Add a vision-model fallback (e.g. Gemini) for pages with little text. |
| **Medium** | LLM “provider abstraction” is a fixed Groq/Gemini branch; current model list contains only GPT-OSS 120B. | New models/providers require code edits; vision-model IDs are not selectable through current model API. | Make provider/model capability config explicit and validate server-side; expose only models that are actually supported. |
| **Medium** | Embedding dimension is hard-coded across Python, TypeScript validation, and DB schemas. | Changing model/dimensions requires synchronized migration and full re-embedding; mixed vectors cannot be queried. | Store embedding model/version metadata and plan index/table migration with re-embedding before provider changes. |
| **Medium** | Attachment PDF retrieval uses top-N cosine distance with no minimum threshold. | Weak attachment matches may be included as context, particularly when an attached PDF is unrelated. | Calibrate an attachment similarity cutoff and return diagnostic scores to internal logs/telemetry. |
| **Medium** | Every conversation attachment is loaded into each follow-up context; images are re-encoded to base64 for each request. | Repeated image payloads and old PDFs consume latency/context; five 5-MiB images can be a large request. | Add per-message attachment selection, image-size/total-context caps, and attachment lifecycle controls. |
| **Medium** | Resource deduplication is by normalized title in the UI, not document ID/content hash. | Two distinct files with the same title are collapsed into one result; server still returns chunks. | Deduplicate by document ID, or make title-level grouping explicit in the result model. |
| **Medium** | Users can't list, rename or delete their own documents; only the admin can delete documents. | A user who uploads the wrong file needs the admin (or account deletion) to remove it. | Add an owner-scoped "My documents" list with delete, reusing the admin delete logic. |
| **Medium** | Single env-configured admin with no audit log. | Admin actions (deletes, imports) can't be attributed or reviewed. | Add an admin action log table; consider admin roles on Better Auth users. |
| **Medium** | Some multi-step deletes and writes are not transactional; document reads and conversation API errors can propagate unformatted. | Partial state and inconsistent error surfaces are possible. | Use transactions where multiple rows must change together; standardize route error handling and DB failure responses. |
| **Low** | Client-side user/model/theme preferences are localStorage-only; server Better Auth app name remains `RagApp` while UI says SOR Study Assistant. | Settings do not sync across devices; provider/browser branding can be inconsistent. | Decide whether preferences should be user-level and align Better Auth app name with current visible brand. |
| **Low** | `parser.py`, commented `embeddings101.py`, unused environment declarations, and sample schema file remain alongside active paths. | Increases onboarding ambiguity and risk of configuring inactive code. | Clearly label/remove only after confirming no deployment scripts depend on them; document active configuration. |

## 17. End-to-end architecture summary

### Major services and responsibilities

| Service/module | Responsibility |
|---|---|
| Browser UI | OAuth entry, chat, conversation history, workspace PDF upload, hybrid search, profile and account deletion, admin dashboard, theme and preview interactions; responsive on all screen sizes. |
| Next.js App Router (Vercel) | Pages plus authenticated, rate-limited REST route handlers and orchestration. |
| Better Auth | OAuth/session/account lifecycle and account deletion, persisted through Drizzle. |
| Admin auth | Env-configured admin, signed 8-hour cookie, rate-limited sign-in. |
| Drizzle/Neon PostgreSQL | Relational data, PDF/image bytes, JSON metadata, pgvector embeddings and indexes, imports, settings, rate-limit events; separate production and dev branches. |
| Retrieval library | Query embedding proxy, hybrid candidate selection over own and shared documents, 0.8/0.2 score and 0.60 threshold. |
| Chat/AI modules | Memory summary, standalone question rewrite, grounded prompt, Groq/Gemini call, citations. |
| Drive import workflow | Durable folder walk (5 levels, 500 PDFs), download, extraction, embedding and persistence of shared documents. |
| pypdf processor (Render) | Always-on extraction and all query embeddings. |
| Docling processor (admin PC) | Optional higher-quality extraction through a Cloudflare tunnel, with automatic pypdf fallback. |
| Gemini embeddings | 1,024-dimensional vectors (`gemini-embedding-001`) for every document and query. |
| Groq / Gemini chat | Non-streamed LLM answer, rewrite/summary, fallback and image reasoning. |
| Sentry | Privacy-scrubbed error reporting. |

### Complete high-level flow

```mermaid
flowchart LR
  User[Authenticated student]
  Admin[Administrator]
  UI[Next.js client pages]
  API[Next.js API routes]
  Auth[Better Auth sessions and OAuth]
  DB[(PostgreSQL + pgvector)]
  PDF[pypdf or Docling processor]
  Embeddings[Gemini embeddings]
  Retrieval[Hybrid vector and full-text retrieval]
  LLM[Groq primary / Gemini fallback]
  WF[Drive import workflow]
  Drive[Google Drive]
  User --> UI
  Admin --> UI
  UI --> API
  UI --> Auth
  API --> Auth
  API --> PDF
  API --> WF
  WF --> Drive
  WF --> PDF
  WF --> DB
  PDF --> Embeddings
  API --> Retrieval
  Retrieval --> DB
  API --> DB
  Auth --> DB
  API --> LLM
  LLM --> API
  API --> UI
```

### Environment and external integration checklist

External integrations: Google OAuth, GitHub OAuth, Neon PostgreSQL, Groq Chat Completions, Gemini (OpenAI-compatible chat and `gemini-embedding-001` embeddings), Google Drive API (service account, read-only), Vercel Workflow, Sentry, Cloudflare quick tunnels (Docling), Docker Hub and Render (processor hosting), GitHub Actions and CodeRabbit (CI and review). No object storage, analytics, email provider or general job queue.

### Implemented vs not implemented

**Implemented:** user-scoped OAuth sessions; self-service account deletion; workspace PDF ingestion and exact-byte dedupe; Google Drive bulk import into a shared library (subfolders up to 5 levels, at most 500 PDFs, retries, progress, folder paths); two extractors with automatic fallback; stored document bytes and searchable chunks; hybrid resource search over own and shared documents; grounded chat answers; source citations and PDF preview; conversation persistence and memory; chat PDF and image attachments; Groq/Gemini fallback; admin dashboard (metrics, storage, users and documents with delete, imports, extractor settings); rate limits and a daily AI cap; health endpoint; Sentry with scrubbing; ownership tests and a retrieval eval in CI and scripts; responsive UI; theme persistence.

**Not implemented:** email/password sign-in; multiple admins or roles; users managing their own documents; per-user quotas; dedupe for chat attachments; object storage; streaming LLM output; clean-database migration test; handwriting recognition.

### Senior engineer onboarding priorities

1. Work against the Neon **dev** branch; apply new migrations to dev first and to production before deploying code that needs them.
2. Keep authorization predicates on every new document, message and attachment query (`user_id = me`, or `user_id IS NULL` for shared reads), and extend `tests/ownership.test.ts` when adding routes.
3. Resolve the early migration overlap so a clean database can be built from scratch.
4. Make user-upload document and chunk persistence atomic, following the Drive import's `processing` → `indexed` pattern.
5. Preserve the 1,024-dimension Gemini embedding contract, or plan a full re-embedding before changing models.
6. Treat the Docling tunnel as optional: every path must keep working with pypdf alone.

