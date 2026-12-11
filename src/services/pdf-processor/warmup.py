"""Build-time warm-up: converts a tiny PDF so Docling downloads every model it
needs into the image. Cloud Run instances then start without network fetches."""

import tempfile
from pathlib import Path

from chunker import create_chunks
from parser import converter
from sample_pdf import minimal_pdf


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "warmup.pdf"
        path.write_bytes(minimal_pdf())
        document = converter.convert(str(path)).document
        chunks = create_chunks(document)
    print(f"Docling warm-up complete: {len(document.pages)} page(s), {len(chunks)} chunk(s)")
