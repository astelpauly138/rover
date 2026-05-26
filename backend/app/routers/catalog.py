"""Catalog endpoints — categories, manufacturers, products, search.

All responses are identical for every caller, so they're CDN-cacheable.
JWT not required. Uses the Supabase anon key against tables with public-read
RLS policies.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request, Response

from app.config import PRODUCT_CACHE_SECONDS
from app.core.cache import cache_public
from app.core.limiter import limiter
from app.core.supabase import supabase_get, supabase_get_with_count, supabase_rpc

router = APIRouter()

# Read from the *_formatted columns but alias them back to their original
# names in the JSON response (PostgREST `alias:column` syntax). This keeps
# the API shape stable so the frontend keeps working unchanged.
PRODUCT_LIST_FIELDS = "id,manufacturer_part_number,name,description:description_formatted"
PRODUCT_DETAIL_FIELDS = (
    "id,name,manufacturer_part_number,manufacturer_id,category_id,"
    "description:description_formatted,specifications:specifications_formatted,"
    "lifecycle,price,currency,in_stock,"
    "image_url,datasheet_url,source_url,suppliers"
)


# ---------------------------------------------------------------------------
# Categories / Manufacturers
# ---------------------------------------------------------------------------


@router.get("/api/categories")
@limiter.limit("60/minute")
async def get_categories(request: Request, response: Response):
    data = await supabase_get(
        request, "/categories", params={"select": "id,name", "order": "name.asc"}
    )
    cache_public(response, has_content=bool(data))
    return data


@router.get("/api/manufacturers")
@limiter.limit("60/minute")
async def get_manufacturers(request: Request, response: Response):
    data = await supabase_rpc(request, "get_manufacturers_with_counts")
    cache_public(response, has_content=bool(data))
    return data


@router.get("/api/categories-with-counts")
@limiter.limit("60/minute")
async def get_categories_with_counts(request: Request, response: Response):
    data = await supabase_rpc(request, "get_categories_with_counts")
    cache_public(response, has_content=bool(data))
    return data


# ---------------------------------------------------------------------------
# Products
# ---------------------------------------------------------------------------


@router.get("/api/manufacturers/{manufacturer_id}/categories")
@limiter.limit("120/minute")
async def get_categories_by_manufacturer(
    request: Request, manufacturer_id: str, response: Response
):
    """Categories that this manufacturer has products in, with per-category
    counts. Powers the brand drilldown page (/inventory/vendor/{id})."""
    data = await supabase_rpc(
        request,
        "get_categories_by_manufacturer",
        {"p_manufacturer_id": manufacturer_id},
    )
    cache_public(response, seconds=PRODUCT_CACHE_SECONDS, has_content=bool(data))
    return data


@router.get("/api/manufacturers/{manufacturer_id}/products")
@limiter.limit("120/minute")
async def get_products_by_manufacturer(
    request: Request,
    manufacturer_id: str,
    response: Response,
    category_id: str | None = Query(None),
):
    """Products for a manufacturer. Pass ``category_id`` to scope further to
    a single category — used by the brand+category drilldown page."""
    params = {
        "select": PRODUCT_LIST_FIELDS,
        "manufacturer_id": f"eq.{manufacturer_id}",
        "order": "name.asc",
    }
    if category_id:
        params["category_id"] = f"eq.{category_id}"
    data = await supabase_get(request, "/products", params=params)
    cache_public(response, seconds=PRODUCT_CACHE_SECONDS, has_content=bool(data))
    return data


@router.get("/api/categories/{category_id}/products")
@limiter.limit("120/minute")
async def get_products_by_category(
    request: Request, category_id: str, response: Response
):
    data = await supabase_get(
        request,
        "/products",
        params={
            "select": PRODUCT_LIST_FIELDS,
            "category_id": f"eq.{category_id}",
            "order": "name.asc",
        },
    )
    cache_public(response, seconds=PRODUCT_CACHE_SECONDS, has_content=bool(data))
    return data


def _split_uuid_csv(raw: str | None) -> list[str]:
    """Parse a comma-separated UUID list from a query param; ignore empties."""
    if not raw:
        return []
    return [s.strip() for s in raw.split(",") if s.strip()]


def _postgrest_in(values: list[str]) -> str:
    """Render a list as a PostgREST ``in.(a,b,c)`` operator value."""
    return f"in.({','.join(values)})"


@router.get("/api/products")
@limiter.limit("120/minute")
async def get_all_products(
    request: Request,
    response: Response,
    limit: int = Query(500, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    manufacturer_id: str | None = Query(None),
    category_id: str | None = Query(None),
):
    """Paginated, optionally filtered product list. Returns ``{items, total}``
    where ``total`` is the count matching the filters (ignoring limit/offset)
    so the client can render pagination correctly.

    ``manufacturer_id`` and ``category_id`` accept a single UUID or a
    comma-separated list (multi-select)."""
    params: dict[str, str] = {
        "select": PRODUCT_LIST_FIELDS,
        "order": "name.asc",
        "limit": str(limit),
        "offset": str(offset),
    }
    mfr_ids = _split_uuid_csv(manufacturer_id)
    if mfr_ids:
        params["manufacturer_id"] = (
            f"eq.{mfr_ids[0]}" if len(mfr_ids) == 1 else _postgrest_in(mfr_ids)
        )
    cat_ids = _split_uuid_csv(category_id)
    if cat_ids:
        params["category_id"] = (
            f"eq.{cat_ids[0]}" if len(cat_ids) == 1 else _postgrest_in(cat_ids)
        )

    items, total = await supabase_get_with_count(request, "/products", params=params)
    cache_public(response, seconds=PRODUCT_CACHE_SECONDS, has_content=bool(items))
    return {"items": items, "total": total}


@router.get("/api/products/facets")
@limiter.limit("120/minute")
async def get_product_facets(
    request: Request,
    response: Response,
    manufacturer_id: str | None = Query(None),
    category_id: str | None = Query(None),
):
    """Faceted counts for the All Products view. Each facet's counts ignore
    its own group's filter (standard ecommerce "facet excludes own group"
    pattern), so users can see how their selection in the other group would
    expand if they deselect within this one.

    Returns ``{ total, categories: [...], brands: [...] }``.
    """
    body: dict[str, list[str] | None] = {
        "p_category_ids": _split_uuid_csv(category_id) or None,
        "p_manufacturer_ids": _split_uuid_csv(manufacturer_id) or None,
    }
    data = await supabase_rpc(request, "get_product_facets", body)
    cache_public(response, seconds=PRODUCT_CACHE_SECONDS, has_content=bool(data))
    return data


@router.get("/api/products/{product_id}")
@limiter.limit("120/minute")
async def get_product(request: Request, product_id: str, response: Response):
    rows = await supabase_get(
        request,
        "/products",
        params={
            "select": PRODUCT_DETAIL_FIELDS,
            "id": f"eq.{product_id}",
            "limit": "1",
        },
    )
    if not rows:
        raise HTTPException(status_code=404, detail="product_not_found")
    cache_public(response, seconds=PRODUCT_CACHE_SECONDS)
    return rows[0]


# ---------------------------------------------------------------------------
# Search — trigram-indexed via RPC (replaces OR ILIKE scan)
# ---------------------------------------------------------------------------


@router.get("/api/search")
@limiter.limit("30/minute")
async def search_products(
    request: Request,
    q: str = Query(..., min_length=2, max_length=100),
    limit: int = Query(8, ge=1, le=100),
):
    rows = await supabase_rpc(
        request, "search_products_trgm", {"p_query": q.strip(), "p_limit": limit}
    )
    # Drop the similarity column from the wire shape — frontend doesn't need it.
    return [
        {
            "id": r["id"],
            "manufacturer_part_number": r["manufacturer_part_number"],
            "name": r["name"],
            "manufacturer_id": r["manufacturer_id"],
            "description": r.get("description") or "",
        }
        for r in rows
    ]


# ---------------------------------------------------------------------------
# Retrofit suggestions — only products that have an embedding (i.e. eligible
# as retrofit candidates). Powers the Retrofit Studio search box type-ahead.
# ---------------------------------------------------------------------------


@router.get("/api/retrofit-suggest")
@limiter.limit("30/minute")
async def retrofit_suggest(
    request: Request, q: str = Query(..., min_length=2, max_length=100)
):
    rows = await supabase_rpc(
        request,
        "search_retrofittable_products",
        {"p_query": q.strip(), "p_limit": 8},
    )
    return [
        {
            "id": r["id"],
            "manufacturer_part_number": r["manufacturer_part_number"],
            "name": r["name"],
            "manufacturer_id": r["manufacturer_id"],
            "lifecycle": r["lifecycle"],
        }
        for r in rows
    ]
