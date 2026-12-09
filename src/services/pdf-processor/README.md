# PDF processor

Run the FastAPI service from this directory:

```sh
uvicorn main:app --reload --port 8000
```

The processor uses the OpenAI Python SDK with the OpenAI-compatible local
endpoint `http://localhost:1235/v1` and
`text-embedding-qwen3-embedding-0.6b` by default. Install the dependencies in
`requirements.txt` before starting the service. The Qwen model returns 1024
dimensions by default; the processor checks this against the database schema
and does not send a `dimensions` option to local servers.

You can override `EMBEDDING_BASE_URL`, `EMBEDDING_MODEL`, and
`EMBEDDING_API_KEY`. To use OpenAI directly, set `EMBEDDING_BASE_URL` to
`https://api.openai.com/v1`, `EMBEDDING_MODEL=text-embedding-3-small`, and
provide `OPENAI_API_KEY`. That model is requested with 1024 dimensions to match
the database schema.

For example, production processor environment:

```sh
OPENAI_API_KEY=your-openai-api-key
EMBEDDING_BASE_URL=https://api.openai.com/v1
EMBEDDING_MODEL=text-embedding-3-small
```

The chunker uses the `text-embedding-3-small` tokenizer with a 1000-token
chunk limit for both providers.
The RagApp server calls this service at `http://localhost:8000` by default; set
`PDF_PROCESSOR_URL` in the Next.js server environment if it runs elsewhere.

## Authentication

Every endpoint except `/` requires the `X-Processor-Token` header to match the
`PDF_PROCESSOR_TOKEN` environment variable (at least 32 characters). If the
variable is unset, those endpoints return 503. Set the same value as
`PDF_PROCESSOR_TOKEN` in the Next.js environment, for example in PowerShell:

```powershell
$env:PDF_PROCESSOR_TOKEN = "<same value as the Next.js .env>"
uvicorn main:app --reload --port 8000
```

Uploads are limited to PDF files up to 20 MB. The Next.js upload route checks the
RagApp session and saves processed chunk vectors to the configured database.
