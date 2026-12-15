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

Gemini rate limits
    The SDK sends each batch as one batchEmbedContents request. Batches are
    capped by text count and by estimated tokens, and a process-wide limiter
    keeps requests under the per-minute limits (EMBEDDING_RPM, EMBEDDING_TPM;
    free-tier defaults 100 and 30,000). Document embedding may use only part of
    the token budget so search queries still get through during an import.
    When Google still answers 429, EmbeddingQuotaError says whether the
    per-minute or the per-day quota ran out; the API returns it as HTTP 429.
"""

import asyncio
import math
import os
import re
import time
from collections import deque
from typing import Literal

DIMENSIONS = 1024
# Gemini accepts at most 100 texts per batchEmbedContents request.
MAX_BATCH_TEXTS = min(100, int(os.getenv("EMBEDDING_MAX_BATCH_TEXTS", "100")))
MAX_ATTEMPTS = 4
# Per-attempt deadline. Callers (Next.js) give each /embed-batch call 180 seconds.
REQUEST_TIMEOUT_SECONDS = 30

RPM_LIMIT = int(os.getenv("EMBEDDING_RPM", "100"))
TPM_LIMIT = int(os.getenv("EMBEDDING_TPM", "30000"))
# Headroom below the published limits: the token count is an estimate.
_RPM_BUDGET = max(1, int(RPM_LIMIT * 0.9))
_TPM_BUDGET = {"query": int(TPM_LIMIT * 0.9), "document": int(TPM_LIMIT * 0.75)}
# A batch never needs more than one minute's document budget.
MAX_BATCH_TOKENS = min(int(os.getenv("EMBEDDING_MAX_BATCH_TOKENS", "20000")), _TPM_BUDGET["document"])
# How long one create_embeddings call may spend waiting in total (for room under
# the per-minute limits, or between retries) before it gives up with a 429. A
# request starts only before this deadline and lasts at most
# REQUEST_TIMEOUT_SECONDS, so the call ends well under the callers' 180 seconds.
_MAX_WAIT_SECONDS = {"query": 20.0, "document": 75.0}
_MAX_RETRY_DELAY_SECONDS = 60.0

EmbeddingTask = Literal["document", "query"]

PROVIDER = os.getenv("EMBEDDING_PROVIDER", "gemini").strip().lower()

_GEMINI_TASK_TYPES: dict[EmbeddingTask, str] = {
    "document": "RETRIEVAL_DOCUMENT",
    "query": "RETRIEVAL_QUERY",
}

_gemini_client = None
_openai_client = None


class EmbeddingQuotaError(RuntimeError):
    """The embedding provider's quota ran out. `kind` is "minute" or "day"."""

    def __init__(self, message: str, kind: Literal["minute", "day"], retry_after: float | None = None):
        super().__init__(message)
        self.kind = kind
        self.retry_after = retry_after


def estimate_tokens(text: str) -> int:
    # About four characters per token for English text, rounded up.
    return len(text) // 4 + 1


class _RateLimiter:
    """Sliding one-minute window over the requests and tokens sent from this process."""

    def __init__(self):
        self._sent: deque[tuple[float, int]] = deque()
        self._lock = asyncio.Lock()

    async def acquire(self, tokens: int, task: EmbeddingTask, deadline: float) -> None:
        while True:
            async with self._lock:
                now = time.monotonic()
                while self._sent and now - self._sent[0][0] >= 60:
                    self._sent.popleft()
                used = sum(count for _, count in self._sent)
                # An empty window always admits one request, even an oversized one.
                if not self._sent or (len(self._sent) < _RPM_BUDGET and used + tokens <= _TPM_BUDGET[task]):
                    self._sent.append((now, tokens))
                    return
                wait = self._sent[0][0] + 60 - now + 0.05
            if time.monotonic() + wait > deadline:
                raise EmbeddingQuotaError(
                    "Embedding requests are being paced to stay under the per-minute rate limit; try again shortly.",
                    "minute", retry_after=wait,
                )
            await asyncio.sleep(wait)


_limiter = _RateLimiter()


def _batches(texts: list[str]) -> list[list[str]]:
    """Splits texts into requests of at most MAX_BATCH_TEXTS texts and MAX_BATCH_TOKENS tokens."""
    batches: list[list[str]] = []
    current: list[str] = []
    current_tokens = 0
    for text in texts:
        tokens = estimate_tokens(text)
        if current and (len(current) >= MAX_BATCH_TEXTS or current_tokens + tokens > MAX_BATCH_TOKENS):
            batches.append(current)
            current, current_tokens = [], 0
        current.append(text)
        current_tokens += tokens
    if current:
        batches.append(current)
    return batches


def _quota_details(error) -> tuple[Literal["minute", "day"], float | None]:
    """Reads which quota a Gemini 429 hit and the suggested retry delay."""
    details = error.details if isinstance(error.details, dict) else {}
    body = details.get("error", details) if isinstance(details, dict) else {}
    kind: Literal["minute", "day"] = "minute"
    retry_after = None
    for item in body.get("details", []) if isinstance(body, dict) else []:
        if not isinstance(item, dict):
            continue
        for violation in item.get("violations", []) or []:
            quota_id = str(violation.get("quotaId", "")) if isinstance(violation, dict) else ""
            if "PerDay" in quota_id:
                kind = "day"
        delay = item.get("retryDelay")
        match = re.fullmatch(r"(\d+(?:\.\d+)?)s", str(delay)) if delay else None
        if match:
            retry_after = float(match.group(1))
    if kind == "minute" and re.search(r"per ?day", str(getattr(error, "message", "")), re.IGNORECASE):
        kind = "day"
    return kind, retry_after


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


async def _embed_gemini(batch: list[str], task: EmbeddingTask, deadline: float) -> list[list[float]]:
    from google.genai import errors, types

    client = _get_gemini_client()
    model = os.getenv("EMBEDDING_MODEL", "gemini-embedding-001")
    config = types.EmbedContentConfig(
        task_type=_GEMINI_TASK_TYPES[task],
        output_dimensionality=DIMENSIONS,
    )

    tokens = sum(estimate_tokens(text) for text in batch)
    for attempt in range(1, MAX_ATTEMPTS + 1):
        delay = 2 ** attempt
        quota_error: EmbeddingQuotaError | None = None
        # Every attempt is a request against the per-minute limits, so each one is counted.
        await _limiter.acquire(tokens, task, deadline)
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
            if error.code == 429:
                kind, retry_after = _quota_details(error)
                if kind == "day":
                    raise EmbeddingQuotaError(
                        "The embedding provider's daily request quota is used up. It resets at midnight Pacific time.",
                        "day",
                    ) from error
                if attempt == MAX_ATTEMPTS or (retry_after or 0) > _MAX_RETRY_DELAY_SECONDS:
                    raise EmbeddingQuotaError(
                        "The embedding provider's per-minute rate limit was hit; try again shortly.",
                        "minute", retry_after=retry_after,
                    ) from error
                delay = max(delay, retry_after or 0)
                quota_error = EmbeddingQuotaError(
                    "The embedding provider's per-minute rate limit was hit; try again shortly.",
                    "minute", retry_after=retry_after,
                )
            elif (error.code or 0) < 500 or attempt == MAX_ATTEMPTS:
                raise RuntimeError(f"Embedding provider request failed: {error}") from error
        # Retry sleeps share the call's deadline, so the caller gets an answer before it gives up.
        if time.monotonic() + delay > deadline:
            if quota_error:
                raise quota_error
            raise RuntimeError("Embedding provider kept failing; try again shortly.")
        await asyncio.sleep(delay)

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
    wait_deadline = time.monotonic() + _MAX_WAIT_SECONDS[task]
    for batch in _batches(texts):
        if PROVIDER == "gemini":
            vectors = await _embed_gemini(batch, task, wait_deadline)
        else:
            vectors = await _embed_openai_compatible(batch)

        if any(len(vector) != DIMENSIONS for vector in vectors):
            raise RuntimeError(
                f"Embedding provider must return {DIMENSIONS}-dimension vectors; "
                "check the configured model"
            )
        embeddings.extend(vectors)

    return embeddings
