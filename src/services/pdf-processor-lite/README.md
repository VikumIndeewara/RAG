# PDF processor (lite, pypdf)

The always-on PDF processor. It reads each PDF's built-in text layer with
`pypdf`, packs the lines into chunks of up to 500 tokens (with page numbers, no
headings), and creates 1024-dimension embeddings with `gemini-embedding-001`.
It also serves the query embeddings used by search.

It needs about 200 MB of RAM, so it runs on a free 512 MB instance such as
Render. It has no OCR: scanned PDFs return 422, and tables and columns come out
as plain text. For layout-aware extraction, see the Docling service in
[`../pdf-processor`](../pdf-processor/README.md), which has the same API.

## Kept in sync with the Docling service

Both services expose the same endpoints and write to the same database:

- **`embeddings.py` must be identical** in both folders, because vectors from
  different models or settings can't be compared. CI fails if the two copies
  differ, so change both together.
- `main.py` differs only in which extractor it imports, `EXTRACTOR` and the
  no-text message.

Endpoints, environment variables and authentication are documented in
[`../pdf-processor/README.md`](../pdf-processor/README.md#endpoints).

## Run locally

```powershell
cd src/services/pdf-processor-lite
pip install -r requirements.txt
$env:PDF_PROCESSOR_TOKEN = "<same value as the Next.js .env>"
$env:GEMINI_API_KEY = "<your Gemini API key>"
uvicorn main:app --reload --port 8000
```

## Docker

```sh
docker build -t pdf-processor-lite src/services/pdf-processor-lite
docker run -p 8080:8080 -e PDF_PROCESSOR_TOKEN=... -e GEMINI_API_KEY=... pdf-processor-lite
```

The image is about 350 MB. CI builds it, smoke-tests it under a 512 MB memory
limit, and on `main` pushes it to Docker Hub as `<user>/pdf-processor-lite`.
Deploying it to Render is described in
[`../pdf-processor/README.md`](../pdf-processor/README.md#free-deployment-pypdf-on-render-docling-on-your-computer).
