"""Chat + retrofit history endpoints.

Require a valid Supabase JWT. ``user_id`` is derived from the token's ``sub``
claim, never from the URL, so callers can only ever read their own rows even
though we query with the service-role key.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request

from app.core.auth import require_user
from app.core.limiter import limiter
from app.core.supabase import supabase_get, supabase_rpc

router = APIRouter()


def _session_messages_params(user_id: str, session_id: str, conv_type: str) -> dict[str, str]:
    return {
        "select": "id,role,content,created_at",
        "user_id": f"eq.{user_id}",
        "session_id": f"eq.{session_id}",
        "type": f"eq.{conv_type}",
        "order": "created_at.asc,id.asc",
    }


@router.get("/api/chat/sessions")
@limiter.limit("200/minute")
async def get_chat_sessions(request: Request, user_id: str = Depends(require_user)):
    """One row per chat session for the authenticated caller, newest first."""
    return await supabase_rpc(
        request, "get_chat_sessions", {"p_user_id": user_id}, service=True
    )


@router.get("/api/chat/sessions/{session_id}")
@limiter.limit("200/minute")
async def get_chat_session_messages(
    request: Request,
    session_id: str,
    user_id: str = Depends(require_user),
    type: str = Query("chat", regex="^(chat|retrofit_chat)$"),
):
    """All chat-type messages for the caller's (session), ordered. ``type``
    selects between the regular chatbot (``chat``) and the retrofit follow-up
    bubble (``retrofit_chat``)."""
    return await supabase_get(
        request,
        "/chat_messages",
        params=_session_messages_params(user_id, session_id, type),
        service=True,
    )


@router.get("/api/retrofit/sessions")
@limiter.limit("200/minute")
async def get_retrofit_sessions(request: Request, user_id: str = Depends(require_user)):
    """One row per retrofit session for the authenticated caller, newest first."""
    return await supabase_rpc(
        request, "get_retrofit_sessions", {"p_user_id": user_id}, service=True
    )


@router.get("/api/retrofit/sessions/{session_id}")
@limiter.limit("200/minute")
async def get_retrofit_session_messages(
    request: Request,
    session_id: str,
    user_id: str = Depends(require_user),
):
    """All retrofit messages (type='retrofit') for the caller's (session).
    Each assistant row's ``content`` is a JSON string the frontend parses to
    render the comparison card."""
    return await supabase_get(
        request,
        "/chat_messages",
        params=_session_messages_params(user_id, session_id, "retrofit"),
        service=True,
    )
