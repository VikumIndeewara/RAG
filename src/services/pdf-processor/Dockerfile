FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HOME=/home/app \
    HF_HOME=/opt/models/huggingface \
    TIKTOKEN_CACHE_DIR=/opt/models/tiktoken \
    HF_HUB_DISABLE_TELEMETRY=1 \
    OMP_NUM_THREADS=2

# Shared library used by OpenCV/OCR inside Docling. Docling installs
# opencv-python-headless, so libgl1 (and its ~200 MB of Mesa) isn't needed.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --home-dir /home/app --uid 10001 app

WORKDIR /app

# CPU-only PyTorch keeps the image ~2 GB smaller than the default CUDA build.
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch==2.15.0 torchvision==0.29.2

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY *.py ./

# Download every Docling/OCR/tokenizer model at build time so instances start
# without network fetches, then hand the caches to the runtime user.
RUN python warmup.py \
    && mkdir -p /opt/models \
    && chown -R app:app /opt/models /home/app

USER app

# Offline mode: the models are baked in; never reach Hugging Face at runtime.
ENV HF_HUB_OFFLINE=1

EXPOSE 8080
CMD exec uvicorn main:app --host 0.0.0.0 --port "${PORT:-8080}" --workers 1 --timeout-keep-alive 75
