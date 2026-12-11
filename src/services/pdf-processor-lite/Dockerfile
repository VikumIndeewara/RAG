# pypdf PDF processor: text-layer extraction, no Docling, PyTorch or OCR models.
# Fits a 512 MB free instance (e.g. Render). Scanned PDFs yield no text.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HOME=/home/app \
    TIKTOKEN_CACHE_DIR=/opt/models/tiktoken

RUN useradd --create-home --home-dir /home/app --uid 10001 app

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY *.py ./

# Bake in the tokenizer so instances start without a network fetch.
RUN python -c "import tiktoken; tiktoken.encoding_for_model('text-embedding-3-small')" \
    && chown -R app:app /opt/models

USER app

EXPOSE 8080
CMD exec uvicorn main:app --host 0.0.0.0 --port "${PORT:-8080}" --workers 1 --timeout-keep-alive 75
