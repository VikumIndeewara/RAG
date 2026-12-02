# import asyncio
# import json
# import os
# from urllib.error import HTTPError, URLError
# from urllib.request import Request, urlopen


# DIMENSIONS = 1024
# LOCAL_MODEL = "text-embedding-qwen3-embedding-0.6b"
# OPENAI_MODEL = "text-embedding-3-small"


# def _provider_config() -> tuple[str, str, str | None, bool]:
#     provider = os.getenv("EMBEDDING_PROVIDER", "local").strip().lower()
#     if provider == "local":
#         base_url = os.getenv("EMBEDDING_BASE_URL", "http://localhost:1235/v1")
#         model = os.getenv("EMBEDDING_MODEL", LOCAL_MODEL)
#         api_key = os.getenv("EMBEDDING_API_KEY")
#         return base_url, model, api_key, False

#     if provider == "openai":
#         base_url = os.getenv("EMBEDDING_BASE_URL", "https://api.openai.com/v1")
#         model = os.getenv("EMBEDDING_MODEL", OPENAI_MODEL)
#         api_key = os.getenv("EMBEDDING_API_KEY") or os.getenv("OPENAI_API_KEY")
#         if not api_key:
#             raise RuntimeError("OPENAI_API_KEY is not configured for the PDF processor")
#         return base_url, model, api_key, True

#     raise RuntimeError("EMBEDDING_PROVIDER must be either 'local' or 'openai'")


# def _embed_batch(
#     texts: list[str], base_url: str, model: str, api_key: str | None, supports_dimensions: bool
# ) -> list[list[float]]:
#     payload = {"model": model, "input": texts}
#     if supports_dimensions:
#         payload["dimensions"] = DIMENSIONS

#     headers = {"Content-Type": "application/json"}
#     if api_key:
#         headers["Authorization"] = f"Bearer {api_key}"

#     request = Request(
#         f"{base_url.rstrip('/')}/embeddings",
#         data=json.dumps(payload).encode("utf-8"),
#         headers=headers,
#         method="POST",
#     )

#     try:
#         with urlopen(request, timeout=90) as response:
#             result = json.loads(response.read())
#     except HTTPError as error:
#         detail = error.read().decode("utf-8", errors="replace")
#         raise RuntimeError(f"Embedding provider returned {error.code}: {detail}") from error
#     except URLError as error:
#         raise RuntimeError("Could not reach the embedding provider") from error

#     data = result.get("data")
#     if not isinstance(data, list) or len(data) != len(texts):
#         raise RuntimeError("Embedding provider returned an unexpected number of vectors")

#     vectors = [item["embedding"] for item in sorted(data, key=lambda item: item["index"])]
#     if any(len(vector) != DIMENSIONS for vector in vectors):
#         raise RuntimeError(f"Embedding provider must return {DIMENSIONS}-dimension vectors")
#     return vectors


# async def create_embeddings(texts: list[str]) -> list[list[float]]:
#     base_url, model, api_key, supports_dimensions = _provider_config()

#     embeddings: list[list[float]] = []
#     for start in range(0, len(texts), 64):
#         batch = texts[start : start + 64]
#         embeddings.extend(await asyncio.to_thread(
#             _embed_batch, batch, base_url, model, api_key, supports_dimensions
#         ))
#     return embeddings
