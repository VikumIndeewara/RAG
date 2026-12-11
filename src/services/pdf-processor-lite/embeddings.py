"""Embedding providers for the PDF processor.

Every vector stored in the shared database must come from the same model, so
local development and production should use the same provider and model.

EMBEDDING_PROVIDER=gemini (default)
    Uses gemini-embedding-001 through the google-genai SDK. Requires
    GEMINI_API_KEY. Documents and queries are embedded with their matching
    retrieval task types.

EMBEDDING_PROVIDER=openai-compatible
    Any OpenAI-compatible endpoint (e.g. a local LM Studio server). Only for
    offline experiments against a separate database.
"""

import asyncio
import math
import os
from typing import Literal

DIMENSIONS = 1024
BATCH_SIZE = 64
MAX_ATTEMPTS = 4
# Per-attempt deadline. With backoff, the worst case (~4 x 30s + 14s) stays
# under the 180-second limit used by the Next.js callers.
REQUEST_TIMEOUT_SECONDS = 30

EmbeddingTask = Literal["document", "query"]

PROVIDER = os.getenv("EMBEDDING_PROVIDER", "gemini").strip().lower()

_GEMINI_TASK_TYPES: dict[EmbeddingTask, str] = {
    "document": "RETRIEVAL_DOCUMENT",
    "query": "RETRIEVAL_QUERY",
}

_gemini_client = None
_openai_client = None


def _normalize(vector: list[float]) -> list[float]:
    norm = math.sqrt(sum(value * value for value in vector))
    return [value / norm for value in vector] if norm else vector


def _get_gemini_client():
    global _gemini_client
    if _gemini_client is None:
        from google import genai

        api_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
        if not api_key:
            raise RuntimeError("EMBEDDING_PROVIDER=gemini requires GEMINI_API_KEY to be set")
        _gemini_client = genai.Client(api_key=api_key)
    return _gemini_client


async def _embed_gemini(batch: list[str], task: EmbeddingTask) -> list[list[float]]:
    from google.genai import errors, types

    client = _get_gemini_client()
    model = os.getenv("EMBEDDING_MODEL", "gemini-embedding-001")
    config = types.EmbedContentConfig(
        task_type=_GEMINI_TASK_TYPES[task],
        output_dimensionality=DIMENSIONS,
    )

    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            response = await asyncio.wait_for(
                client.aio.models.embed_content(model=model, contents=batch, config=config),
                timeout=REQUEST_TIMEOUT_SECONDS,
            )
            break
        except asyncio.TimeoutError as error:
            if attempt == MAX_ATTEMPTS:
                raise RuntimeError(
                    f"Embedding provider did not respond within {REQUEST_TIMEOUT_SECONDS} seconds"
                ) from error
        except errors.APIError as error:
            retryable = error.code == 429 or (error.code or 0) >= 500
            if not retryable or attempt == MAX_ATTEMPTS:
                raise RuntimeError(f"Embedding provider request failed: {error}") from error
        await asyncio.sleep(2 ** attempt)

    embeddings = response.embeddings or []
    if len(embeddings) != len(batch):
        raise RuntimeError("Embedding provider returned an unexpected number of vectors")
    # Gemini only normalizes full 3072-dimension output; normalize truncated vectors.
    return [_normalize(list(item.values or [])) for item in embeddings]


async def _embed_openai_compatible(batch: list[str]) -> list[list[float]]:
    global _openai_client
    from openai import APIConnectionError, APIError, AsyncOpenAI

    base_url = os.getenv("EMBEDDING_BASE_URL", "http://localhost:1235/v1")
    model = os.getenv("EMBEDDING_MODEL", "text-embedding-qwen3-embedding-0.6b")
    if _openai_client is None:
        _openai_client = AsyncOpenAI(
            base_url=base_url,
            api_key=os.getenv("EMBEDDING_API_KEY") or os.getenv("OPENAI_API_KEY") or "lm-studio",
            timeout=90.0,
        )

    try:
        request_options = {"dimensions": DIMENSIONS} if model.startswith("text-embedding-3") else {}
        response = await _openai_client.embeddings.create(model=model, input=batch, **request_options)
    except APIConnectionError as error:
        raise RuntimeError(
            f"Could not connect to the embedding provider at {base_url}. "
            "Start the embedding server and verify EMBEDDING_BASE_URL."
        ) from error
    except APIError as error:
        raise RuntimeError(f"Embedding provider request failed: {error}") from error

    data = sorted(response.data, key=lambda item: item.index)
    if len(data) != len(batch):
        raise RuntimeError("Embedding provider returned an unexpected number of vectors")
    return [item.embedding for item in data]


async def create_embeddings(texts: list[str], task: EmbeddingTask = "document") -> list[list[float]]:
    if PROVIDER not in ("gemini", "openai-compatible"):
        raise RuntimeError("EMBEDDING_PROVIDER must be 'gemini' or 'openai-compatible'")

    embeddings: list[list[float]] = []
    for start in range(0, len(texts), BATCH_SIZE):
        batch = texts[start : start + BATCH_SIZE]
        if PROVIDER == "gemini":
            vectors = await _embed_gemini(batch, task)
        else:
            vectors = await _embed_openai_compatible(batch)

        if any(len(vector) != DIMENSIONS for vector in vectors):
            raise RuntimeError(
                f"Embedding provider must return {DIMENSIONS}-dimension vectors; "
                "check the configured model"
            )
        embeddings.extend(vectors)

    return embeddings
