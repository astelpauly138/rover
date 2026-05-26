"""Project Studio backend — LLM doc generation, RSS news, PDF rendering.

Ported from server.cjs (Node + Express + Puppeteer) to consolidate into one
FastAPI backend. All LLM endpoints require JWT auth + rate limiting. News is
public (cached server-side). PDF rendering requires JWT (CPU-intensive,
launches headless Chromium).
"""

from __future__ import annotations

import asyncio
import json
import os
import time
from datetime import datetime, timezone
from typing import Any, AsyncIterator, Literal

import feedparser
import httpx
from anthropic import AsyncAnthropic
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response, StreamingResponse
from playwright.sync_api import sync_playwright
from pydantic import BaseModel, Field

from app.core.auth import require_user
from app.core.limiter import limiter
from app.project_studio.pdf_template import build_pdf_html
from app.project_studio.prompts import (
    ANALYZER_SYSTEM_PROMPT,
    INSTRUMENT_SYSTEM_PROMPT,
    build_analyzer_user_prompt,
    build_instrument_user_prompt,
    get_doc_prompts,
)
from app.project_studio.schemas import (
    OutputDocumentType,
    ProjectReferenceFile,
    ProjectWizardData,
)
from app.project_studio.unlock_logic import (
    evaluate_unlocked_outputs,
    is_document_unlocked,
)

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

ANTHROPIC_KEY = os.environ["ANTHROPIC_API_KEY"]  # required — fail fast at boot
ANTHROPIC_MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-opus-4-7")
ANTHROPIC_MAX_TOKENS = int(os.environ.get("ANTHROPIC_MAX_TOKENS", "16000"))

# Supabase REST helpers — used by the data endpoints (company-profile, etc.).
# Service-role key bypasses RLS; we ALWAYS scope writes by user_id taken from
# the JWT so cross-user access is impossible despite the elevated key.
_SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
_SUPABASE_REST = f"{_SUPABASE_URL}/rest/v1"
_SUPABASE_SERVICE_KEY = os.environ["SUPABASE_SERVICE_KEY"]
_SUPABASE_HEADERS = {
    "apikey": _SUPABASE_SERVICE_KEY,
    "Authorization": f"Bearer {_SUPABASE_SERVICE_KEY}",
}

_anthropic_client = AsyncAnthropic(api_key=ANTHROPIC_KEY)

# All Project Studio endpoints sit under /api to match the existing URLs the
# frontend uses (no frontend route changes needed beyond switching the proxy
# target / using env.apiUrl directly).
router = APIRouter(prefix="/api")


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class GenerateRequest(BaseModel):
    systemPrompt: str
    userPrompt: str


class PdfRequest(BaseModel):
    contentHtml: str
    documentTitle: str
    version: int | None = 1
    generatedAt: str | None = None
    project: dict[str, Any] = {}
    companyProfile: dict[str, Any] = {}


# ---------------------------------------------------------------------------
# Anthropic helpers
# ---------------------------------------------------------------------------

def _anthropic_system(prompt: str) -> list[dict[str, Any]]:
    """System field with ephemeral cache_control so identical system prompts
    within ~5 min are cache-read at fractional cost — matters because all 20
    Project Studio doc-type system prompts get reused across runs."""
    return [
        {"type": "text", "text": prompt, "cache_control": {"type": "ephemeral"}},
    ]


def _anthropic_usage_dict(u: Any) -> dict[str, int]:
    if u is None:
        return {
            "inputTokens": 0, "outputTokens": 0,
            "cacheCreationInputTokens": 0, "cacheReadInputTokens": 0,
            "totalTokens": 0,
        }
    input_t = getattr(u, "input_tokens", 0) or 0
    output_t = getattr(u, "output_tokens", 0) or 0
    cache_create = getattr(u, "cache_creation_input_tokens", 0) or 0
    cache_read = getattr(u, "cache_read_input_tokens", 0) or 0
    return {
        "inputTokens": input_t,
        "outputTokens": output_t,
        "cacheCreationInputTokens": cache_create,
        "cacheReadInputTokens": cache_read,
        "totalTokens": input_t + output_t + cache_create + cache_read,
    }


async def _record_usage(
    request: Request,
    user_id: str,
    usage: dict[str, int],
) -> None:
    """Forward an Anthropic usage payload to the `usage` table as a
    project_studio row for the caller. Calls the increment_usage RPC for
    atomic upsert+increment — see migration 0011.

    prompt_tokens here is the SUM of all input streams (regular + cache
    creation + cache read) since Anthropic separates them but for daily
    analytics they all count as "tokens in". output_tokens is output as-is.

    Failures are swallowed: a usage-tracking write should never break a
    successful generation.
    """
    prompt = (
        (usage.get("inputTokens") or 0)
        + (usage.get("cacheCreationInputTokens") or 0)
        + (usage.get("cacheReadInputTokens") or 0)
    )
    completion = usage.get("outputTokens") or 0
    try:
        res = await request.app.state.http.post(
            f"{_SUPABASE_REST}/rpc/increment_usage",
            headers={**_SUPABASE_HEADERS, "Content-Type": "application/json"},
            json={
                "p_user_id": user_id,
                "p_type": "project_studio",
                "p_prompt_tokens": max(0, int(prompt)),
                "p_completion_tokens": max(0, int(completion)),
            },
        )
        if res.status_code >= 400:
            print(f"[usage] project_studio record failed ({res.status_code}): {res.text[:200]}")
    except Exception as exc:
        print(f"[usage] project_studio record failed for user {user_id}: {exc}")


# ---------------------------------------------------------------------------
# /api/generate — one-shot LLM completion
# ---------------------------------------------------------------------------

@router.post("/generate")
@limiter.limit("30/minute")
async def generate(
    request: Request,
    body: GenerateRequest,
    user_id: str = Depends(require_user),
):
    if not body.systemPrompt or not body.userPrompt:
        raise HTTPException(
            status_code=400,
            detail="systemPrompt and userPrompt are required",
        )

    try:
        msg = await _anthropic_client.messages.create(
            model=ANTHROPIC_MODEL,
            max_tokens=ANTHROPIC_MAX_TOKENS,
            system=_anthropic_system(body.systemPrompt),
            messages=[{"role": "user", "content": body.userPrompt}],
        )
    except Exception as exc:
        status = getattr(exc, "status_code", 500)
        raise HTTPException(status_code=status, detail=f"anthropic_error: {exc}")

    text = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")
    usage_dict = _anthropic_usage_dict(msg.usage)

    # Record to the unified usage table (type='project_studio') so the
    # Analytics page sees doc-generation tokens alongside chat tokens.
    await _record_usage(request=request, user_id=user_id, usage=usage_dict)

    return {
        "content": text,
        "model": ANTHROPIC_MODEL,
        "usage": usage_dict,
    }


# ---------------------------------------------------------------------------
# /api/generate-stream — SSE streaming LLM completion
# ---------------------------------------------------------------------------

@router.post("/generate-stream")
@limiter.limit("30/minute")
async def generate_stream(
    request: Request,
    body: GenerateRequest,
    user_id: str = Depends(require_user),
):
    if not body.systemPrompt or not body.userPrompt:
        raise HTTPException(
            status_code=400,
            detail="systemPrompt and userPrompt are required",
        )
    return StreamingResponse(
        _stream_events(request, user_id, body.systemPrompt, body.userPrompt),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


async def _stream_events(
    request: Request,
    user_id: str,
    system_prompt: str,
    user_prompt: str,
) -> AsyncIterator[bytes]:
    try:
        full = ""
        chunks = 0
        async with _anthropic_client.messages.stream(
            model=ANTHROPIC_MODEL,
            max_tokens=ANTHROPIC_MAX_TOKENS,
            system=_anthropic_system(system_prompt),
            messages=[{"role": "user", "content": user_prompt}],
        ) as stream:
            async for delta in stream.text_stream:
                full += delta
                chunks += 1
                yield f"data: {json.dumps({'delta': delta, 'tokens': chunks})}\n\n".encode()
            final = await stream.get_final_message()
            usage = _anthropic_usage_dict(final.usage)

            # Record usage AFTER the stream completes successfully — at this
            # point we have the final token counts from Anthropic.
            await _record_usage(request=request, user_id=user_id, usage=usage)

            yield (
                "data: " + json.dumps({
                    "done": True,
                    "content": full,
                    "tokens": usage["totalTokens"],
                    "model": ANTHROPIC_MODEL,
                    "usage": usage,
                }) + "\n\n"
            ).encode()
    except Exception as exc:
        yield f"data: {json.dumps({'error': str(exc)})}\n\n".encode()


# ---------------------------------------------------------------------------
# /api/news — RSS aggregator with keyword ranking
# ---------------------------------------------------------------------------

RSS_FEEDS: list[tuple[str, str]] = [
    ("Control Global",      "https://www.controlglobal.com/rss/all-content.xml"),
    ("Automation World",    "https://www.automationworld.com/rss/all"),
    ("Control Engineering", "https://www.controleng.com/feed/"),
    ("Plant Engineering",   "https://www.plantengineering.com/feed/"),
    ("ISA Interchange",     "https://blog.isa.org/rss.xml"),
    ("Engineering.com",     "https://www.engineering.com/feed/"),
]

NEWS_CACHE_TTL_SEC = 30 * 60  # 30 minutes
_news_cache: dict[str, Any] = {"fetched_at": 0.0, "items": []}


async def _refresh_news_cache() -> None:
    headers = {"User-Agent": "Rover-IQ/1.0 (+news aggregator)"}

    async def fetch_one(client: httpx.AsyncClient, source: str, url: str):
        try:
            res = await client.get(url)
            if res.status_code >= 400:
                return []
            parsed = feedparser.parse(res.text)
            out = []
            for entry in parsed.entries[:50]:
                out.append({
                    "id": (
                        entry.get("id") or entry.get("link")
                        or f"{source}:{entry.get('title', '')}"
                    ),
                    "title": (entry.get("title") or "").strip(),
                    "url": entry.get("link") or "",
                    "source": source,
                    "date": (
                        entry.get("published") or entry.get("updated") or ""
                    ),
                    "summary": (entry.get("summary") or "")[:280],
                })
            return out
        except Exception as exc:
            print(f"[news] feed failed: {source} — {exc}")
            return []

    async with httpx.AsyncClient(timeout=10.0, headers=headers) as client:
        batches = await asyncio.gather(
            *[fetch_one(client, s, u) for s, u in RSS_FEEDS]
        )

    items: list[dict[str, Any]] = []
    for batch in batches:
        items.extend(batch)
    _news_cache["fetched_at"] = time.time()
    _news_cache["items"] = items


def _rank_news(
    items: list[dict[str, Any]], keywords: list[str],
) -> list[dict[str, Any]]:
    if not keywords:
        return sorted(items, key=lambda x: x.get("date", ""), reverse=True)
    kw = [k.lower().strip() for k in keywords if len(k.strip()) >= 3]
    if not kw:
        return sorted(items, key=lambda x: x.get("date", ""), reverse=True)
    scored: list[dict[str, Any]] = []
    for it in items:
        hay = f"{it['title']} {it['summary']}".lower()
        score = 0
        for k in kw:
            if k in hay:
                score += 1
            if k in it["title"].lower():
                score += 1  # title match weighs double
        scored.append({**it, "score": score})
    scored.sort(
        key=lambda x: (
            1 if x["score"] > 0 else 0,
            x["score"],
            x.get("date", ""),
        ),
        reverse=True,
    )
    return scored


# /api/news is now served by app/routers/news.py (Supabase-backed,
# score-filtered). The RSS aggregator that used to live here is replaced by
# the refresh-news Edge Function + the news router. Helpers above
# (_refresh_news_cache, _rank_news, RSS_FEEDS, _news_cache) are unreferenced
# dead code retained for now and can be removed in a future cleanup.


# ---------------------------------------------------------------------------
# /api/generate-pdf — Playwright (Chromium) renders branded HTML to PDF.
#
# Implementation note: we use the SYNCHRONOUS Playwright API and run it in a
# worker thread via asyncio.to_thread(). Reason: on Windows + uvicorn the
# parent event loop is a SelectorEventLoop, which can't spawn subprocesses
# (it raises NotImplementedError from _make_subprocess_transport). The
# async Playwright API needs subprocess support to launch Chromium, so it
# fails with NotImplementedError on the very first launch attempt. The
# sync API runs Playwright on its own internal loop inside the worker
# thread, completely isolated from uvicorn's loop — works on every OS.
# ---------------------------------------------------------------------------


def _render_pdf_sync(html: str) -> bytes:
    """Render `html` to PDF bytes using sync Playwright + Chromium.

    Intended to be called via ``await asyncio.to_thread(_render_pdf_sync, ...)``
    so it doesn't block the FastAPI event loop. See the module-level note
    above for why we don't use the async API here.
    """
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=[
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-dev-shm-usage",
                "--disable-gpu",
                "--disable-extensions",
            ],
        )
        try:
            page = browser.new_page(viewport={"width": 794, "height": 1123})
            page.set_default_navigation_timeout(30_000)
            page.set_content(html, wait_until="load", timeout=30_000)
            # Wait for all <img> elements to finish loading (or fail). `load`
            # fires when the network is idle, but Playwright treats
            # broken/in-flight images leniently — this explicit wait makes
            # the cover-page logo deterministic.
            page.evaluate(
                """async () => {
                    const imgs = Array.from(document.images);
                    await Promise.all(imgs.map(img =>
                        img.complete
                            ? Promise.resolve()
                            : new Promise(res => {
                                img.addEventListener('load', res, { once: true });
                                img.addEventListener('error', res, { once: true });
                            })
                    ));
                    document.body.getBoundingClientRect();
                }"""
            )
            return page.pdf(
                format="A4",
                print_background=True,
                # Margins live in the CSS @page rules; keep Playwright's at 0.
                margin={"top": "0", "right": "0", "bottom": "0", "left": "0"},
            )
        finally:
            browser.close()


@router.post("/generate-pdf")
@limiter.limit("10/minute")
async def generate_pdf(
    request: Request,
    body: PdfRequest,
    user_id: str = Depends(require_user),
):
    if not body.contentHtml or not body.documentTitle:
        raise HTTPException(
            status_code=400,
            detail="contentHtml and documentTitle are required",
        )

    # Revision: 1 → "Rev A", 2 → "Rev B", etc.
    rev_letter = chr(64 + max(1, int(body.version or 1)))
    rev = f"Rev {rev_letter}"

    # Format date "12 May 2026". Falls back to today if input is malformed.
    try:
        if body.generatedAt:
            dt = datetime.fromisoformat(body.generatedAt.replace("Z", "+00:00"))
        else:
            dt = datetime.now(timezone.utc)
    except ValueError:
        dt = datetime.now(timezone.utc)
    date_str = dt.strftime("%d %b %Y")

    html = build_pdf_html(
        content_html=body.contentHtml,
        document_title=body.documentTitle,
        rev=rev,
        date_str=date_str,
        project=body.project,
        cp=body.companyProfile,
    )

    try:
        pdf_bytes = await asyncio.to_thread(_render_pdf_sync, html)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"pdf_error: {exc}")

    safe_title = body.documentTitle.replace('"', "")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_title}.pdf"',
        },
    )


# ---------------------------------------------------------------------------
# /api/company-profile — per-user branding embedded into generated PDFs.
# Logo binary is uploaded via POST /api/company-profile/logo (server-mediated:
# the backend forwards to the "rover" Storage bucket with the service-role key
# so the browser never sees that key). Only the resulting public URL is
# persisted on the company_profiles.logo_url column via PUT below.
# ---------------------------------------------------------------------------

# Logo upload constraints — must match the storage bucket's MIME allowlist
# (see supabase/migrations/0008_project_studio_storage.sql).
_LOGO_EXT_TO_MIME = {
    "png":  "image/png",
    "jpg":  "image/jpeg",
    "jpeg": "image/jpeg",
    "svg":  "image/svg+xml",
    "webp": "image/webp",
}
_LOGO_ALLOWED_MIMES = set(_LOGO_EXT_TO_MIME.values())
_LOGO_MAX_BYTES = 1_048_576  # 1 MB — matches bucket's file_size_limit


class CompanyProfileIn(BaseModel):
    """Body shape for PUT /api/company-profile. All fields optional so the
    frontend can save partial profiles as the user fills the page out."""
    company_name: str | None = None
    tagline: str | None = None
    primary_color: str | None = None
    secondary_color: str | None = None
    logo_url: str | None = None
    address_line1: str | None = None
    address_line2: str | None = None
    city: str | None = None
    country: str | None = None
    phone: str | None = None
    email: str | None = None
    website: str | None = None
    registration_no: str | None = None
    authorized_name: str | None = None
    authorized_title: str | None = None


@router.get("/company-profile")
@limiter.limit("60/minute")
async def get_company_profile(
    request: Request,
    user_id: str = Depends(require_user),
):
    """Return the caller's company profile, or null if they haven't created
    one yet. The frontend treats null as 'show the empty form'."""
    res = await request.app.state.http.get(
        f"{_SUPABASE_REST}/company_profiles",
        params={
            "user_id": f"eq.{user_id}",
            "select": "*",
            "limit": "1",
        },
        headers=_SUPABASE_HEADERS,
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    rows = res.json()
    return rows[0] if rows else None


@router.put("/company-profile")
@limiter.limit("30/minute")
async def upsert_company_profile(
    request: Request,
    body: CompanyProfileIn,
    user_id: str = Depends(require_user),
):
    """Create or update the caller's company profile. The user_id always
    comes from the verified JWT — any user_id-shaped field in the body is
    ignored. This is the IDOR defense pattern (same as the chat endpoints)."""
    payload = body.model_dump()
    payload["user_id"] = user_id  # JWT-derived, never trust the body

    # PostgREST upsert: POST with Prefer: resolution=merge-duplicates merges
    # on the primary key (user_id), creating a row if absent or updating it
    # if present. `return=representation` makes Supabase return the saved row.
    res = await request.app.state.http.post(
        f"{_SUPABASE_REST}/company_profiles",
        headers={
            **_SUPABASE_HEADERS,
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates,return=representation",
        },
        json=payload,
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    rows = res.json()
    return rows[0] if isinstance(rows, list) and rows else payload


@router.post("/company-profile/logo")
@limiter.limit("20/minute")
async def upload_company_logo(
    request: Request,
    file: UploadFile = File(...),
    user_id: str = Depends(require_user),
):
    """Upload (or replace) the caller's company logo. The binary is forwarded
    to Supabase Storage at rover/logos/{user_id}/logo.{ext} using the service
    role key (kept on the server). Returns the public URL with a cache-busting
    query so a stale CDN copy never masks the newly-uploaded image.

    The path includes the caller's JWT-derived user_id, so users can only ever
    write to their own folder — same IDOR-safe pattern as the rest of the API.
    """
    # ── Validate extension ────────────────────────────────────────────────
    filename = file.filename or ""
    raw_ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if raw_ext not in _LOGO_EXT_TO_MIME:
        raise HTTPException(
            status_code=400,
            detail=f"unsupported_extension: {raw_ext or 'unknown'}; "
                   f"allowed: {sorted(_LOGO_EXT_TO_MIME.keys())}",
        )
    target_mime = _LOGO_EXT_TO_MIME[raw_ext]

    # ── Validate MIME (if the browser provided one) ───────────────────────
    if file.content_type and file.content_type not in _LOGO_ALLOWED_MIMES:
        raise HTTPException(
            status_code=400,
            detail=f"unsupported_content_type: {file.content_type}",
        )

    # ── Read + size-check ────────────────────────────────────────────────
    body = await file.read()
    if len(body) == 0:
        raise HTTPException(status_code=400, detail="empty_file")
    if len(body) > _LOGO_MAX_BYTES:
        raise HTTPException(status_code=413, detail="logo_too_large: max 1MB")

    # ── Forward to Supabase Storage (upsert) ──────────────────────────────
    path = f"logos/{user_id}/logo.{raw_ext}"
    upload_url = f"{_SUPABASE_URL}/storage/v1/object/rover/{path}"
    res = await request.app.state.http.post(
        upload_url,
        content=body,
        headers={
            **_SUPABASE_HEADERS,
            "Content-Type": target_mime,
            "x-upsert": "true",
            "Cache-Control": "max-age=3600",
        },
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"storage {res.status_code}: {res.text[:200]}",
        )

    # Cache-bust the public URL so the browser doesn't keep showing the old image
    public_url = (
        f"{_SUPABASE_URL}/storage/v1/object/public/rover/{path}"
        f"?v={int(time.time() * 1000)}"
    )
    return {"url": public_url, "path": path}


# ---------------------------------------------------------------------------
# /api/projects — Project Studio CRUD.
# Backed by the `project_studio` table (renamed from `projects` in your DB).
# A project starts as status='draft' from the wizard auto-save, becomes
# 'in_progress' on submit, then 'complete' once docs are generated.
# ---------------------------------------------------------------------------

_PROJECT_TABLE = "project_studio"
_DOCS_TABLE = "project_documents"

ProjectStatus = Literal["draft", "in_progress", "complete", "archived"]
DocumentStatus = Literal["generating", "complete", "error"]


class ProjectIn(BaseModel):
    """Body for POST /api/projects (create) and PATCH /api/projects/{id}
    (partial update). All fields optional so the auto-save can send only the
    fields that actually changed. user_id is never accepted from the body —
    it's always taken from the JWT."""
    name: str | None = Field(default=None, max_length=300)
    reference_tag: str | None = Field(default=None, max_length=120)
    client_name: str | None = Field(default=None, max_length=300)
    status: ProjectStatus | None = None
    wizard_data: ProjectWizardData | None = None
    selected_outputs: list[OutputDocumentType] | None = Field(default=None, max_length=20)
    generated_count: int | None = Field(default=None, ge=0, le=1_000)
    total_unlocked: int | None = Field(default=None, ge=0, le=100)
    # Map of field-name → ISO timestamp tracking which wizard fields were
    # edited after a doc was generated. Values are bounded by what Pydantic
    # accepts as strings.
    wizard_data_changes: dict[str, str] | None = None


class ProjectDocumentIn(BaseModel):
    """Body for POST /api/projects/{id}/documents. Frontend sends one of these
    per finished document; we persist incrementally so a crash mid-batch
    doesn't lose the docs that already generated."""
    document_type: str
    title: str
    content: str
    status: DocumentStatus = "complete"
    version: int = 1
    project_snapshot_at: str | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    cache_creation_input_tokens: int = 0
    cache_read_input_tokens: int = 0
    total_tokens: int = 0
    model: str | None = None


# ---- helpers ----------------------------------------------------------------

def _project_payload(body: ProjectIn) -> dict[str, Any]:
    """Serialise a validated ProjectIn for PostgREST.

    PATCH semantics: only top-level fields the caller set are included. But
    when `wizard_data` IS sent, its nested None values (e.g.
    controlPanelRequired=None meaning "not yet answered") must be preserved
    — those Nones are part of the wizard's state machine. We therefore dump
    the top level with exclude_none=True, then re-attach a full wizard_data
    dump so the inner Nones survive.
    """
    payload = body.model_dump(exclude_none=True)
    if body.wizard_data is not None:
        payload["wizard_data"] = body.wizard_data.model_dump()
    return payload


async def _project_owned_by(
    request: Request, project_id: str, user_id: str,
) -> bool:
    """Return True iff the given project_id row exists AND belongs to the
    given user. Used as a pre-check before inserts on dependent tables
    (project_documents). Service-role queries bypass RLS, so we explicitly
    filter by user_id every time."""
    res = await request.app.state.http.get(
        f"{_SUPABASE_REST}/{_PROJECT_TABLE}",
        params={
            "id": f"eq.{project_id}",
            "user_id": f"eq.{user_id}",
            "select": "id",
            "limit": "1",
        },
        headers=_SUPABASE_HEADERS,
    )
    return res.status_code == 200 and bool(res.json())


# ---- list / create ----------------------------------------------------------

@router.get("/projects")
@limiter.limit("120/minute")
async def list_projects(
    request: Request,
    user_id: str = Depends(require_user),
):
    """List the caller's projects newest-first. Used by the dashboard."""
    res = await request.app.state.http.get(
        f"{_SUPABASE_REST}/{_PROJECT_TABLE}",
        params={
            "user_id": f"eq.{user_id}",
            "select": "*",
            "order": "updated_at.desc",
        },
        headers=_SUPABASE_HEADERS,
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    return res.json()


@router.post("/projects")
@limiter.limit("60/minute")
async def create_project(
    request: Request,
    body: ProjectIn,
    user_id: str = Depends(require_user),
):
    """Create a new project. The wizard calls this on first non-empty field
    (so opening + closing the wizard without typing leaves no draft)."""
    payload = _project_payload(body)
    payload["user_id"] = user_id
    payload.setdefault("name", "Untitled project")
    payload.setdefault("status", "draft")

    res = await request.app.state.http.post(
        f"{_SUPABASE_REST}/{_PROJECT_TABLE}",
        headers={
            **_SUPABASE_HEADERS,
            "Content-Type": "application/json",
            "Prefer": "return=representation",
        },
        json=payload,
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    rows = res.json()
    return rows[0] if isinstance(rows, list) and rows else payload


# ---- get one (with docs) / patch / delete ----------------------------------

@router.get("/projects/{project_id}")
@limiter.limit("120/minute")
async def get_project(
    request: Request,
    project_id: str,
    user_id: str = Depends(require_user),
):
    """Fetch one project plus its documents in a single round-trip via
    PostgREST's resource embedding (?select=*,project_documents(*))."""
    res = await request.app.state.http.get(
        f"{_SUPABASE_REST}/{_PROJECT_TABLE}",
        params={
            "id": f"eq.{project_id}",
            "user_id": f"eq.{user_id}",
            "select": f"*,{_DOCS_TABLE}(*)",
            "limit": "1",
        },
        headers=_SUPABASE_HEADERS,
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    rows = res.json()
    if not rows:
        raise HTTPException(status_code=404, detail="project_not_found")
    return rows[0]


@router.patch("/projects/{project_id}")
@limiter.limit("200/minute")
async def update_project(
    request: Request,
    project_id: str,
    body: ProjectIn,
    user_id: str = Depends(require_user),
):
    """Partial update — used by the wizard auto-save (every ~1.5s of typing).
    Higher rate limit because auto-save can send a lot of PATCHes."""
    payload = _project_payload(body)
    payload.pop("user_id", None)  # Never let the body override owner

    if not payload:
        # Nothing to update; just return the current row
        return await get_project(request=request, project_id=project_id, user_id=user_id)

    res = await request.app.state.http.patch(
        f"{_SUPABASE_REST}/{_PROJECT_TABLE}",
        params={
            "id": f"eq.{project_id}",
            "user_id": f"eq.{user_id}",
        },
        headers={
            **_SUPABASE_HEADERS,
            "Content-Type": "application/json",
            "Prefer": "return=representation",
        },
        json=payload,
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    rows = res.json()
    if not rows:
        raise HTTPException(status_code=404, detail="project_not_found")
    return rows[0]


@router.delete("/projects/{project_id}")
@limiter.limit("30/minute")
async def delete_project(
    request: Request,
    project_id: str,
    user_id: str = Depends(require_user),
):
    """Delete a project. Cascades to its documents via the FK on
    project_documents.project_id."""
    res = await request.app.state.http.delete(
        f"{_SUPABASE_REST}/{_PROJECT_TABLE}",
        params={
            "id": f"eq.{project_id}",
            "user_id": f"eq.{user_id}",
        },
        headers=_SUPABASE_HEADERS,
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    return {"ok": True}


# ---- documents (per-project subresource) -----------------------------------

@router.post("/projects/{project_id}/documents")
@limiter.limit("120/minute")
async def save_document(
    request: Request,
    project_id: str,
    body: ProjectDocumentIn,
    user_id: str = Depends(require_user),
):
    """Persist one generated document. Called once per doc as generation
    finishes — that way a crash partway through a 4-doc batch only loses
    the in-flight one, not all four."""
    # Verify ownership before inserting — without this an attacker could
    # write docs against another user's project_id (FK would still satisfy).
    if not await _project_owned_by(request, project_id, user_id):
        raise HTTPException(status_code=404, detail="project_not_found")

    payload = body.model_dump()
    payload["project_id"] = project_id
    payload["user_id"] = user_id

    res = await request.app.state.http.post(
        f"{_SUPABASE_REST}/{_DOCS_TABLE}",
        headers={
            **_SUPABASE_HEADERS,
            "Content-Type": "application/json",
            "Prefer": "return=representation",
        },
        json=payload,
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    rows = res.json()
    return rows[0] if isinstance(rows, list) and rows else payload


@router.delete("/projects/{project_id}/documents/{doc_id}")
@limiter.limit("60/minute")
async def delete_document(
    request: Request,
    project_id: str,
    doc_id: str,
    user_id: str = Depends(require_user),
):
    """Remove one document. Both filters (user_id AND project_id) are applied
    so a leaked doc_id can't delete a row belonging to a different project."""
    res = await request.app.state.http.delete(
        f"{_SUPABASE_REST}/{_DOCS_TABLE}",
        params={
            "id": f"eq.{doc_id}",
            "user_id": f"eq.{user_id}",
            "project_id": f"eq.{project_id}",
        },
        headers=_SUPABASE_HEADERS,
    )
    if res.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"supabase {res.status_code}: {res.text[:200]}",
        )
    return {"ok": True}


# ---------------------------------------------------------------------------
# TYPE-AWARE LLM ENDPOINTS — these are the ones the frontend should call.
# They build the system + user prompts internally from a `type` discriminator,
# so prompt text never has to ship in the JS bundle. /api/generate and
# /api/generate-stream above stay as internal/legacy dispatch helpers.
# ---------------------------------------------------------------------------


class DocumentGenerateRequest(BaseModel):
    """Body for POST /api/document/generate and /api/document/generate-stream.
    The backend looks up the system + user prompts for the requested type
    using project_studio/prompts.py."""
    document_type: OutputDocumentType
    wizard_data: ProjectWizardData = Field(default_factory=ProjectWizardData)


class AnalyzeProjectRequest(BaseModel):
    """Body for POST /api/analyze-project. Wizard auto-fill from description
    + uploaded reference files. `description` and the per-file `contentText`
    are both bounded so a single request cannot smuggle an oversized prompt-
    injection payload into Claude."""
    description: str = Field(default="", max_length=20_000)
    files: list[ProjectReferenceFile] = Field(default_factory=list, max_length=20)


class InstrumentLookupRequest(BaseModel):
    """Body for POST /api/lookup-instrument. Step 3 → classify a model number."""
    model_number: str = Field(min_length=1, max_length=200)


class EvaluateUnlocksRequest(BaseModel):
    """Body for POST /api/evaluate-unlocks. The frontend submits the current
    wizard data and receives the authoritative unlock state for all 20
    output documents."""
    wizard_data: ProjectWizardData = Field(default_factory=ProjectWizardData)


def _enforce_unlocked(document_type: str, wizard_data: dict[str, Any]) -> None:
    """Refuse generation of a document_type that is not unlocked for the
    submitted wizard_data. Raises 400 for unknown types, 403 when locked."""
    try:
        unlocked, missing = is_document_unlocked(document_type, wizard_data)
    except KeyError:
        raise HTTPException(
            status_code=400, detail=f"unknown document_type: {document_type}"
        )
    if not unlocked:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "document_locked",
                "document_type": document_type,
                "missing_fields": missing,
            },
        )


@router.post("/evaluate-unlocks")
@limiter.limit("120/minute")
async def evaluate_unlocks(
    request: Request,
    body: EvaluateUnlocksRequest,
    user_id: str = Depends(require_user),
):
    """Return the authoritative unlock state for all 20 output documents
    given the submitted wizard_data. The frontend uses this for UI; the
    generate endpoints re-check it as a security gate."""
    return evaluate_unlocked_outputs(body.wizard_data.model_dump())


@router.post("/document/generate")
@limiter.limit("30/minute")
async def document_generate(
    request: Request,
    body: DocumentGenerateRequest,
    user_id: str = Depends(require_user),
):
    """One-shot doc generation. Build prompts server-side, send to Claude."""
    wizard_dict = body.wizard_data.model_dump()
    _enforce_unlocked(body.document_type, wizard_dict)
    try:
        system_prompt, user_prompt = get_doc_prompts(body.document_type, wizard_dict)
    except KeyError:
        raise HTTPException(status_code=400, detail=f"unknown document_type: {body.document_type}")

    inner = GenerateRequest(systemPrompt=system_prompt, userPrompt=user_prompt)
    return await generate(request=request, body=inner, user_id=user_id)


@router.post("/document/generate-stream")
@limiter.limit("30/minute")
async def document_generate_stream(
    request: Request,
    body: DocumentGenerateRequest,
    user_id: str = Depends(require_user),
):
    """SSE-streaming version. Same prompt assembly, stream output."""
    wizard_dict = body.wizard_data.model_dump()
    _enforce_unlocked(body.document_type, wizard_dict)
    try:
        system_prompt, user_prompt = get_doc_prompts(body.document_type, wizard_dict)
    except KeyError:
        raise HTTPException(status_code=400, detail=f"unknown document_type: {body.document_type}")

    return StreamingResponse(
        _stream_events(request, user_id, system_prompt, user_prompt),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


_NATIVE_IMAGE_MIMES = {"image/png", "image/jpeg", "image/gif", "image/webp"}


def _build_analyzer_content_blocks(
    description: str,
    files: list[ProjectReferenceFile],
) -> list[dict[str, Any]]:
    """Compose the user-message content list for /analyze-project.

    PDFs and images go to Claude as native document/image content blocks so
    the model reads diagrams + scanned content directly. Text-extracted files
    (DOCX/XLSX/TXT/CSV/etc.) come in as a single text block.
    """
    blocks: list[dict[str, Any]] = []

    intro = (description or "").strip() or "(no description provided)"
    blocks.append({"type": "text", "text": f"## Project Description\n\n{intro}"})

    text_files: list[ProjectReferenceFile] = []

    for f in files:
        # Native PDF
        if f.base64Data and (f.mimeType == "application/pdf" or f.name.lower().endswith(".pdf")):
            blocks.append({
                "type": "document",
                "source": {
                    "type": "base64",
                    "media_type": "application/pdf",
                    "data": f.base64Data,
                },
            })
            blocks.append({
                "type": "text",
                "text": f"_The PDF above is the reference document: **{f.name}**._",
            })
            continue

        # Native image
        if f.base64Data and f.mimeType in _NATIVE_IMAGE_MIMES:
            blocks.append({
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": f.mimeType,
                    "data": f.base64Data,
                },
            })
            blocks.append({
                "type": "text",
                "text": f"_The image above is the reference document: **{f.name}**._",
            })
            continue

        # Otherwise queue for the combined text block below.
        text_files.append(f)

    if text_files:
        chunks: list[str] = ["\n## Uploaded Reference Documents (text)\n"]
        used = 0
        TOTAL_BUDGET = 24_000
        PER_DOC = 8_000
        for f in text_files:
            if used >= TOTAL_BUDGET:
                chunks.append(
                    f"\n_({len(text_files)} total text documents — additional content omitted to stay within prompt limits.)_"
                )
                break
            remaining = TOTAL_BUDGET - used
            budget = min(PER_DOC, remaining)
            snippet = (f.contentText or "")[:budget]
            truncated = len(f.contentText or "") > len(snippet)
            chunks.append(f"\n### {f.name} ({f.mimeType or 'unknown'})")
            if snippet.strip():
                chunks.append("```\n" + snippet + ("\n…(truncated)" if truncated else "") + "\n```")
                used += len(snippet)
            else:
                chunks.append("_Binary file — name & type acknowledged, content not extractable._")
        blocks.append({"type": "text", "text": "\n".join(chunks)})

    blocks.append({
        "type": "text",
        "text": (
            "\n\nNow analyze the description plus every attached PDF, image, "
            "and text excerpt above, and produce the JSON object as specified "
            "in the system prompt. Output ONLY the JSON inside one ```json fence."
        ),
    })
    return blocks


@router.post("/analyze-project")
@limiter.limit("10/minute")
async def analyze_project(
    request: Request,
    body: AnalyzeProjectRequest,
    user_id: str = Depends(require_user),
):
    """Wizard auto-fill. PDFs and images are forwarded to Claude as native
    document/image content blocks so the model can read diagrams, scanned
    pages, and full visual context — not just text. Text-extracted files
    (DOCX/XLSX/TXT/etc.) are sent inline as text. Returns whatever Claude
    returns; frontend parses the ```json fence out of the response body."""
    content_blocks = _build_analyzer_content_blocks(body.description, body.files)

    try:
        msg = await _anthropic_client.messages.create(
            model=ANTHROPIC_MODEL,
            max_tokens=ANTHROPIC_MAX_TOKENS,
            system=_anthropic_system(ANALYZER_SYSTEM_PROMPT),
            messages=[{"role": "user", "content": content_blocks}],
        )
    except Exception as exc:
        status = getattr(exc, "status_code", 500)
        raise HTTPException(status_code=status, detail=f"anthropic_error: {exc}")

    text = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")
    usage_dict = _anthropic_usage_dict(msg.usage)
    await _record_usage(request=request, user_id=user_id, usage=usage_dict)

    return {
        "content": text,
        "model": ANTHROPIC_MODEL,
        "usage": usage_dict,
    }


@router.post("/lookup-instrument")
@limiter.limit("60/minute")
async def lookup_instrument(
    request: Request,
    body: InstrumentLookupRequest,
    user_id: str = Depends(require_user),
):
    """Classify a single instrument model number. Frontend parses JSON fence."""
    inner = GenerateRequest(
        systemPrompt=INSTRUMENT_SYSTEM_PROMPT,
        userPrompt=build_instrument_user_prompt(body.model_number),
    )
    return await generate(request=request, body=inner, user_id=user_id)
