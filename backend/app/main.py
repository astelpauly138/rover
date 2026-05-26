"""Rover App — FastAPI backend entrypoint.

Catalog endpoints use the Supabase anon key against tables with public-read
RLS policies. Chat/retrofit history endpoints require a valid Supabase JWT
(verified locally via ES256 + JWKS) and derive the caller's user_id from the
token's ``sub`` claim — never from the URL. This makes the endpoints safe to
expose publicly.

Per-request work is async: PostgREST and RPC calls fan out via httpx, and
expensive aggregations run in Postgres (see public.get_* RPCs in schema.sql)
rather than being assembled in Python.

Run:
    uvicorn app.main:app --host 0.0.0.0 --port 8080
"""

from __future__ import annotations

from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.chatbot.router import load_models, router as chatbot_router
from app.config import CORS_ORIGINS
from app.core.limiter import limiter
from app.project_studio.router import router as project_studio_router
from app.routers.analytics import router as analytics_router
from app.routers.catalog import router as catalog_router
from app.routers.enquiries import router as enquiries_router
from app.routers.health import router as health_router
from app.routers.history import router as history_router
from app.routers.news import router as news_router


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Share one HTTP/2 client across the process — connection pooling and
    request multiplexing both matter. HTTP/2 requires the ``h2`` package
    (pulled in via requirements.txt); httpx auto-falls-back to HTTP/1.1 if
    the upstream doesn't negotiate it.

    Also eagerly loads the chatbot's embedding + reranker models so the first
    chat request doesn't pay a ~30s cold-start. Workers boot serially during
    uvicorn startup so each gets its own copy."""
    load_models()
    timeout = httpx.Timeout(connect=5.0, read=15.0, write=10.0, pool=5.0)
    limits = httpx.Limits(max_connections=50, max_keepalive_connections=20)
    async with httpx.AsyncClient(timeout=timeout, limits=limits, http2=True) as client:
        app.state.http = client
        yield


app = FastAPI(lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    # Cover the full REST verb set: GET (reads), POST (LLM + create),
    # PUT (upsert company profile), PATCH (partial updates), DELETE (remove).
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

# Rate limiter is constructed in app/core/limiter.py (shared with every router);
# we bolt it onto the app instance here.
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# Mount routers — each module owns one feature area.
app.include_router(health_router)
app.include_router(analytics_router)
app.include_router(catalog_router)
app.include_router(history_router)
app.include_router(chatbot_router)
app.include_router(project_studio_router)
app.include_router(enquiries_router)
app.include_router(news_router)
