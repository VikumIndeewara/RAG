import asyncio
import hmac
import os
import tempfile

from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from embeddings import EmbeddingQuotaError, create_embeddings
from pypdf_extractor import extract

# Reported by GET / and every extraction response. The Docling service lives in
# ../pdf-processor and shares this API.
EXTRACTOR = "pypdf"

app = FastAPI()

MAX_FILE_SIZE = 20 * 1024 * 1024  # 20 MB

PROCESSOR_TOKEN = os.getenv("PDF_PROCESSOR_TOKEN", "").strip()

# Extraction is CPU-bound and blocking. Run it on a worker thread so /embed
# (search queries) stays responsive, and allow one conversion at a time per
# instance to bound memory use.
_conversion_lock = asyncio.Lock()

NO_TEXT_MESSAGE = "No readable text was found in this PDF. Scanned PDFs need the Docling extractor, which has OCR."


async def convert_pdf(path: str) -> tuple[int, list[dict]]:
    async with _conversion_lock:
        return await run_in_threadpool(extract, path)


def quota_exceeded(error: EmbeddingQuotaError) -> HTTPException:
    """HTTP 429 for a used-up embedding quota. X-Embedding-Quota says which one: "minute" or "day"."""
    headers = {"X-Embedding-Quota": error.kind}
    if error.retry_after:
        headers["Retry-After"] = str(max(1, round(error.retry_after)))
    return HTTPException(status_code=429, detail=str(error), headers=headers)


def require_processor_token(x_processor_token: str = Header(default="")):
    """Reject callers that do not present the shared secret. Fails closed when unset."""
    if len(PROCESSOR_TOKEN) < 32:
        raise HTTPException(status_code=503, detail="PDF processor authentication is not configured")
    if not hmac.compare_digest(x_processor_token.encode(), PROCESSOR_TOKEN.encode()):
        raise HTTPException(status_code=401, detail="Unauthorized")


class EmbedRequest(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)

class EmbedBatchRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=64)

@app.get("/")
def home():
    return {"message": "PDF Processor API is running", "extractor": EXTRACTOR}


@app.post("/embed", dependencies=[Depends(require_processor_token)])
async def embed_query(request: EmbedRequest):
    try:
        vectors = await create_embeddings([request.text], task="query")
    except EmbeddingQuotaError as error:
        raise quota_exceeded(error) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return {"embedding": vectors[0]}


@app.post("/process-pdf", dependencies=[Depends(require_processor_token)])
async def process_pdf(file: UploadFile = File(...)):

    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=400,
            detail="Only PDF files are supported"
        )

    content = await file.read()

    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="PDF exceeds 20 MB limit"
        )

    if not content.startswith(b"%PDF-"):
        raise HTTPException(
            status_code=400,
            detail="Invalid PDF file"
        )

    temp_path = None

    try:
        with tempfile.NamedTemporaryFile(
            delete=False,
            suffix=".pdf"
        ) as temp_file:

            temp_file.write(content)
            temp_path = temp_file.name

        page_count, chunks = await convert_pdf(temp_path)
        if not chunks:
            raise HTTPException(status_code=422, detail=NO_TEXT_MESSAGE)

        embeddings = await create_embeddings([chunk["content"] for chunk in chunks])
        for chunk, embedding in zip(chunks, embeddings):
            chunk["embedding"] = embedding

        return {
            "filename": file.filename,
            "extractor": EXTRACTOR,
            "page_count": page_count,
            "chunk_count": len(chunks),
            "chunks": chunks
        }

    except HTTPException:
        raise
    except EmbeddingQuotaError as e:
        raise quota_exceeded(e) from e
    except Exception as e:
        if isinstance(e, RuntimeError) and (
            str(e).startswith("OPENAI_API_KEY") or
            str(e).startswith("EMBEDDING_PROVIDER")
        ):
            raise HTTPException(status_code=503, detail=str(e)) from e
        raise HTTPException(
            status_code=500,
            detail=str(e) if isinstance(e, RuntimeError) else "PDF processing failed",
        ) from e

    finally:
        if temp_path and os.path.exists(temp_path):
            os.remove(temp_path)


@app.post("/extract-pdf", dependencies=[Depends(require_processor_token)])
async def extract_pdf(file: UploadFile = File(...)):
    """Extract and chunk a PDF without generating embeddings."""
    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are supported")

    content = await file.read()
    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(status_code=413, detail="PDF exceeds 20 MB limit")
    if not content.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="Invalid PDF file")

    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=".pdf") as temp_file:
            temp_file.write(content)
            temp_path = temp_file.name
        page_count, chunks = await convert_pdf(temp_path)
        if not chunks:
            raise HTTPException(status_code=422, detail=NO_TEXT_MESSAGE)
        return {"filename": file.filename, "extractor": EXTRACTOR, "page_count": page_count, "chunks": chunks}
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=500, detail="PDF extraction failed") from error
    finally:
        if temp_path and os.path.exists(temp_path):
            os.remove(temp_path)


@app.post("/embed-batch", dependencies=[Depends(require_processor_token)])
async def embed_batch(request: EmbedBatchRequest):
    try:
        return {"embeddings": await create_embeddings(request.texts)}
    except EmbeddingQuotaError as error:
        raise quota_exceeded(error) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
