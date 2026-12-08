# SOR Study Assistant — Software Architecture

> Reverse-engineered from the repository source as inspected on 2026-12-08. This document describes the checked-in implementation, not a target architecture. Runtime database state, deployed infrastructure, production environment values, and any external services not represented in this repository were not inspected. No secret values are included.

## 1. Project overview

SOR Study Assistant is a user-scoped study assistant for Statistics and Operations Research (SOR) course materials. Its core path is: ingest PDF course notes, split and embed their contents, retrieve relevant passages for a query, and generate a grounded answer with source references. The system prompt in `src/lib/ai/answer.ts` identifies the intended domain as the SOR course at the University of Peradeniya and restricts answers to statistics, operations research, mathematics, and computer science.

The application supports two related document flows:

1. **Workspace resources:** PDFs up to 20 MiB are processed, stored in PostgreSQL, and searchable across later chats and the resource-search page.
2. **Chat attachments:** PDFs and JPEG/PNG/WebP/GIF images smaller than 5 MiB are attached to a conversation. PDFs are chunked and embedded separately from workspace documents; images are stored as bytes and sent to a vision-capable model.

The audience and roles visible in code are authenticated individual users. There is no role/tenant hierarchy, administrator UI, or public resource-sharing model. User ownership is the central data-isolation boundary.

### Main capabilities found

- Google and GitHub OAuth sign-in through Better Auth, when each provider's credentials are configured.
- Workspace PDF upload, duplicate detection by SHA-256 of exact file bytes, document storage, and chunk storage.
- Hybrid workspace retrieval using pgvector cosine similarity and PostgreSQL English full-text search.
- Resource search with up to 50 ranked results, one displayed entry per normalized document title, and pagination of 10 entries.
- RAG chat with saved conversations, message history, citations, source previews, follow-up query rewriting, and rolling conversation summaries.
- Conversation-scoped PDF and image attachments, with attachment-specific retrieval and image context.
- User-controlled AI model selection in settings, though the API currently exposes only one selectable primary model.
- Conversation deletion (one or all), inline PDF source preview, and private PDF byte-range delivery.
- Persistent light/dark theme choice in browser local storage.

### Boundaries and architectural style

The project is a small **Next.js App Router monolith with route-handler APIs**, a shared Drizzle/PostgreSQL data layer, and a separate Python/FastAPI processing service. Business orchestration is mostly in API route handlers and focused `src/lib` modules. There is no message broker, worker queue, dedicated repository layer, or general-purpose service bus. PDF processing and chat generation run synchronously within HTTP request lifetimes.

The relational database also acts as the vector store using pgvector. The original workspace PDF and image attachment bytes are stored in PostgreSQL `bytea`; there is no object-storage integration in the checked-in implementation. The Python processor calls an OpenAI-compatible embeddings API (local by default, optionally OpenAI according to the processor README/configuration).

## 2. Technology stack

Versions below are from `package.json`; ranges are shown as declared. Python dependencies are unpinned in `src/services/pdf-processor/requirements.txt`.

| Category | Technology | Version/configuration | Use in this application |
|---|---|---|---|
| Frontend/full stack | Next.js App Router | `16.4.6` | Pages, layouts, server route handlers, server-side environment and database access. |
| UI | React / React DOM | `19.3.0` | Client components, state and effect hooks, forms, session-aware views. |
| Styling | Tailwind CSS | `4.3.3` | Imported in `globals.css`; most page design is custom CSS. |
| CSS bundling | `@tailwindcss/turbopack` | `4.3.3` | Turbopack CSS loader configured in `next.config.ts`. |
| Language | TypeScript | `^5` | Application, API, schema, and provider code. |
| Language | Python | Runtime version not declared | PDF processing and embeddings service. |
| API service | FastAPI, Uvicorn, Pydantic, python-multipart | Unpinned / transitive | PDF processor endpoints, validation, multipart upload. Requirements list `fastapi`, `uvicorn[standard]`, `python-multipart`, `openai`. |
| PDF parsing | Docling `DocumentConverter` | Not pinned or listed in requirements | Converts temporary uploaded PDF files to Docling documents. Imported by `src/services/pdf-processor/parser.py` and `main.py`. |
| Chunking | Docling `HybridChunker`, `docling_core` | Not pinned or listed in requirements | Structure-aware chunks, contextualization, page provenance and headings. |
| Tokenization | `tiktoken` | Not pinned or listed in requirements | Supplies the tokenizer configured with the `text-embedding-3-small` encoding and a 1,000-token chunk target. |
| Python AI client | OpenAI Python SDK (`openai`) | Unpinned | Async OpenAI-compatible embedding requests in `embeddings.py`. |
| Database | PostgreSQL | Hosted provider not verified; Neon driver used | Auth, documents, chunks, conversations, messages, attachments. |
| Vector search | pgvector | PostgreSQL extension `vector` | `vector(1024)` columns, cosine distance, HNSW indexes. |
| Database access | Drizzle ORM | `^1.0.0-rc.6` | Typed schemas, relational queries, raw parameterized SQL for hybrid retrieval and byte ranges. |
| Serverless DB driver | `@neondatabase/serverless` | `^1.2.1` | Used via `drizzle-orm/neon-http`; indicates a Neon-compatible HTTP database connection. Actual deployment is not verified. |
| Schema/migrations | Drizzle Kit | `^1.0.0-rc.6` | Configured with `drizzle.config.ts`; scripts expose migrate, generate, push, and studio. Migration layout has caveats documented below. |
| Authentication | Better Auth | `^1.7.28` | Database-backed sessions/accounts, OAuth providers, Next.js route handler integration, React session client. |
| Input/config validation | Zod and `@t3-oss/env-nextjs` | `^4.6.7`, `^0.13.11` | Validates server environment variables. Request validation is mostly hand-written in route handlers. |
| LLM API | Groq OpenAI-compatible Chat Completions | Fixed URL in `src/lib/ai/models.ts`; primary `openai/gpt-oss-120b` | Answer generation, query rewriting, conversation summarization. Accessed with `fetch`, not an SDK. |
| LLM API | Gemini OpenAI-compatible endpoint | Fixed Google Generative Language URL; fallback `gemini-3.8-flash` | Automatic fallback and current image-answer path. Accessed with `fetch`. |
| Embedding API | OpenAI-compatible Embeddings API | Default `http://localhost:1235/v1`; default model `text-embedding-qwen3-embedding-0.6b` | Used by the Python service for ingestion and query embeddings. `text-embedding-3-small` is an alternate documented configuration. |
| Markdown | `react-markdown`, `remark-gfm` | `^10.1.0`, `^4.0.1` | Assistant response rendering and GitHub-flavored Markdown. |
| Math rendering | `remark-math`, `rehype-katex`, KaTeX | `^6.0.1`, `^7.0.1`, `^0.19.1` | Markdown math parsing and KaTeX rendering. Delimiters `\(...\)` and `\[...\]` are normalized in `markdown-content.tsx`. |
| Browser/API transport | Fetch, `XMLHttpRequest`, `FormData` | Browser built-ins | JSON APIs, multipart uploads, and progress reporting for the workspace upload screen. |
| OAuth integrations | Google, GitHub | Credentials are optional server env | OAuth only; enabled conditionally in `src/lib/auth.ts`. |
| Hosting/deployment | Not verified | No checked-in Docker, Compose, Kubernetes, CI/CD, or hosting manifest found | README contains generic Next/Vercel onboarding text, not proof of an actual deployment. |

### Other direct development dependencies

`dotenv ^18.0.10`, `eslint ^9`, `eslint-config-next 16.4.6`, `tsx ^4.23.15`, `@types/node ^20`, `@types/react ^19`, `@types/react-dom ^19`, and `babel-plugin-react-compiler 1.0.0` are declared. `next.config.ts` enables `reactCompiler`, `cacheComponents`, and `partialPrefetching`.

### Provider/model details

- The active embedding implementation is `src/services/pdf-processor/embeddings.py`. It reads `EMBEDDING_BASE_URL`, `EMBEDDING_API_KEY`, `OPENAI_API_KEY`, and `EMBEDDING_MODEL`; requests 1,024 dimensions for all vectors and only sends a `dimensions` request option when the model name is exactly `text-embedding-3-small`.
- The default embedding endpoint is local LM Studio-compatible at port 1235; the fallback API key string `lm-studio` is a local compatibility placeholder, not a checked-in credential.
- `src/services/pdf-processor/embeddings101.py` contains a fully commented earlier provider-selection implementation. It is inactive. Its `EMBEDDING_PROVIDER` switch should not be mistaken for current functionality.
- LLM calls use OpenAI-compatible request/response shapes. `AI_BASE_URL`, `AI_MODEL`, and `AI_MODELS` are declared in the server environment schema but are not used by the active LLM configuration. The provider URLs and model IDs are hard-coded in `src/lib/ai/models.ts`.

## 3. System architecture

### High-level system diagram

```mermaid
flowchart LR
  U[Student browser]
  N[Next.js App Router UI and API]
  BA[Better Auth]
  DB[(PostgreSQL with pgvector)]
  P[FastAPI PDF processor]
  E[OpenAI-compatible embedding endpoint]
  G[Groq Chat Completions]
  GE[Gemini OpenAI-compatible endpoint]
  O[Google and GitHub OAuth]

  U -->|Pages, JSON, multipart| N
  U -->|OAuth sign-in| BA
  N --> BA
  BA <--> DB
  BA <--> O
  N <--> DB
  N -->|/process-pdf and /embed| P
  P -->|embeddings.create| E
  N -->|answer, rewrite, summary| G
  N -->|fallback or image answer| GE
  P -. returns chunks and vectors .-> N
```

The browser does not call PostgreSQL, Groq, Gemini, or the embedding endpoint directly. It calls Next.js endpoints; server routes enforce session and ownership checks, call libraries, and persist results. The Python service is a separate process reached over HTTP.

### Component interaction diagram

```mermaid
flowchart TB
  subgraph Browser
    Chat[Chat page]
    Search[Resource search page]
    Upload[Upload page]
    AuthUI[Auth and profile pages]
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
    ORM[Drizzle database client]
  end

  DB[(Neon-compatible PostgreSQL and pgvector)]
  Processor[FastAPI PDF processor]
  Embed[Embedding API]
  LLM[Groq and Gemini]

  Chat --> Routes
  Search --> Routes
  Upload --> Routes
  AuthUI --> Auth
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
| App Router UI | Chat, search, upload, OAuth entry, profile, responsive previews and local UI state | `src/app/page.tsx`, `src/app/resources/search/resource-search-page.tsx`, `src/app/upload/upload-page.tsx`, `src/app/auth/page.tsx`, `src/app/profile/page.tsx` |
| API route handlers | Authenticate requests, validate payloads, coordinate DB/service calls, return JSON or PDF bytes | `src/app/api/**/route.ts` |
| Auth | Better Auth instance with Drizzle adapter, conditional Google/GitHub providers, Next cookie plugin | `src/lib/auth.ts`; route adapter `src/app/api/auth/[...all]/route.ts` |
| Retrieval | Query vectorization, semantic and lexical candidate generation, weighted ranking, metadata shaping | `src/lib/retrieval/embedding.ts`, `src/lib/retrieval/search.ts` |
| Chat AI | Conversation-aware query rewrite, grounded prompt construction, LLM fallback, citation cleanup | `src/lib/chat/*`, `src/lib/ai/*` |
| Database | Auth and application records, bytea files, vectors, JSONB message metadata | `src/app/db/*` |
| PDF processor | PDF validation, Docling parsing, chunking, embedding generation | `src/services/pdf-processor/*` |
| Storage helper | Owner-scoped PDF metadata and range reads from PostgreSQL | `src/lib/storage/pdf-storage.ts` |

### Deployment architecture (what the repository proves)

```mermaid
flowchart TB
  subgraph Runtime[Deployment platform not specified in repository]
    Browser[User browser]
    Next[Next.js Node/server runtime]
    Py[Separate Uvicorn FastAPI process]
  end
  DB[(PostgreSQL via Neon serverless HTTP driver)]
  Embedding[Embedding endpoint: local-compatible default or configured OpenAI-compatible API]
  Groq[Groq API]
  Gemini[Google Gemini-compatible API]
  OAuth[Google OAuth and GitHub OAuth]

  Browser --> Next
  Next --> DB
  Next --> Py
  Py --> Embedding
  Next --> Groq
  Next --> Gemini
  Next --> OAuth
```

There is no checked-in container build, platform manifest, host URL, CI pipeline, or infrastructure definition. The processor README gives a local Uvicorn command and local service defaults; the Next app defaults `PDF_PROCESSOR_URL` to `http://localhost:8000`. In a multi-host deployment, both that URL and the Python service's embedding endpoint must be reachable from the correct runtime. Vercel is mentioned in the boilerplate README, but deployment there is **not verified**.

## 4. Project structure

```text
.
├── src/
│   ├── app/
│   │   ├── page.tsx                         # Main chat UI and client orchestration
│   │   ├── layout.tsx                       # Root metadata, global CSS, ThemeProvider
│   │   ├── globals.css, chat.css            # Shared and chat UI styles
│   │   ├── auth/page.tsx                    # OAuth entry screen
│   │   ├── profile/page.tsx                 # Session-aware profile and sign-out
│   │   ├── upload/page.tsx                  # Upload metadata; delegates UI to upload-page.tsx
│   │   ├── upload/upload-page.tsx           # PDF selection, progress, /api/upload client
│   │   ├── resources/search/                 # Resource search page and CSS
│   │   ├── api/
│   │   │   ├── auth/[...all]/route.ts       # Better Auth Next handler
│   │   │   ├── upload/route.ts              # Workspace PDF ingestion endpoint
│   │   │   ├── upload/upload-validation.ts  # Shared upload validation/processor payload parser
│   │   │   ├── chat/search/route.ts          # Chat RAG orchestration
│   │   │   ├── chat/models/route.ts          # Available model endpoint
│   │   │   ├── chat/conversations/           # List/delete all and item GET/DELETE
│   │   │   ├── chat/attachments/route.ts     # Attachment POST/DELETE
│   │   │   ├── resources/search/route.ts      # Workspace search endpoint
│   │   │   └── documents/[documentId]/file/  # Owner-scoped PDF stream/range endpoint
│   │   └── db/                               # Drizzle schemas, relations, Neon client
│   ├── components/
│   │   ├── markdown-content.tsx              # Markdown, math, citation links
│   │   ├── source-preview-panel.tsx          # Web/PDF preview and skeleton
│   │   ├── theme-provider.tsx                # Persistent light/dark theme context
│   │   └── brand-logo.tsx                    # Shared public logo component
│   ├── data/                                 # Server/client environment validation
│   ├── lib/
│   │   ├── ai/                               # Model config and grounded answer generation
│   │   ├── auth.ts, auth-client.ts           # Better Auth server/client
│   │   ├── chat/                             # Memory, summary, standalone question
│   │   ├── chat-attachments/                 # Attachment vector search/context formatting
│   │   ├── retrieval/                        # Embedding proxy and hybrid search
│   │   └── storage/                          # Owner-scoped PDF range reads
│   ├── services/pdf-processor/               # Separate FastAPI/Docling service
│   └── db/migrations/                        # Nested SQL migration folders and snapshots
├── public/                                   # Static assets; includes ZeeStarLogo.jpg
├── drizzle.config.ts                         # Drizzle Kit PostgreSQL config
├── next.config.ts                            # Next/Turbopack/React compiler settings
├── package.json                              # Scripts and direct npm dependencies
├── AUTH_SETUP.md                             # OAuth setup notes
└── README.md                                 # Mostly create-next-app boilerplate
```

There is no dedicated `hooks/`, worker, queue, repository, or domain-service directory. The `src/app/db/schemas/test.ts` file defines a sample `users` table but is not exported by `src/app/db/schema.ts`; it is not part of the active application schema. `embeddings101.py` is commented-out legacy code, and `parser.py` exposes a parse helper that is not called by `main.py` (the active endpoint calls the shared `converter` directly).

## 5. Database architecture

### Database technology and data model

The application uses PostgreSQL accessed through Drizzle's Neon HTTP driver (`drizzle-orm/neon-http`). The schema enables pgvector and stores 1,024-dimensional vectors in the same database as users, documents, and conversations. The schema definitions in `src/app/db/*.ts` are the current application model; migrations may not form a clean, reproducible chain (see migration caveat below).

All dates use SQL `timestamp` columns. Foreign keys to users and parent rows generally use `ON DELETE CASCADE`. There are no explicit role enums, check constraints for message roles, unique chunk positions, or resource ACL tables.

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

#### `documents` (workspace resources)

| Column | Type | Null/default/constraint | Purpose |
|---|---|---|---|
| `id` | text | PK, required | Document ID. |
| `user_id` | text | required, FK → `user.id`, cascade | Owner scope. |
| `title` | text | required | UI title; uploaded PDF basename without `.pdf`. |
| `original_filename` | text | required | Original upload name and download filename. |
| `source_url` | text | nullable | Optional external source URL; the current PDF upload route does not set it. |
| `source_data` | bytea | nullable | Original workspace PDF bytes. |
| `content_hash` | text | nullable, unique with owner | SHA-256 of file bytes for deduplication. |
| `page_count` | integer | nullable | Processor-reported PDF page count. |
| `created_at` | timestamp | required, default `now()` | Upload time. |

Indexes: `documents_user_id_idx(user_id)` and unique `documents_user_content_hash_unique(user_id, content_hash)`. PostgreSQL unique indexes allow multiple NULL hash values.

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
    bytea source_data
    text content_hash
    integer page_count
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
```

`verification` has no user FK. `chunks.user_id`, `chunks.document_id`, and `chat_attachments.conversation_id` are nullable by schema. The ERD uses optional cardinalities for those relations. Cascade behavior is defined in the FK declarations/migrations.

### Data integrity, normalization, and key queries

- The model is relational and mostly normalized: document metadata is separated from passage rows; conversation metadata is separated from messages; attachments are separated from PDF chunks.
- Embeddings are stored in the same row as each passage, avoiding a separate vector service and enabling ownership/source joins in one SQL query.
- `searchRelevantChunks` performs a parameterized CTE query: creates a query vector and `plainto_tsquery('english')`; retrieves up to 100 nearest vectors and up to 100 full-text matches for the user; unions candidate IDs; joins chunks/documents with owner predicates; computes scores; filters semantic similarity; sorts by final score.
- `searchChatAttachmentChunks` scopes by both user and selected attachment IDs, ranks within each attachment, returns at most four passages per PDF and at most twelve overall. It uses cosine distance only, with no minimum similarity threshold.
- Conversation list orders by `(user_id, updated_at desc)`. Conversation detail orders messages by creation time. Deletion routes explicitly delete messages before deleting conversation rows even though the FK cascades.
- Workspace PDF deduplication uses `(user_id, content_hash)`; exact-byte equality only. The migration backfill assigns hashes to only the first row per duplicate group; other historical duplicates are left with NULL hashes (unique indexes allow multiple NULLs).
- There is no separate `resources` table. “Resource” in the UI refers to `documents` and their `chunks`.

### Migration history and caveat

Migration SQL shows auth tables, the initial pgvector chunks table, document ownership/retrieval metadata, original PDF byte storage, content hash, conversations/messages, metadata, summaries, chat attachments, and image support. Two empty migration directories (`20261203153000_retrieval_engine`, `20261203154500_document_page_count`) are present in the working tree but no SQL files were found inside them.

There is an important migration consistency concern: `20261204210000_add_retrieval_metadata/migration.sql` creates `documents` and adds chunk columns using `IF NOT EXISTS`; `20261205174041_slow_ares/migration.sql` then repeats `CREATE TABLE documents` and several `ALTER TABLE chunks ADD COLUMN` statements without `IF NOT EXISTS`. Sequentially applying both to a database that received the earlier DDL would fail. Migration folders are nested and no Drizzle `meta/_journal.json` was found in the tracked file inventory. The actual deployed schema and migration application history are **not verified**; a fresh migration run should not be assumed to succeed based on the checked-in files alone.

## 6. End-to-end data flows

### A. Authentication and authorization

`src/lib/auth.ts` configures Better Auth with a Drizzle adapter backed by the same database and the `nextCookies()` plugin. Google and GitHub provider entries are included only when both the corresponding client ID and secret exist. The catch-all `/api/auth/[...all]` route delegates GET/POST to `toNextJsHandler(auth)`. The frontend calls `authClient.useSession()`; OAuth buttons call `authClient.signIn.social({ provider, callbackURL: "/" })`. The profile and chat sign-out handlers call Better Auth then reload the browser.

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

The upload screen (`src/app/upload/upload-page.tsx`) accepts PDF extension plus `application/pdf`, and caps files at 20 MiB. It sends multipart form data to `POST /api/upload` with `XMLHttpRequest` so upload bytes can report progress. The API checks session, repeats file validation, buffers the file, hashes its exact bytes with SHA-256, and checks the user's documents for an existing hash. It sends the PDF to the processor's `/process-pdf` endpoint with a 180-second timeout.

Python checks filename suffix, 20 MiB size, and `%PDF-` magic bytes; writes a temporary PDF; uses the shared Docling converter; creates HybridChunker passages; requests embeddings; and returns page count and chunk metadata. TypeScript validates nonempty chunks and each 1,024-float embedding, inserts the document row with original bytes and hash, then inserts chunk rows in batches of 50. The response includes filename and chunk count. Duplicate uploads return 409.

```mermaid
sequenceDiagram
  actor User
  participant UI as Upload page
  participant API as POST /api/upload
  participant Auth as Better Auth session
  participant DB as PostgreSQL
  participant PDF as FastAPI /process-pdf
  participant Docling
  participant Embed as Embedding endpoint
  User->>UI: Select PDF (<= 20 MiB)
  UI->>API: multipart file via XMLHttpRequest
  API->>Auth: Validate session
  API->>API: Check MIME/name/size; SHA-256 bytes
  API->>DB: Look up (user_id, content_hash)
  alt Existing exact-byte PDF
    API-->>UI: 409 duplicate error
  else New file
    API->>PDF: multipart PDF, timeout 180s
    PDF->>PDF: Validate suffix, size and magic bytes; temp file
    PDF->>Docling: Convert PDF to document structure
    Docling-->>PDF: Pages, document items and provenance
    PDF->>PDF: HybridChunker, contextualize, headings/pages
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

PDF ingestion sends a batch of texts directly to `create_embeddings` in Python; query embedding travels through Next's `embedText()` to `POST {PDF_PROCESSOR_URL}/embed`, and Python embeds a one-item list with the same configured model. The Python SDK batches ingestion at 64 strings, sorts response vectors by returned index, verifies count and 1,024 dimensions, and uses a 90-second SDK timeout. Next's proxy call times out at 60 seconds and validates the response shape/dimension. No retry loop is implemented for embedding requests.

```mermaid
sequenceDiagram
  participant Caller as Next upload or retrieval library
  participant EmbedRoute as FastAPI /embed
  participant Client as Python AsyncOpenAI client
  participant Provider as Configured embeddings endpoint
  Caller->>EmbedRoute: POST { text }
  EmbedRoute->>EmbedRoute: Validate 1-20,000 chars
  EmbedRoute->>Client: create_embeddings([text])
  Client->>Provider: embeddings.create(model, input, dimensions when needed)
  Provider-->>Client: vectors with indexes
  Client->>Client: Sort, check count and 1024 dimensions
  Client-->>EmbedRoute: vector list
  EmbedRoute-->>Caller: { embedding: vector[0] }
```

### D. Resource search and retrieval

The resource page posts `{ query }` to `/api/resources/search`. The route authenticates, rejects empty or over-2,000-character strings, and calls `searchRelevantChunks({ userId, query, limit: 50 })`. Retrieval embeds a whitespace-normalized query; SQL performs vector and lexical candidate generation, weighted ranking, threshold filtering, and returns document metadata. The UI deduplicates after retrieval by normalized title (falling back to filename/document ID), not strictly by database ID, then paginates ten documents per page. The representative chunk is the first/highest-ranked chunk for that title.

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
  Search->>Search: 0.8 semantic + 0.2 normalized lexical; semantic cutoff >= 0.40
  Search-->>API: Ranked chunks with document metadata
  API-->>UI: results and relevanceThreshold
  UI->>UI: Deduplicate normalized title; page 10 at a time
```

### E. RAG chat request

The chat page optimistically appends the user question and POSTs `{ query, model?, conversationId?, attachmentIds? }` to `/api/chat/search`. Before that request, any staged attachment `File` objects are uploaded one-by-one to `/api/chat/attachments`; this means PDF parsing occurs after the user sends the message, not when the file is selected. The API validates identity, query/model/IDs, ownership and conversation association; creates a conversation for a first message; associates staged attachments; loads conversation memory; persists the user message; and refreshes the conversation timestamp.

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

The abstraction is partial rather than pluggable: provider configuration is a small `groq | gemini` branch with fixed URLs and fixed model IDs, not a generic provider registry. Gemini's key lookup is `GEMINI_API_KEY ?? AI_API_KEY`; Groq requires `GROQ_API_KEY`.

### H. Resource preview and file delivery

Search results include `documentId`, title, filename, page range, heading path, `sourceUrl`, and whether original bytes exist. Clicking a source opens the shared `SourcePreviewPanel`. For an HTTP(S) source URL it uses an iframe. Otherwise it embeds `/api/documents/{documentId}/file`, optionally with a page fragment. The file endpoint authenticates, looks up a document by both ID and user ID, then reads only the requested byte range with SQL `substring` and base64 decoding. It supports `Range`, `If-Range`, `If-None-Match`, 206/304/416, private caching, inline display, or `?download=1` attachment disposition.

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

`source_url` is available in the schema and UI, but the checked-in workspace upload path writes PDF files and does not set a URL. How non-PDF/external document records enter the DB is not verified.

## 7. API architecture

All business routes run in Next.js route handlers. Session checks use Better Auth; JSON responses use `Response.json`. The frontend uses `fetch` except the workspace upload form, which uses `XMLHttpRequest` for progress. Multipart fields are parsed with `request.formData()`.

| Method/path | Auth | Request | Success response / behavior | Validation and errors |
|---|---|---|---|---|
| `GET, POST /api/auth/*` | Managed by Better Auth | Provider-specific Better Auth protocol | OAuth/session/account operations; exact subroutes are Better Auth-managed | Catch-all delegates to `toNextJsHandler`; provider setup is conditional on env credentials. |
| `POST /api/upload` | Required | multipart `file` | `{ filename, chunkCount }` after processing and DB persistence | 401 unauthenticated; 400 missing/invalid PDF; 413 >20 MiB; 409 duplicate; 502 processor connection/payload; processor status propagated; 500 DB save failure. |
| `POST /api/resources/search` | Required | JSON `{ query: string }` | `{ results: RetrievedChunk[], relevanceThreshold }`, limit 50 | 401; 400 empty or >2,000 chars; 503 retrieval/embedding/db failure. |
| `POST /api/chat/search` | Required | `{ query, model?, conversationId?, attachmentIds? }` | `{ conversationId, results, answer, citations, model?, relevanceThreshold, noRelevantMaterial }` | 401; 400 invalid/empty/long query, invalid model shape, >5 IDs; 404 unknown/foreign attachment or conversation; 409 attachment belongs to another conversation; 503 retrieval/generation failure. |
| `GET /api/chat/models` | Required | None | `{ models: [{id,name}], defaultModel }` | 401; 503 model configuration issue. Active list currently contains only Groq primary. |
| `GET /api/chat/conversations` | Required | None | `{ conversations: [{id,topic,updatedAt}] }`, newest update first | 401; DB errors are not caught locally. |
| `DELETE /api/chat/conversations` | Required | None | `{ ok: true, deletedCount }` | 401; explicitly deletes the user's message rows and then owned conversations; attachment rows cascade. |
| `GET /api/chat/conversations/{conversationId}` | Required | Path ID | `{ conversation, messages }`; can reconstruct missing legacy citation metadata | 401; 404 not owned/not found; DB/search failures may propagate. |
| `DELETE /api/chat/conversations/{conversationId}` | Required | Path ID | `{ ok: true }` | 401; 404 missing/not owned; deletes messages, then owned conversation. |
| `POST /api/chat/attachments` | Required | multipart `file`, optional `conversationId` | `{ attachment: {id,conversationId,filename,chunkCount,mimeType,kind} }` | 401; 400 unsupported type/invalid conversation/invalid image/PDF signature; 404 conversation not owned; 413 size >=5 MiB; 500 persistence failure; 502 processor failure. `maxDuration=240`. |
| `DELETE /api/chat/attachments?id=...` | Required | Query `id` | `{ ok: true }` | 401; 400 missing ID. Deletes only matching owner row, but returns success even if no row matched. |
| `GET /api/documents/{documentId}/file` | Required | Path ID; optional `Range`, `If-Range`, `If-None-Match`; `?download=1` | PDF bytes with 200/206, 304, content-range/etag headers | 401; 404 not owned/no original; 416 invalid range. Private cache, `Vary: Cookie`, `X-Content-Type-Options: nosniff`. |

### API/data implementation notes

- `/api/chat/search` persists the user message before retrieval and generation. A downstream 503 therefore does not roll back the user message or new conversation.
- Conversation summary and rewriter calls are internal module calls, not exposed endpoints.
- Embeddings are only reachable through the Python service (`/embed`); that service has no auth middleware in `main.py`. It should remain on a trusted network and not be exposed publicly without additional controls.
- Main upload processor parsing catches `formData()` only indirectly (not with a dedicated error response); malformed multipart requests may become framework errors.
- There is no API endpoint for workspace document list/update/delete. The resource screen is search-driven; upload creates documents, and the file endpoint reads them.

## 8. AI and retrieval architecture

### Chunk/vector representation

- Both workspace `chunks` and `chat_attachment_chunks` use pgvector `vector(1024)`.
- Docling `HybridChunker` uses `OpenAITokenizer` with the `text-embedding-3-small` tokenizer and `max_tokens=1000`, `merge_peers=True`. This tokenizer setting does not mean the default embedding provider is OpenAI: the default configured model is Qwen 3 Embedding 0.6B through a local OpenAI-compatible endpoint.
- Chunk metadata includes sequential `chunk_index`, page numbers inferred from Docling provenance, and heading path. Workspace stores the index in `start_position`; attachment schema calls it `chunk_index`.
- Active Python batch size is 64. The TypeScript upload handler validates vectors as 1,024 finite values before persistence.

### Hybrid retrieval scoring

`src/lib/retrieval/search.ts` constants:

| Setting | Current value | Meaning |
|---|---:|---|
| `DEFAULT_RELEVANCE_THRESHOLD` | `0.40` | Semantic score cutoff; lexical overlap cannot bypass it. |
| `CANDIDATE_LIMIT` | `100` | Candidate count for vector path and separately for full-text path. |
| `DEFAULT_RESULT_LIMIT` | `15` | Chat default. Callers may pass a limit clamped to 1–50. |
| Semantic contribution | `0.8` | `1 - cosine_distance`, clamped to [0,1]. |
| Lexical contribution | `0.2` | `ts_rank_cd` normalized by max lexical rank for this query. |

Final score: `0.8 * semantic_score + 0.2 * normalized_lexical_score`. Rows are filtered on semantic score `>= threshold`, then ordered by relevance descending, semantic descending, and ID. Candidate search is user-scoped and excludes chunks without a document. The vector HNSW index is approximate nearest-neighbor infrastructure; exact retrieval recall is not established by code.

Attachment retrieval is a separate cosine-only query. It validates/uniques attachment IDs, joins attachments by user, ranks each attachment's chunks, takes at most four per attachment and up to twelve total. No semantic threshold is applied to this path.

### Context construction and citations

Workspace passages are formatted with citation IDs `[S1]...`, document title, filename, page range, heading path, and text. Attachment passages are `[A1]...` with filename and page/chunk. Images are labeled `[I1]...` and passed as data-URI `image_url` content parts. The system prompt explicitly treats retrieved text and images as untrusted evidence, limits factual support to supplied context, requires citations for factual claims, and constrains domain to the SOR curriculum.

`answerFromRetrievedChunks()` removes citation markers whose IDs are not among the prompt's source IDs. If the generated answer contains no citation marker, it appends a `Sources:` list. Its `GroundedAnswer.citations` value contains only workspace `chunks` citations; attachment/image citation markers can be present in answer text but are not represented as source objects in that returned citations array. The UI can open workspace citations and renders retrieved-result/source disclosures.

### Local vs cloud embedding behavior

The active processor uses one OpenAI-compatible client and a configurable `EMBEDDING_BASE_URL`; default is local `http://localhost:1235/v1`, while the README describes using OpenAI by setting the base URL/model/key. It does not currently branch on `EMBEDDING_PROVIDER`. Embeddings are always expected to be 1,024 dimensions to match the DB schema. Changing to a provider/model with another dimension requires coordinated schema/index and data re-embedding work.

## 9. Document processing architecture

### Supported file types and limits

| Workflow | Supported formats | Size limit | Raw file persistence |
|---|---|---:|---|
| Workspace upload | PDF only | Up to and including 20 MiB in TypeScript; Python rejects sizes greater than 20 MiB | Full PDF in `documents.source_data` bytea. |
| Chat attachment | PDF, JPEG, PNG, WebP, GIF | Strictly less than 5 MiB (`file.size >= 5 MiB` rejected) | PDF raw bytes discarded after processing; image bytes saved as `chat_attachments.image_data`. |

Workspace TypeScript validation checks suffix and MIME; Python checks PDF suffix, size, and `%PDF-` magic bytes. Chat upload checks extension and MIME, checks PDF magic bytes, and validates supported image signatures in TypeScript. There is no malware scanning, PDF page-count cap, decompression-bomb guard, or content quarantine found.

### Processor execution

`src/services/pdf-processor/main.py` constructs one global `DocumentConverter` via `parser.converter` and exposes:

- `GET /` — health-like response `{"message":"PDF Processor API is running"}`; no external health monitor config is present.
- `POST /embed` — validates text length 1–20,000, calls the configured embedding client, returns one vector.
- `POST /process-pdf` — validates and reads upload; writes a named temporary PDF; converts; chunks; embeds all chunk strings in batches; returns filename, page count, chunk count, chunks; removes temp file in `finally`.

PDF conversion, chunking, and cleanup run inside an async FastAPI endpoint but the Docling conversion/chunking calls are synchronous. Embedding network requests are async. The service is called synchronously as part of the Next route request; no asynchronous job record or queue exists.

`parser.py` defines `parse_pdf()` that exports Markdown/page/table counts, but the active `/process-pdf` endpoint does not call this function. `embeddings101.py` is commented-out provider selection, not active implementation. The checked-in `requirements.txt` does not list `docling`, `docling-core`, or `tiktoken`, despite active imports; processor installation therefore needs additional packages or a separately managed environment (not verified).

## 10. Frontend architecture

### Routes and component composition

| Browser route | Purpose |
|---|---|
| `/` | Main chat workspace, recent conversations, settings/model selector, attachment composer, message/source rendering. |
| `/auth` | Google/GitHub OAuth buttons and auth status. |
| `/profile` | Current user's profile and sign out. |
| `/upload` | Protected-by-UI workspace PDF upload screen; API enforces actual auth. |
| `/resources/search` | Hybrid search results, document deduplication, pagination, source preview. |

Root `layout.tsx` sets metadata, imports `globals.css`, and wraps pages in `ThemeProvider`. Chat/search/auth/upload/profile screens are client components. `SourcePreviewPanel` and `MarkdownContent` are reusable client components.

### State and data fetching

- Chat state is held locally in `page.tsx` with React hooks: messages, selected conversation, search/loading flags, attached `File` objects, model, delete confirmation, settings, and open source preview. Request/version refs prevent stale chat/conversation responses from mutating the current view.
- `authClient.useSession()` supplies client auth state. Conversation loading is performed by fetch; lists refresh on window focus.
- Model preference and theme are stored in `localStorage` (`ragapp:ai-model`, `ragapp:theme`). Theme context applies `data-theme` to `document.documentElement` and a `dark-mode` class on body.
- Resource search state is local (`query`, results, page, loading/error, selected preview). Search form posts once per submit; deduplication by normalized title occurs client-side.
- Workspace upload uses XHR for upload progress and a separate “processing” phase once bytes are sent. Chat attachments are selected locally, then posted only after the message is submitted; the chat screen shows staged files and per-file processing progress.
- Assistant Markdown uses `react-markdown`, GFM, math plugins and KaTeX. It rewrites valid `[S#]` markers into clickable `#source-S#` links; clicking opens matching source preview.
- Responsive CSS changes the chat sidebar to icon-only/narrow layouts and moves search PDF preview below the clicked result on mobile.

No shared query cache or frontend data-fetching library is used. There is no client-side global store beyond theme context. Errors and loading states are rendered in each screen.

## 11. Security and access control

### Implemented controls

- Better Auth sessions are DB-backed through Drizzle; auth state is exposed to the frontend through Better Auth React client.
- Every application API route (except the Better Auth catch-all) checks for a session before processing.
- Workspace retrieval includes user predicates on chunks and documents. Document file queries require both document ID and user ID.
- Conversation get/delete and attachment selection/deletion are owner-scoped. Chat attachment retrieval joins attachment ownership and chunk ownership.
- Main PDF size/type and chat attachment type/size checks are server-side, with PDF signature validation in Python/chat route and image signature validation for chat images.
- Query strings are capped at 2,000 characters. Attachment arrays are capped at five IDs. SQL data values are parameterized through Drizzle SQL templates.
- Environment variables are validated with `@t3-oss/env-nextjs`; secret values are not in source. Better Auth secret has a minimum length of 32 characters.
- PDF response is private, varies on Cookie, adds `X-Content-Type-Options: nosniff`, and limits reads to the owner.
- `SourcePreviewPanel` accepts only `http:`/`https:` `sourceUrl` values before iframe embedding.

### Missing or not verified

- No rate limiting, abuse quotas, user-level document quota, CAPTCHA, or request throttling is present.
- No explicit API-origin/CSRF policy is visible for application POST/DELETE routes beyond Better Auth's cookie integration; deployment cookie/origin behavior is not verified.
- The PDF processor has no authentication in `main.py`; it must be network-restricted if deployed separately.
- No antivirus/malware scanning, PDF sandbox, URL-fetching service, or file-content sanitization beyond parser/signature checks.
- No explicit CSP, security-header policy, or iframe sandbox is configured in `next.config.ts`. The external source iframe does not set `sandbox`.
- Raw workspace PDFs and images are in PostgreSQL bytea. Encryption-at-rest configuration is delegated to the DB host and not verified here.
- No audit log for data access/deletion is present. Errors can log stack traces and provider error bodies (truncated to 2,000 chars); review production log access/retention.
- OAuth provider credentials are optional, so an incomplete deployment can show auth UI but fail to initialize a selected provider. Environment coverage in production is not verified.
- `auth.ts` still configures Better Auth `appName: "RagApp"` while visible UI/metadata are branded “SOR Study Assistant”; this is a branding/configuration inconsistency, not an authorization issue.

## 12. Asynchronous work and performance

There is no queue, scheduler, background worker, workflow orchestrator, or cache implementation in the repository. Upload, parse, chunk, embed, database writes, query retrieval, question rewrite, model generation, and memory summary are all request-scoped operations. Browser calls are asynchronous, but processing is not deferred from the API response.

Timeouts/batching found:

| Operation | Behavior |
|---|---|
| Workspace PDF processor call | 180-second AbortSignal timeout; route has no `maxDuration` export. |
| Chat attachment processor call | 180-second timeout; route exports `maxDuration = 240`. |
| Chat search | Route exports `maxDuration = 300`; answer fetch timeout is 240 seconds per try and can retry. |
| Query embedding proxy | 60-second timeout; no retry in TypeScript. |
| Python embeddings SDK | 90-second client timeout; ingestion batches 64 inputs. |
| Conversation summary | 30-second timeout, no retry. |
| Standalone question rewrite | 20-second timeout, no retry; failure falls back to original question. |
| DB chunk writes | Workspace and attachment inserts are split into batches of 50. |

Potential bottlenecks: Docling CPU/memory use occurs synchronously inside request workers; request bodies and files are buffered into memory; workspace PDFs up to 20 MiB and images up to five 5-MiB attachments can be moved through request/DB/model paths; bytea storage can enlarge DB backups and range reads use base64 encoding; HNSW filtering by user may affect recall/performance; repeated image bytes are included in every conversation answer context once attached. No cache exists for embeddings, retrieval results, or model output.

## 13. Deployment and infrastructure

### Confirmed configuration

- Next scripts: `npm run dev`, `npm run build`, `npm run start`; no custom server entrypoint.
- Database URL feeds `drizzle-orm/neon-http`; package is `@neondatabase/serverless`.
- Python service README starts `uvicorn main:app --reload --port 8000` from `src/services/pdf-processor`.
- `PDF_PROCESSOR_URL` defaults to `http://localhost:8000` in upload, attachment, and embedding proxy modules.
- Python embedding endpoint defaults to `http://localhost:1235/v1`.
- No deployment platform or production service URL is checked in. No Dockerfile, Compose, Helm/Kubernetes, serverless config, or CI/CD pipeline was found. `.vercel` is ignored; README's Vercel section is generic only.

### Environment variables (names and purposes; values omitted)

| Variable | Used for / status |
|---|---|
| `DATABASE_URL` | Required by `serverEnv`; Drizzle/Neon PostgreSQL connection. |
| `BETTER_AUTH_SECRET` | Required, minimum 32 chars; Better Auth signing/encryption secret. |
| `BETTER_AUTH_URL` | Optional Better Auth base URL. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Enable Google OAuth when both are set. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Enable GitHub OAuth when both are set. |
| `PDF_PROCESSOR_URL` | Next server to Python FastAPI URL; not declared in `serverEnv`, read directly from `process.env`; defaults to localhost:8000. |
| `GROQ_API_KEY` | Required for primary Groq answer and Groq memory calls. |
| `GEMINI_API_KEY` | Gemini fallback/image calls. |
| `AI_API_KEY` | Legacy/backward-compatible fallback when `GEMINI_API_KEY` is unset. |
| `EMBEDDING_BASE_URL` | Python OpenAI-compatible embedding endpoint. |
| `EMBEDDING_MODEL` | Python embedding model ID; also declared in Next server env but active usage is Python. |
| `EMBEDDING_API_KEY` | Python embedding endpoint credential. |
| `OPENAI_API_KEY` | Python embedding credential fallback when `EMBEDDING_API_KEY` is absent; used if configured OpenAI endpoint. |
| `AI_BASE_URL`, `AI_MODEL`, `AI_MODELS`, `BASE_URL` | Declared in `src/data/serverenv.ts` but no active references were found outside the schema. |
| `EMBEDDING_PROVIDER` | Appears only in commented `embeddings101.py` and an error-message check; not an active provider switch. |

Python-specific values are read with `os.getenv` and are not validated by the Next.js `serverEnv` schema. Python version and deployment runtime are not declared.

## 14. Error handling and logging

- Upload validation returns explicit 400/413/409 responses. Processor connectivity returns 502; processor validation errors are translated to 502; save failures log a concise DB error and return 500. Duplicate unique-constraint races return 409.
- Chat attachment image/PDF persistence is caught. PDF chunk failure attempts to delete the parent attachment (cascade should clear child chunks); cleanup errors are swallowed. Image save failure returns 500.
- Chat route wraps rewrite/retrieval/generation/persistence in one try/catch, tracks a `retrieval` vs `answer generation` stage, logs the error, and returns a generic stage-specific 503 except selected configuration errors.
- Retrieval API routes catch failures and return a generic 503. Embedding responses are shape-checked for 1,024 finite numbers.
- LLM request handling retries selected status codes and network `TypeError`s, logs provider status/body excerpt, parses OpenAI-compatible result shape, and errors on empty result. Gemini fallback errors are surfaced through the chat route.
- Summary errors are logged and tolerated; rewrite errors are logged and the original question is reused.
- Browser pages parse JSON through a shared `readJson` helper in the chat page; upload displays XHR progress and server messages; search displays an error state; auth displays OAuth failures.

Gaps: not all list/detail/delete/file routes catch database errors; no global structured error schema; several multi-step DB changes are nontransactional; processor returns `str(e)` for some runtime errors and hides other exception detail behind a generic message; no distributed trace/request ID or metrics are implemented.

## 15. Design decisions and trade-offs

The following are engineering interpretations based on the code, not documented ADRs:

- **Separate Python processor:** Docling and embedding dependencies are Python-centric, so a FastAPI boundary allows the Next server to delegate parsing/chunking and share the same embedding implementation for both ingestion and queries. Cost: another runtime to deploy and secure, plus HTTP timeout coupling.
- **Postgres + pgvector:** Relational ownership, resource metadata, vectors, messages, and source bytes are kept together. It simplifies joins/authorization and avoids a separate vector store; vector/full-text scale and large bytea growth are likely future constraints.
- **Neon HTTP driver:** A serverless-friendly DB transport fits a Next runtime with potentially short-lived server workers. Actual hosting/provider is inferred from the package and driver, not proven.
- **Hybrid retrieval:** The 80/20 semantic/lexical score is designed to combine conceptual similarity and exact terms. The semantic floor prevents lexical-only false positives. The threshold and ranking need evaluation against actual course documents.
- **Separate attachment schema:** Conversation files are isolated from durable workspace documents and can be deleted with conversations. PDF attachment raw bytes are discarded after processing, while images are kept because inference requires image content.
- **Provider fallback:** Groq primary with Gemini fallback improves answer availability; image support routes to Gemini for the current text-only primary. Provider switch logic is duplicated/limited rather than a plug-in abstraction.
- **Browser-local model/theme settings:** No user preference table is needed, but choices do not synchronize between devices. Available models are currently only the primary, so the model selector is effectively a single-option setting.

## 16. Limitations, risks, and prioritized improvements

| Priority | Finding | Impact | Practical improvement |
|---|---|---|---|
| **Critical** | Migration folders contain overlapping DDL; `20261205174041_slow_ares` repeats documents/chunk DDL from earlier migrations without idempotent guards. No migration journal was found. | Fresh DB setup or upgrades can stop midway or diverge from the Drizzle schema. | Reconcile migrations against a known schema, add/restore Drizzle journal metadata, and verify a clean database migration in CI before further schema changes. |
| **High** | Workspace document insert and chunk batches are not transactional. | Failed chunk insertion can leave a duplicate-blocking document with incomplete searchable content. | Wrap document and all chunk inserts in a transaction or stage and atomically publish only after all batches succeed; add cleanup/retry semantics. |
| **High** | PDF processing and LLM/retrieval are synchronous HTTP work; no queue/worker. | Long files or provider latency can exceed host limits, tie up workers, and make retries expensive. | Add a durable job queue/status model if processing volume requires it; otherwise enforce explicit platform limits and cap pages/tokens. |
| **High** | Python requirements omit active imports (`docling`, `docling_core`, `tiktoken`) and are unpinned. | Reproducible installs can fail or produce incompatible parser/model behavior. | Declare and pin the complete processor dependency set; document supported Python version and build the service artifact in CI. |
| **High** | No deployment/infrastructure definition for the Python processor or embedding endpoint. Defaults use localhost. | Production Next runtime may not reach processor or local model service; AI-related endpoints can fail entirely. | Provide deployment-specific service URLs/network policy and health/readiness checks; document which component hosts the embedding model. |
| **High** | No rate limiting, per-user quotas, or per-page cap. | Authenticated users can trigger expensive parsing, embeddings, repeated LLM calls, and large DB storage. | Add route limits, upload quotas, page-count/token caps, and provider usage monitoring. |
| **Medium** | LLM “provider abstraction” is a fixed Groq/Gemini branch; current model list contains only GPT-OSS 120B. | New models/providers require code edits; vision-model IDs are not selectable through current model API. | Make provider/model capability config explicit and validate server-side; expose only models that are actually supported. |
| **Medium** | Embedding dimension is hard-coded across Python, TypeScript validation, and DB schemas. | Changing model/dimensions requires synchronized migration and full re-embedding; mixed vectors cannot be queried. | Store embedding model/version metadata and plan index/table migration with re-embedding before provider changes. |
| **Medium** | Attachment PDF retrieval uses top-N cosine distance with no minimum threshold. | Weak attachment matches may be included as context, particularly when an attached PDF is unrelated. | Calibrate an attachment similarity cutoff and return diagnostic scores to internal logs/telemetry. |
| **Medium** | Every conversation attachment is loaded into each follow-up context; images are re-encoded to base64 for each request. | Repeated image payloads and old PDFs consume latency/context; five 5-MiB images can be a large request. | Add per-message attachment selection, image-size/total-context caps, and attachment lifecycle controls. |
| **Medium** | Resource deduplication is by normalized title in the UI, not document ID/content hash. | Two distinct files with the same title are collapsed into one result; server still returns chunks. | Deduplicate by document ID, or make title-level grouping explicit in the result model. |
| **Medium** | Workspace resource CRUD is incomplete: no listing/edit/delete endpoint or UI was found. | Users can upload but cannot remove a bad/obsolete workspace document through the UI. | Add owner-scoped resource management only if product requirements call for it, including cascaded chunk deletion. |
| **Medium** | Some multi-step deletes and writes are not transactional; document reads and conversation API errors can propagate unformatted. | Partial state and inconsistent error surfaces are possible. | Use transactions where multiple rows must change together; standardize route error handling and DB failure responses. |
| **Low** | Client-side user/model/theme preferences are localStorage-only; server Better Auth app name remains `RagApp` while UI says SOR Study Assistant. | Settings do not sync across devices; provider/browser branding can be inconsistent. | Decide whether preferences should be user-level and align Better Auth app name with current visible brand. |
| **Low** | `parser.py`, commented `embeddings101.py`, unused environment declarations, and sample schema file remain alongside active paths. | Increases onboarding ambiguity and risk of configuring inactive code. | Clearly label/remove only after confirming no deployment scripts depend on them; document active configuration. |

## 17. End-to-end architecture summary

### Major services and responsibilities

| Service/module | Responsibility |
|---|---|
| Browser UI | OAuth entry, chat, conversation history, workspace PDF upload, hybrid search, settings, theme and preview interactions. |
| Next.js App Router | Pages plus authenticated REST route handlers and orchestration. |
| Better Auth | OAuth/session/account lifecycle, persisted through Drizzle. |
| Drizzle/Neon PostgreSQL | Relational data, PDF/image bytes, JSON metadata, pgvector embeddings and indexes. |
| Retrieval library | Query embedding proxy, hybrid candidate selection, 0.8/0.2 score and threshold. |
| Chat/AI modules | Memory summary, standalone question rewrite, grounded prompt, Groq/Gemini call, citations. |
| FastAPI PDF processor | PDF validation, Docling conversion, hybrid chunking, embedding endpoint. |
| Embedding provider | 1,024-dimensional vectors through OpenAI-compatible API; local endpoint default, cloud option in README/config. |
| Groq / Gemini | Non-streamed LLM answer, rewrite/summary, fallback and current image reasoning. |

### Complete high-level flow

```mermaid
flowchart LR
  User[Authenticated student]
  UI[Next.js client pages]
  API[Next.js API routes]
  Auth[Better Auth sessions and OAuth]
  DB[(PostgreSQL + pgvector)]
  PDF[FastAPI + Docling]
  Embeddings[OpenAI-compatible embedding model]
  Retrieval[Hybrid vector and full-text retrieval]
  LLM[Groq primary / Gemini fallback]
  User --> UI
  UI --> API
  UI --> Auth
  API --> Auth
  API --> PDF
  PDF --> Embeddings
  API --> Embeddings
  API --> Retrieval
  Retrieval --> DB
  API --> DB
  Auth --> DB
  API --> LLM
  LLM --> API
  API --> UI
```

### Environment and external integration checklist

External integrations evidenced in code: Google OAuth, GitHub OAuth, Neon-compatible PostgreSQL, Groq Chat Completions, Gemini's OpenAI-compatible Chat Completions endpoint, and an OpenAI-compatible embedding endpoint (local default / OpenAI documented alternative). Docling is an in-process Python package, not a hosted integration. No object storage, analytics, telemetry, email provider, workflow engine, or queue integration was found.

### Implemented vs not implemented / not verified

**Implemented:** user-scoped OAuth sessions; workspace PDF ingestion and exact-byte dedupe; stored document bytes and searchable chunks; hybrid resource search; chat answers grounded in retrieved resources; source citations and PDF preview; conversation persistence/memory; separate chat PDF/image attachments; Groq/Gemini fallback; per-user conversation delete; theme persistence.

**Not implemented or not found:** email/password UX; admin/role-based access; resource edit/delete/list screen; workspace resource CRUD APIs; dedupe for chat attachments; background job queue; object storage; external telemetry; user-level quotas/rate limiting; streaming LLM output; automated migration verification pipeline; deployment manifest for the Python service and embedding endpoint.

**Not verified:** live database schema/migration state, active provider credentials/models beyond hard-coded defaults, production hosting/platform, Python runtime/dependency installation, remote source URL ingestion, and operational observability.

### Senior engineer onboarding priorities

1. Resolve migration history and establish a repeatable clean-database setup before making schema changes.
2. Run/operate the Python processor and embedding endpoint as explicit services; document their dependency and network boundaries.
3. Make workspace document + chunk persistence atomic and recoverable.
4. Add operational controls around synchronous CPU/LLM work (limits, quotas, timeouts and monitoring).
5. Preserve the 1,024-dimension embedding contract or plan a complete migration/re-embedding process before model changes.
6. Keep authorization predicates on every new document, message, and attachment query; the existing design depends on per-user filtering in application SQL.

