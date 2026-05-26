"""Industry news endpoint.

Reads from public.news, filtered by relevance score (computed by the
refresh-news Edge Function). Public-read RLS is already in place; we use
the anon key and let the CDN cache the response.
"""

from __future__ import annotations

from fastapi import APIRouter, Query, Request, Response

from app.config import PRODUCT_CACHE_SECONDS
from app.core.cache import cache_public
from app.core.limiter import limiter
from app.core.supabase import supabase_get

router = APIRouter()

NEWS_FIELDS = "id,title,date,summary,source,url,score"


@router.get("/api/news")
@limiter.limit("60/minute")
async def get_news(
    request: Request,
    response: Response,
    min_score: int = Query(2, ge=0, description="Only return rows with score >= this"),
    limit: int = Query(50, ge=1, le=100),
):
    """Relevance-filtered industry news for the home page. Sorted by score
    (most relevant first), then by date. ``min_score=0`` returns everything."""
    params = {
        "select": NEWS_FIELDS,
        "order": "score.desc,date.desc",
        "limit": str(limit),
    }
    if min_score > 0:
        params["score"] = f"gte.{min_score}"

    data = await supabase_get(request, "/news", params=params)
    cache_public(response, seconds=PRODUCT_CACHE_SECONDS, has_content=bool(data))
    return data
