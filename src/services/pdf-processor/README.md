# PDF processor (Docling)

FastAPI service that extracts text from PDFs with Docling, splits it into
chunks, and creates 1024-dimension embeddings with `gemini-embedding-001`.

There are two PDF processor services with the same API:

| Folder | Image | Extractor | RAM | Where it runs |
|---|---|---|---|---|
| `src/services/pdf-processor` (this one) | `pdf-processor` | `docling`: layout, table and OCR models. Keeps headings, tables and reading order; reads scanned pages. | 2–3 GB | Your own computer, reached through a tunnel. |
| [`src/services/pdf-processor-lite`](../pdf-processor-lite/README.md) | `pdf-processor-lite` | `pypdf`: reads the PDF's text layer page by page. No OCR; tables and columns are flattened; no headings. | ~200 MB | Always on, e.g. Render's free plan. Also serves embeddings for search. |

`embeddings.py` must be identical in both folders (CI checks this), because
both services write vectors to the same database.

The Next.js app always uses the pypdf processor at `PDF_PROCESSOR_URL`. Admins
can choose Docling in the admin dashboard and enter its URL; while Docling is
chosen and online, new PDFs go to it, and when it is offline they fall back to
pypdf. Each document records which extractor read it, and users see this on
uploads, sources and chat answers.

## Endpoints

| Endpoint | Purpose | Embedding task |
|---|---|---|
| `GET /` | Health check (no auth); reports `extractor` (`docling` or `pypdf`) | - |
| `POST /embed` | Embed one search query | `RETRIEVAL_QUERY` |
| `POST /process-pdf` | Extract, chunk and embed a PDF | `RETRIEVAL_DOCUMENT` |
| `POST /extract-pdf` | Extract and chunk a PDF (no embeddings) | - |
| `POST /embed-batch` | Embed up to 64 document chunks | `RETRIEVAL_DOCUMENT` |

Every endpoint except `/` requires the `X-Processor-Token` header to match
`PDF_PROCESSOR_TOKEN` (at least 32 characters). If the variable is unset, those
endpoints return 503. Both processors and the Next.js app use the same token.

Extraction runs on a worker thread, one PDF at a time per instance, so `/embed`
keeps answering search queries while a PDF is being processed. A PDF with no
readable text returns 422.

## Environment

| Variable | Required | Default |
|---|---|---|
| `PDF_PROCESSOR_TOKEN` | yes | - |
| `GEMINI_API_KEY` | yes (Gemini provider) | - |
| `EMBEDDING_PROVIDER` | no | `gemini` |
| `EMBEDDING_MODEL` | no | `gemini-embedding-001` |
| `EMBEDDING_RPM` | no | `100` (Gemini requests per minute to stay under) |
| `EMBEDDING_TPM` | no | `30000` (Gemini tokens per minute to stay under) |

Both processors write vectors to the same database, so **they must use the same
embedding model** (`EMBEDDING_PROVIDER` and `EMBEDDING_MODEL`). Vectors from different models can't be compared, and mixing
them breaks search. `EMBEDDING_PROVIDER=openai-compatible` (with
`EMBEDDING_BASE_URL`, `EMBEDDING_MODEL`, `EMBEDDING_API_KEY`) is only for
offline experiments against a separate database.

After changing the embedding model, re-embed everything already stored. First
switch every processor that writes to the database to the new model, and make
sure no uploads, chat attachments or Drive imports are running; chunks written
during the run keep their old vectors. Then, from the repository root:

```powershell
npx tsx scripts/reembed-chunks.mts        # dry run: shows counts
npx tsx scripts/reembed-chunks.mts --yes  # re-embeds and writes in one transaction
```

## Run locally without Docker

```powershell
cd src/services/pdf-processor
$env:PDF_PROCESSOR_TOKEN = "<same value as the Next.js .env>"
$env:GEMINI_API_KEY = "<your Gemini API key>"
uvicorn main:app --reload --port 8000
```

Install dependencies with `pip install -r requirements.txt` (plus `torch` and
`torchvision`; see the Dockerfile for the CPU-only install). To run the pypdf
service instead, see [`../pdf-processor-lite`](../pdf-processor-lite/README.md).

## Docker

The image is about 4 GB. It runs `warmup.py` at build time, which converts a
tiny PDF so every Docling, OCR and tokenizer model is baked in; at runtime it
uses `HF_HUB_OFFLINE=1` and never downloads models.

```sh
docker build -t pdf-processor src/services/pdf-processor
docker run -p 8080:8080 -e PDF_PROCESSOR_TOKEN=... -e GEMINI_API_KEY=... pdf-processor
```

The `PDF processor image` GitHub Actions workflow builds and smoke-tests both
images when files in either folder change, and on `main` pushes them to Docker Hub
as `<user>/pdf-processor-lite` and `<user>/pdf-processor`.

## Free deployment: pypdf on Render, Docling on your computer

### 1. Database migration

From the repository root, once:

```powershell
npm run db:migrate
```

It adds the `app_settings` table and an `extraction_method` column to
documents and chat attachments, and marks existing PDFs as read by Docling.

### 2. pypdf processor on Render

1. Sign up at render.com (the free plan needs no card).
2. **New** → **Web Service** → **Existing image**, and enter
   `docker.io/<your Docker Hub user>/pdf-processor-lite:latest`. The Docker Hub
   repository must be public.
3. Instance type **Free**. Add environment variables `PDF_PROCESSOR_TOKEN`
   (a new production token, e.g. `python -c "import secrets; print(secrets.token_hex(32))"`)
   and `GEMINI_API_KEY`. Set the health check path to `/`.
4. Deploy. Put the service's `https://<name>.onrender.com` URL in Vercel as
   `PDF_PROCESSOR_URL`, and the same token as `PDF_PROCESSOR_TOKEN`, then
   redeploy Vercel.
5. Optional: copy the service's **Deploy Hook** URL (Settings) into a GitHub
   repository secret named `RENDER_DEPLOY_HOOK_URL`. CI then redeploys Render
   after each new lite image.

A free Render service sleeps after about 15 minutes without traffic. The next
request (a search or an upload) waits up to a minute while it starts.

### 3. Docling on your computer

The step-by-step guide, including a one-command helper script
(`scripts/docling.ps1`), is in [docs/DOCLING_LOCAL_SETUP.md](../../../docs/DOCLING_LOCAL_SETUP.md).
The manual commands are:

Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
(`winget install --id Cloudflare.cloudflared`), then:

```powershell
docker pull <your Docker Hub user>/pdf-processor:latest
docker run -d --name docling -p 8080:8080 `
  -e PDF_PROCESSOR_TOKEN=<same token as Render> -e GEMINI_API_KEY=<your key> `
  <your Docker Hub user>/pdf-processor:latest
cloudflared tunnel --url http://localhost:8080
```

`cloudflared` prints an `https://<random>.trycloudflare.com` URL. Quick tunnels
need no account, but the URL changes every time `cloudflared` restarts, and
Cloudflare ends requests that take longer than about 100 seconds (a very large
PDF then falls back to pypdf).

### 4. Choose the method

In the admin dashboard, under **PDF extraction**, paste the tunnel URL, choose
**Docling** and save. The panel shows whether each processor is online and
which method new PDFs will use. When you stop Docling, new PDFs automatically
use pypdf; choose pypdf there to stop checking for Docling.

## Alternative: Cloud Run (needs a billing account)

Run these once from the repository root in PowerShell, with the
[gcloud CLI](https://cloud.google.com/sdk/docs/install) installed. Replace
`<PROJECT_ID>` and pick a region close to your Neon database and Vercel
deployment (e.g. `us-east1` for Neon `us-east-1`).

### 1. One-time project setup

```powershell
gcloud auth login
gcloud config set project <PROJECT_ID>
gcloud config set run/region us-east1
gcloud config set builds/timeout 3600
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
```

### 2. Secrets

Create a new production token instead of reusing your local one. The values
are written to files without a trailing newline (PowerShell's `>` would write
UTF-16), so the secrets contain no hidden characters.

```powershell
python -c "import secrets; open('token.txt', 'w').write(secrets.token_hex(32))"
gcloud secrets create pdf-processor-token --data-file=token.txt
Get-Content token.txt   # copy this into Vercel as PDF_PROCESSOR_TOKEN
Remove-Item token.txt

Set-Content -NoNewline -Path key.txt -Value "<your Gemini API key>"
gcloud secrets create gemini-api-key --data-file=key.txt
Remove-Item key.txt
```

### 3. Service account with access to only these secrets

```powershell
gcloud iam service-accounts create pdf-processor --display-name "PDF processor"
$SA = "pdf-processor@<PROJECT_ID>.iam.gserviceaccount.com"
gcloud secrets add-iam-policy-binding pdf-processor-token --member "serviceAccount:$SA" --role roles/secretmanager.secretAccessor
gcloud secrets add-iam-policy-binding gemini-api-key --member "serviceAccount:$SA" --role roles/secretmanager.secretAccessor
```

### 4. Build and deploy

In a new project, the account Cloud Build uses for `--source` deploys (the
default Compute Engine service account) may lack permission to build. Grant
it once:

```powershell
$NUM = gcloud projects describe <PROJECT_ID> --format "value(projectNumber)"
gcloud projects add-iam-policy-binding <PROJECT_ID> --member "serviceAccount:$NUM-compute@developer.gserviceaccount.com" --role roles/run.builder
```

Then build and deploy:

```powershell
gcloud run deploy pdf-processor `
  --source src/services/pdf-processor `
  --service-account $SA `
  --memory 4Gi --cpu 2 `
  --min-instances 1 --max-instances 3 `
  --concurrency 4 --timeout 300 `
  --cpu-boost `
  --allow-unauthenticated `
  --set-env-vars EMBEDDING_PROVIDER=gemini,EMBEDDING_MODEL=gemini-embedding-001 `
  --set-secrets PDF_PROCESSOR_TOKEN=pdf-processor-token:latest,GEMINI_API_KEY=gemini-api-key:latest
```

`--source` builds the Dockerfile with Cloud Build and stores the image in
Artifact Registry. The first build takes about 10–20 minutes; later builds
reuse cached layers. Re-run the same command to deploy changes.

Why these settings:

- **4 GiB / 2 CPU:** Docling's layout, table and OCR models plus PyTorch need
  about 2–3 GiB while converting.
- **`--min-instances 1`:** keeps one instance warm so searches don't wait for
  a cold start that loads the models. This instance is billed continuously.
- **`--allow-unauthenticated`:** Vercel calls the service over HTTPS, and
  access is enforced by the `X-Processor-Token` check in the app.
- **`--timeout 300`:** the Next.js routes wait up to 180 seconds for a PDF.

### 5. Connect the Next.js app

```powershell
gcloud run services describe pdf-processor --format "value(status.url)"
```

In Vercel, set `PDF_PROCESSOR_URL` to that `https://...run.app` URL and
`PDF_PROCESSOR_TOKEN` to the production token from step 2, then redeploy.

### Rotating the token

```powershell
python -c "import secrets; open('token.txt', 'w').write(secrets.token_hex(32))"
gcloud secrets versions add pdf-processor-token --data-file=token.txt
Get-Content token.txt   # copy this into Vercel as PDF_PROCESSOR_TOKEN
Remove-Item token.txt
gcloud run services update pdf-processor --update-secrets PDF_PROCESSOR_TOKEN=pdf-processor-token:latest
```

Then update `PDF_PROCESSOR_TOKEN` in Vercel and redeploy.
