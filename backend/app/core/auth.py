"""Supabase JWT verification.

Shared by every router that requires an authenticated caller. Lives in
``app.core`` so it has no dependency on the FastAPI app instance and can
be imported from any router without risk of circular imports.

Verification is local: the project's signing public keys come from Supabase's
JWKS endpoint (cached in-process by PyJWKClient), so each request is signature-
checked in microseconds with no Supabase round-trip on the hot path.
"""

from __future__ import annotations

import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient

from app.config import SUPABASE_URL

SUPABASE_ISSUER = f"{SUPABASE_URL}/auth/v1"
SUPABASE_JWKS_URL = f"{SUPABASE_ISSUER}/.well-known/jwks.json"

bearer_scheme = HTTPBearer(auto_error=True)

# JWKS cache is per-process (lru_cache under the hood); refreshes when an
# unknown `kid` appears, so Supabase key rotation is handled transparently.
_jwks_client = PyJWKClient(SUPABASE_JWKS_URL, cache_keys=True)


def require_user(
    request: Request,
    creds: HTTPAuthorizationCredentials = Depends(bearer_scheme),
) -> str:
    """FastAPI dependency: validate a Supabase access token and return the
    caller's user UUID. Raises 401 on missing / invalid / expired tokens.

    Also stashes the derived user_id on request.state so the rate-limiter's
    key function can scope authenticated endpoints per-user instead of per-IP."""
    token = creds.credentials
    try:
        signing_key = _jwks_client.get_signing_key_from_jwt(token).key
        claims = jwt.decode(
            token,
            signing_key,
            algorithms=["ES256"],
            audience="authenticated",
            issuer=SUPABASE_ISSUER,
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="token_expired")
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail=f"invalid_token: {exc}")
    except Exception as exc:
        # JWKS fetch errors, malformed header, etc.
        raise HTTPException(status_code=401, detail=f"auth_error: {exc}")

    user_id = claims.get("sub")
    if not isinstance(user_id, str) or not user_id:
        raise HTTPException(status_code=401, detail="malformed_token")
    request.state.user_id = user_id
    return user_id
