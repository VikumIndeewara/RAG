from docling.document_converter import DocumentConverter  # type: ignore[reportMissingImports]

# Initialize once and reuse between requests
converter = DocumentConverter()

def parse_pdf(file_path: str):
    result = converter.convert(file_path)

    doc = result.document

    if not doc:
        raise ValueError("Could not parse PDF")

    markdown = doc.export_to_markdown()

    return {
        "markdown": markdown,
        "pages": len(doc.pages),
        "tables": len(doc.tables),
    }