"""Build-time warm-up: converts a tiny PDF so Docling downloads every model it
needs into the image. Cloud Run instances then start without network fetches."""

import tempfile
from pathlib import Path

from chunker import create_chunks
from parser import converter


def minimal_pdf() -> bytes:
    stream = (
        b"BT /F1 24 Tf 72 720 Td (Warm-up document) Tj "
        b"/F1 12 Tf 0 -40 Td (This page exercises layout analysis, OCR and chunking.) Tj ET"
    )
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)
    return bytes(out)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "warmup.pdf"
        path.write_bytes(minimal_pdf())
        document = converter.convert(str(path)).document
        chunks = create_chunks(document)
    print(f"Docling warm-up complete: {len(document.pages)} page(s), {len(chunks)} chunk(s)")
