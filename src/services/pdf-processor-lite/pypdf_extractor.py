"""Lightweight PDF extraction with pypdf.

Reads the PDF's built-in text layer page by page and packs the lines into
chunks of up to MAX_TOKENS tokens. There are no layout, table or OCR models, so
it runs in about 200 MB of RAM, but scanned pages yield no text, tables are
flattened and there are no section headings.

Chunks have the same shape as the Docling extractor's, with empty headings.
"""

import re

import tiktoken
from pypdf import PdfReader

MAX_TOKENS = 500

# Same tokenizer the Docling chunker uses, so chunk sizes are comparable.
_encoding = tiktoken.encoding_for_model("text-embedding-3-small")


def _token_count(text: str) -> int:
    return len(_encoding.encode(text, disallowed_special=()))


def _split_long_line(line: str) -> list[str]:
    """Split a single line that is longer than MAX_TOKENS on token boundaries."""
    tokens = _encoding.encode(line, disallowed_special=())
    return [_encoding.decode(tokens[start : start + MAX_TOKENS]) for start in range(0, len(tokens), MAX_TOKENS)]


def extract(path: str) -> tuple[int, list[dict]]:
    reader = PdfReader(path)
    if reader.is_encrypted:
        # Many PDFs are "encrypted" with an empty user password; anything else can't be read.
        reader.decrypt("")

    chunks: list[dict] = []
    lines: list[str] = []
    pages: set[int] = set()
    tokens = 0

    def flush() -> None:
        nonlocal lines, pages, tokens
        content = "\n".join(lines).strip()
        if content:
            chunks.append({
                "chunk_index": len(chunks),
                "content": content,
                "page_numbers": sorted(pages),
                "headings": [],
            })
        lines, pages, tokens = [], set(), 0

    for page_number, page in enumerate(reader.pages, start=1):
        text = page.extract_text() or ""
        for raw_line in text.splitlines():
            line = re.sub(r"\s+", " ", raw_line).strip()
            if not line:
                continue
            for piece in _split_long_line(line) if _token_count(line) > MAX_TOKENS else [line]:
                piece_tokens = _token_count(piece) + 1  # +1 for the joining newline
                if tokens + piece_tokens > MAX_TOKENS:
                    flush()
                lines.append(piece)
                pages.add(page_number)
                tokens += piece_tokens

    flush()
    return len(reader.pages), chunks
