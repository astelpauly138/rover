"""Shared configuration — env vars used by more than one module.

Domain-specific config (chatbot model names, Anthropic key, etc.) still lives
in its own module to keep this file from sprawling. Anything Supabase-related,
CORS, and cache TTLs land here because they're touched by several routers.
"""

from __future__ import annotations

import os

from dotenv import load_dotenv

load_dotenv()

# ---------------------------------------------------------------------------
# Supabase
# ---------------------------------------------------------------------------

SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SUPABASE_ANON_KEY = os.environ["SUPABASE_ANON_KEY"]
SUPABASE_SERVICE_KEY = os.environ["SUPABASE_SERVICE_KEY"]

SUPABASE_REST_URL = f"{SUPABASE_URL}/rest/v1"

# ---------------------------------------------------------------------------
# CORS
# ---------------------------------------------------------------------------

# Comma-separated allowlist of origins permitted to call this API from a browser.
# Default covers the local Vite dev server. In production set:
#   CORS_ORIGINS=https://app.yourdomain.com
# (multiple origins comma-separated, no spaces in URLs).
_DEFAULT_DEV_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
CORS_ORIGINS = [
    o.strip()
    for o in os.environ.get("CORS_ORIGINS", _DEFAULT_DEV_ORIGINS).split(",")
    if o.strip()
]

# ---------------------------------------------------------------------------
# Cache TTLs (seconds)
# ---------------------------------------------------------------------------
# CATALOG: slow-changing taxonomy (vendors, categories, totals) — 5 min default.
# PRODUCT: product list/detail/per-vendor/per-category — short window so newly
#   added products appear within ~30 seconds, with a small perf cushion against
#   burst traffic. Drop to 0 for instant freshness if you ever need it.
# NEGATIVE: if upstream briefly returns empty, we cache "empty" for only this
#   long instead of the full max-age, so transient outages clear quickly.

CATALOG_CACHE_SECONDS = int(os.environ.get("CATALOG_CACHE_SECONDS", "300"))
PRODUCT_CACHE_SECONDS = int(os.environ.get("PRODUCT_CACHE_SECONDS", "30"))
NEGATIVE_CACHE_SECONDS = 10
