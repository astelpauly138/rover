"""Analytics + homepage stats.

- ``/api/stats``: aggregated counts for the homepage (one RPC instead of three
  round-trips). Public, cacheable.
- ``/api/usage/summary``: per-user token usage over a window. JWT required;
  user_id is derived from the token, never from the query string.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request, Response

from app.core.auth import require_user
from app.core.cache import cache_public
from app.core.limiter import limiter
from app.core.supabase import supabase_rpc

router = APIRouter()


@router.get("/api/stats")
@limiter.limit("60/minute")
async def get_stats(request: Request, response: Response):
    data = await supabase_rpc(request, "get_homepage_stats")
    # Treat zero-everywhere as "no content" so a transient empty doesn't stick.
    has_content = bool(data) and any(
        (data.get(k) or 0) > 0
        for k in ("product_count", "vendor_count", "category_count")
    )
    cache_public(response, has_content=has_content)
    return data


@router.get("/api/usage/summary")
@limiter.limit("60/minute")
async def get_usage_summary(
    request: Request,
    days: int = Query(7, ge=1, le=365),
    user_id: str = Depends(require_user),
):
    """Aggregated usage for the caller over the last ``days`` days.

    Returns a single JSON (built by the get_usage_summary Postgres RPC):
      {
        "today_tokens": int,              # sum across both types, today
        "totals": {                       # over the window
          "ask_rover":      { prompt, completion, tokens, messages },
          "project_studio": { prompt, completion, tokens, messages }
        },
        "active_days": int,               # distinct non-zero dates
        "daily": [                        # one entry per day, oldest first
          { "date": "YYYY-MM-DD", "ask_rover": int, "project_studio": int },
          ...
        ]
      }

    Either type key may be missing from ``totals`` if the user has no rows
    of that type in the window — frontend should treat missing as 0.
    """
    return await supabase_rpc(
        request,
        "get_usage_summary",
        {"p_user_id": user_id, "p_days": days},
        service=True,
    )
