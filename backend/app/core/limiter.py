"""Rate limiter — shared by every router that needs ``@limiter.limit(...)``.

Lives in ``app.core`` so routers can import it without depending on the
FastAPI app instance. The exception handler and ``app.state.limiter``
assignment still happen in ``app.main`` (they need the FastAPI app).
"""

from __future__ import annotations

from fastapi import Request
from slowapi import Limiter
from slowapi.util import get_remote_address


def _rate_limit_key(request: Request) -> str:
    """Per-user when the request carries a valid JWT (set by require_user),
    per-IP otherwise. In-memory store: per-process, resets on restart, fine
    for a single instance. Move to Redis if you ever run >1 replica behind
    a load balancer (one config line)."""
    user_id = getattr(request.state, "user_id", None)
    if user_id:
        return f"user:{user_id}"
    return get_remote_address(request)


limiter = Limiter(key_func=_rate_limit_key)
