"""Layout-aware PDF extraction with Docling (layout, table and OCR models).

Needs about 2-3 GB of RAM while converting. Chunks carry page numbers and the
section headings they belong to.
"""

from chunker import create_chunks
from parser import converter


def extract(path: str) -> tuple[int, list[dict]]:
    doc = converter.convert(path).document
    return len(doc.pages), create_chunks(doc)
