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


def require_user(request: Request) -> dict:
    if os.getenv("AUTH_DISABLED", "false").lower() == "true":
        if os.getenv("ENVIRONMENT", "development") == "production":
            raise RuntimeError("AUTH_DISABLED cannot be used in production")
        return {
            "sub": "local-development",
            "name": "Local developer",
            "role": "user",
            "organization_role": "owner",
            "organization_id": "00000000-0000-0000-0000-000000000000",
            "modules": ["security", "attendance_beta"],
            "department_ids": []
        }

    authorization = request.headers.get("Authorization", "")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    try:
        signing_key = jwks_client().get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["EdDSA", "ES256"],
            issuer=os.environ["AUTH_ISSUER"],
            audience=os.getenv("AUTH_AUDIENCE", "iridai-api"),
            options={"require": ["exp", "iat", "sub"]},
        )
        # Revalidate membership and entitlements on every API request. JWT claims
        # cannot prolong access after a membership or subscription is revoked.
        from src.db import get_db
        if claims.get("role") == "super_admin":
            return claims
        with get_db() as conn:
            member = conn.execute(
                'SELECT m.id, m.role, '
                'ARRAY(SELECT module_key FROM organization_entitlements WHERE organization_id=%s AND status=\'active\' AND starts_at<=NOW() AND (ends_at IS NULL OR ends_at>NOW())) as modules, '
                'ARRAY(SELECT department_id::text FROM department_admin_assignments WHERE member_id=m.id) as departments '
                'FROM member m '
                'JOIN "user" u ON u.id=m."userId" '
                'JOIN organization o ON o.id=m."organizationId" AND o.lifecycle_status=\'active\' '
                'WHERE m."userId"=%s AND m."organizationId"=%s AND COALESCE(u.banned,false)=false',
                (claims.get("organization_id"), claims["sub"], claims.get("organization_id")),
            ).fetchone()
            if not member:
                raise HTTPException(status_code=403, detail="Organization membership is no longer active.")
        claims.update(organization_role=member["role"], modules=member["modules"] or [],
                      department_ids=member["departments"] or [])
        return claims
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


def require_role(user: dict, *allowed: str) -> None:
    roles = set((user.get("organization_role") or "").split(","))
    if user.get("role") == "super_admin" or not roles.intersection(allowed):
        raise HTTPException(status_code=403, detail="Operation is not permitted for your role.")


def require_admin(user: dict) -> None:
    require_role(user, "owner", "org_admin")
