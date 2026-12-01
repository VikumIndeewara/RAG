# PDF processor

Run the FastAPI service from this directory:

```sh
uvicorn main:app --reload --port 8000
```

By default, the processor uses the OpenAI-compatible local endpoint
`http://localhost:1235/v1` with `text-embedding-qwen3-embedding-0.6b`. Set
`EMBEDDING_PROVIDER=openai` in production to use OpenAI's
`text-embedding-3-small`; provide `OPENAI_API_KEY` in the processor's
environment. Both providers are configured to return 1024-dimensional vectors
to match the database schema. You can override `EMBEDDING_BASE_URL`,
`EMBEDDING_MODEL`, and, for local servers that require authentication,
`EMBEDDING_API_KEY`.

For example, production processor environment:

```sh
EMBEDDING_PROVIDER=openai
OPENAI_API_KEY=your-openai-api-key
```

The chunker uses the `text-embedding-3-small` tokenizer with a 1000-token
chunk limit for both providers.
The RagApp server calls this service at `http://localhost:8000` by default; set
`PDF_PROCESSOR_URL` in the Next.js server environment if it runs elsewhere.

Uploads are limited to PDF files up to 20 MB. The Next.js upload route checks the
RagApp session and saves processed chunk vectors to the configured database.
