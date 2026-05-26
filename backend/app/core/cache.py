"""HTTP cache-header helper for catalog endpoints.

Marks a response as cacheable by browsers AND shared caches (CDN, ISP, etc.).
Use ONLY on endpoints whose response is identical for every caller — never on
user-specific data, since CDNs key by URL and would cross-contaminate users.
"""

from __future__ import annotations

from fastapi import Response

from app.config import CATALOG_CACHE_SECONDS, NEGATIVE_CACHE_SECONDS


def cache_public(
    response: Response,
    seconds: int = CATALOG_CACHE_SECONDS,
    *,
    has_content: bool = True,
) -> None:
    """Set Cache-Control for a public response.

    For short caches (≤60s) we skip stale-while-revalidate so the freshness
    window stays predictable; longer caches get an SWR cushion so cache refreshes
    don't block the user.

    Pass ``has_content=False`` when the response payload is empty/sentinel (empty
    list, all-zero stats, etc.). Empty responses get a short NEGATIVE_CACHE_SECONDS
    window instead — protects against transient upstream outages (Supabase
    hiccup, migration window) being memorized by CDNs for the full max-age.
    """
    if not has_content:
        response.headers["Cache-Control"] = f"public, max-age={NEGATIVE_CACHE_SECONDS}"
        return
    if seconds <= 60:
        response.headers["Cache-Control"] = f"public, max-age={seconds}"
    else:
        response.headers["Cache-Control"] = (
            f"public, max-age={seconds}, stale-while-revalidate=60"
        )
