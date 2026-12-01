FROM python:3.12-slim-trixie
COPY --from=ghcr.io/astral-sh/uv:0.11.1 /uv /uvx /bin/
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home --uid 10001 app
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project && rm /bin/uv /bin/uvx
COPY app ./app
COPY alembic.ini ./
COPY migrations ./migrations
# Fail the image build if native media tools cannot execute for the target platform.
RUN ffmpeg -version >/dev/null && ffprobe -version >/dev/null
RUN mkdir -p /data && chown app:app /data
ENV PATH="/app/.venv/bin:$PATH" BACKEND_HOST=0.0.0.0 STORAGE_DIR=/data DATABASE_PATH=/data/database/app.db
USER app
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.getenv('BACKEND_PORT','8000') + '/api/v1/ready', timeout=3)"
CMD ["sh", "-c", "alembic upgrade head && exec python -m app"]
