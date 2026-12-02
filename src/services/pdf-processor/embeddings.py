import os

from openai import APIConnectionError, APIError, AsyncOpenAI


DIMENSIONS = 1024
DEFAULT_MODEL = "text-embedding-qwen3-embedding-0.6b"
BATCH_SIZE = 64

base_url = os.getenv("EMBEDDING_BASE_URL", "http://localhost:1235/v1")
client = AsyncOpenAI(
    base_url=base_url,
    api_key=os.getenv("EMBEDDING_API_KEY") or os.getenv("OPENAI_API_KEY") or "lm-studio",
    timeout=90.0,
)
model = os.getenv("EMBEDDING_MODEL", DEFAULT_MODEL)


async def create_embeddings(texts: list[str]) -> list[list[float]]:
    embeddings: list[list[float]] = []

    for start in range(0, len(texts), BATCH_SIZE):
        batch = texts[start : start + BATCH_SIZE]
        try:
            request_options = {"dimensions": DIMENSIONS} if model == "text-embedding-3-small" else {}
            response = await client.embeddings.create(
                model=model,
                input=batch,
                **request_options,
            )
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

        vectors = [item.embedding for item in data]
        if any(len(vector) != DIMENSIONS for vector in vectors):
            raise RuntimeError(
                f"Embedding provider must return {DIMENSIONS}-dimension vectors; "
                "check that the configured model returns 1024 dimensions"
            )
        embeddings.extend(vectors)

    return embeddings
