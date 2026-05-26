"""Supabase REST helpers — thin wrappers over PostgREST + RPC.

Reuses the shared ``httpx.AsyncClient`` attached to ``request.app.state.http``
during the app lifespan (HTTP/2 connection pooling matters here). Pass
``service=True`` for endpoints that must bypass RLS — but in that case the
caller is responsible for scoping the query by user_id taken from the JWT.
"""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException, Request

from app.config import (
    SUPABASE_ANON_KEY,
    SUPABASE_REST_URL,
    SUPABASE_SERVICE_KEY,
)


def _anon_headers() -> dict[str, str]:
    return {
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": f"Bearer {SUPABASE_ANON_KEY}",
    }


def _service_headers() -> dict[str, str]:
    return {
        "apikey": SUPABASE_SERVICE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_KEY}",
    }


async def supabase_get(
    request: Request,
    path: str,
    *,
    params: dict[str, str] | None = None,
    service: bool = False,
) -> Any:
    """GET against PostgREST and return parsed JSON. Raises on HTTP errors."""
    headers = _service_headers() if service else _anon_headers()
    res = await request.app.state.http.get(
        f"{SUPABASE_REST_URL}{path}", params=params, headers=headers
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    return res.json()


async def supabase_get_with_count(
    request: Request,
    path: str,
    *,
    params: dict[str, str] | None = None,
    service: bool = False,
) -> tuple[Any, int]:
    """GET against PostgREST and return (parsed JSON, total row count).

    Uses ``Prefer: count=exact`` so PostgREST returns the total matching the
    filter (ignoring limit/offset) in the ``Content-Range`` header, e.g.
    ``0-19/12345``. Useful for paginated lists that need a total.
    """
    headers = _service_headers() if service else _anon_headers()
    headers["Prefer"] = "count=exact"
    res = await request.app.state.http.get(
        f"{SUPABASE_REST_URL}{path}", params=params, headers=headers
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    total = 0
    content_range = res.headers.get("Content-Range")
    if content_range and "/" in content_range:
        tail = content_range.split("/", 1)[1]
        if tail.isdigit():
            total = int(tail)
    return res.json(), total


async def supabase_post(
    request: Request,
    path: str,
    body: Any,
    *,
    params: dict[str, str] | None = None,
    service: bool = False,
    prefer: str = "return=representation",
) -> Any:
    """POST against PostgREST (insert into a table). ``prefer`` is forwarded as
    the ``Prefer`` header — defaults to ``return=representation`` so the
    inserted row(s) come back in the response."""
    headers = _service_headers() if service else _anon_headers()
    headers["Content-Type"] = "application/json"
    if prefer:
        headers["Prefer"] = prefer
    res = await request.app.state.http.post(
        f"{SUPABASE_REST_URL}{path}",
        json=body,
        params=params,
        headers=headers,
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    if not res.content:
        return None
    return res.json()


async def supabase_rpc(
    request: Request,
    name: str,
    body: dict[str, Any] | None = None,
    *,
    service: bool = False,
) -> Any:
    """Call a Postgres function via PostgREST."""
    headers = _service_headers() if service else _anon_headers()
    headers["Content-Type"] = "application/json"
    res = await request.app.state.http.post(
        f"{SUPABASE_REST_URL}/rpc/{name}", json=body or {}, headers=headers
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase rpc {res.status_code}: {res.text[:200]}",
        )
    return res.json()
