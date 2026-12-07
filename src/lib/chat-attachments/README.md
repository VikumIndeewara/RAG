# Chat PDF attachments

Chat attachments use a separate `chat_attachments` / `chat_attachment_chunks` schema
and the `/api/chat/attachments` route. PDFs and JPEG, PNG, WebP, and GIF images must
be smaller than 5 MB. PDFs reuse the PDF processor's chunking and embedding validator,
then store owner-scoped chunks and vectors. Images are stored as bytes and passed as
multimodal context; they do not change workspace document search.

The chat search route associates selected uploads with their conversation. Follow-up
messages retrieve up to twelve top-ranked chunks (at most four per PDF) from that
conversation's PDFs, separately from existing workspace retrieval.
Attached images are passed directly to the vision model. Gemini 3.8 Flash is used for
images unless the configured Groq primary is a vision-capable model. The current Groq
primary (GPT-OSS 120B) is text-only, so image requests use Gemini. The AI context marks
attachment passages `[A1]` and images `[I1]`; workspace passages keep `[S1]`. A
conversation can have up to five attachments.

Apply both chat attachment migrations before using the upload endpoint.
