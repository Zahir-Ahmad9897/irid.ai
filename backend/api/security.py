"""Verification of short-lived JWTs issued by the Better Auth service."""

import os
from functools import lru_cache

import jwt
from fastapi import HTTPException, Request, status
from jwt import PyJWKClient


@lru_cache(maxsize=1)
def jwks_client() -> PyJWKClient:
    url = os.getenv("AUTH_JWKS_URL")
    if not url:
        raise RuntimeError("AUTH_JWKS_URL is required")
    return PyJWKClient(url, cache_keys=True, lifespan=3600)


async def require_user(request: Request) -> dict:
    if os.getenv("AUTH_DISABLED", "false").lower() == "true":
        if os.getenv("ENVIRONMENT", "development") == "production":
            raise RuntimeError("AUTH_DISABLED cannot be used in production")
        return {"sub": "local-development", "name": "Local developer", "role": "admin"}

    authorization = request.headers.get("Authorization", "")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    try:
        signing_key = jwks_client().get_signing_key_from_jwt(token)
        return jwt.decode(
            token,
            signing_key.key,
            algorithms=["EdDSA", "ES256"],
            issuer=os.environ["AUTH_ISSUER"],
            audience=os.getenv("AUTH_AUDIENCE", "iridai-api"),
            options={"require": ["exp", "iat", "sub"]},
        )
    except (jwt.PyJWTError, KeyError) as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session.") from exc




def require_module(user: dict, module: str) -> None:
    """Fail closed unless the tenant token explicitly grants the module."""
    if user.get("role") == "super_admin":
        raise HTTPException(status_code=403, detail="Platform owners cannot access tenant biometric data.")
    if not user.get("organization_id"):
        raise HTTPException(status_code=403, detail="Organization context required.")
    if module not in (user.get("modules") or []):
        raise HTTPException(status_code=403, detail=f"{module} module is not active.")
