from importlib import import_module

from docling.chunking import HybridChunker
from docling_core.transforms.chunker.tokenizer.openai import OpenAITokenizer

def create_chunks(doc):

    tiktoken = import_module("tiktoken")

    tokenizer = OpenAITokenizer(
        tokenizer=tiktoken.encoding_for_model(
            "text-embedding-3-small"
        ),
        max_tokens=1000
    )

    chunker = HybridChunker(
        tokenizer=tokenizer,
        merge_peers=True
    )

    chunks = []

    for index, chunk in enumerate(chunker.chunk(doc)):

        content = chunker.contextualize(chunk)

        if not content.strip():
            continue

        pages = sorted({
            provenance.page_no
            for item in chunk.meta.doc_items
            for provenance in item.prov
            if provenance.page_no is not None
        })

        chunks.append({
            "chunk_index": index,
            "content": content,
            "page_numbers": pages,
            "headings": chunk.meta.headings
        })

    return chunks