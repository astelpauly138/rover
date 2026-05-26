"""Health — hosting platforms ping this to know we're alive and serving.

Public on purpose: no auth, no DB, no upstream dependency. If the process
can answer this, it's healthy enough to receive traffic. No rate limit so
platform liveness probes never get throttled.
"""

from __future__ import annotations

from fastapi import APIRouter

router = APIRouter()


@router.get("/health")
async def health():
    return {"status": "ok"}
