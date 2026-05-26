"""Product enquiries endpoint.

Authenticated callers POST a subject + selected suppliers for a product;
we insert one row into ``public.enquiries`` with ``user_id`` derived from
the JWT (never from the body), so users can't impersonate each other.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.core.auth import require_user
from app.core.limiter import limiter
from app.core.supabase import supabase_post

router = APIRouter()


class EnquiryCreate(BaseModel):
    product_id: str = Field(..., min_length=1)
    subject: str = Field(..., min_length=1, max_length=300)
    suppliers: list[str] = Field(..., min_length=1)


@router.post("/api/enquiries")
@limiter.limit("20/minute")
async def create_enquiry(
    request: Request,
    body: EnquiryCreate,
    user_id: str = Depends(require_user),
):
    payload = {
        "user_id": user_id,
        "product_id": body.product_id,
        "subject": body.subject.strip(),
        # Strip and drop empties — guards against UI sending blank entries.
        "suppliers": [s.strip() for s in body.suppliers if s.strip()],
    }
    if not payload["suppliers"]:
        raise HTTPException(status_code=400, detail="no_suppliers_selected")

    rows = await supabase_post(request, "/enquiries", payload, service=True)
    if not rows:
        raise HTTPException(status_code=502, detail="insert_returned_empty")
    return rows[0] if isinstance(rows, list) else rows
