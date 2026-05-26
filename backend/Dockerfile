# syntax=docker/dockerfile:1.7
#
# Portable production image for the Rover App FastAPI backend.
# Builds on every container host — Fly.io, Cloud Run, Railway, Render, AWS
# ECS/Fargate, your own VPS via docker-compose, etc.
#
# Build:
#   docker build -t rover-backend .
#
# Run (locally test the image):
#   docker run --rm -p 8080:8080 --env-file .env rover-backend

FROM python:3.11-slim-bookworm

# Avoid Python writing .pyc files and buffering stdout — logs appear in real time.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Run as a non-root user. Limits damage if the app is ever compromised.
RUN useradd --create-home --shell /bin/bash --uid 1000 app
WORKDIR /home/app

# Install Python deps first so this layer caches across code-only changes.
COPY --chown=app:app requirements.txt ./
RUN pip install -r requirements.txt

# Copy app source.
COPY --chown=app:app . ./

USER app

# Hosting platforms inject $PORT. Default 8080 matches Cloud Run / Fly.io.
ENV PORT=8080 \
    WORKERS=2

EXPOSE 8080

# `exec` makes uvicorn PID 1 so SIGTERM from the platform shuts it down cleanly.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --workers ${WORKERS}"]
