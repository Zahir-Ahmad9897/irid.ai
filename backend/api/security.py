"""Verification of short-lived JWTs issued by the Better Auth service."""

import os
import logging
import threading
import time
from functools import lru_cache

import jwt
from fastapi import HTTPException, Request, status
from jwt import PyJWKClient
from jwt.exceptions import PyJWKClientConnectionError, PyJWKClientError

logger = logging.getLogger(__name__)

_jwks_breaker_lock = threading.Lock()
_jwks_failures = 0
_jwks_open_until = 0.0
JWKS_BREAKER_THRESHOLD = 5
JWKS_BREAKER_COOLDOWN_SECONDS = 15.0


@lru_cache(maxsize=1)
def jwks_client() -> PyJWKClient:
    url = os.getenv("AUTH_JWKS_URL")
    if not url:
        raise RuntimeError("AUTH_JWKS_URL is required")
    # PyJWT uses urllib internally; this timeout bounds key refresh latency.
    return PyJWKClient(url, cache_keys=True, lifespan=3600, timeout=5)


def _signing_key(token: str):
    global _jwks_failures, _jwks_open_until
    now = time.monotonic()
    with _jwks_breaker_lock:
        if _jwks_open_until > now:
            logger.warning("authentication_dependency_unavailable reason=jwks_circuit_open")
            raise RuntimeError("JWKS dependency circuit is open")
    try:
        key = jwks_client().get_signing_key_from_jwt(token)
    except (PyJWKClientConnectionError, OSError, TimeoutError) as exc:
        with _jwks_breaker_lock:
            _jwks_failures += 1
            if _jwks_failures >= JWKS_BREAKER_THRESHOLD:
                _jwks_open_until = time.monotonic() + JWKS_BREAKER_COOLDOWN_SECONDS
        logger.warning(
            "authentication_dependency_unavailable reason=jwks_key_retrieval_failed error_type=%s",
            type(exc).__name__,
        )
        raise RuntimeError("JWKS key retrieval failed") from exc
    except (PyJWKClientError, ValueError):
        # Unknown key IDs and malformed JWT headers are caller-controlled token
        # failures. They must not trip the shared dependency circuit breaker.
        raise
    with _jwks_breaker_lock:
        _jwks_failures = 0
        _jwks_open_until = 0.0
    return key


def require_user(request: Request) -> dict:
    authorization = request.headers.get("Authorization", "")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    try:
        signing_key = _signing_key(token)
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
        from src.db import get_db, get_tenant_db
        if claims.get("role") == "super_admin":
            return claims
        if claims.get('account_type') != 'external_user' and not claims.get('organization_id'):
            raise HTTPException(status_code=403, detail='Organization context required.')
        # The signature has been validated before using a token's tenant. A
        # stale membership still fails the authoritative query below.
        scoped = get_tenant_db(claims.get('organization_id')) if claims.get('account_type') != 'external_user' else get_db()
        with scoped as conn:
            if claims.get("account_type") == "external_user":
                external = conn.execute(
                    "SELECT status FROM external_timetable_subscriptions WHERE user_id=%s",
                    (claims["sub"],),
                ).fetchone()
                if not external or external["status"] != "active":
                    raise HTTPException(status_code=403, detail="Timetable subscription is no longer active.")
                claims.update(modules=["timetable"], organization_role=None, department_ids=[])
                return claims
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
            if os.getenv('REQUIRE_ADMIN_MFA') == 'true' and {'owner','org_admin','department_admin'}.intersection(role.strip() for role in member['role'].split(',')):
                factor = conn.execute('SELECT "twoFactorEnabled" AS enabled FROM "user" WHERE id=%s', (claims['sub'],)).fetchone()
                if not factor or factor['enabled'] is not True:
                    raise HTTPException(status_code=403, detail='Two-factor enrollment is required for administrative access.')
        claims.update(organization_role=member["role"], modules=member["modules"] or [],
                      department_ids=member["departments"] or [])
        return claims
    except jwt.ExpiredSignatureError as exc:
        logger.info("jwt_verification_denied reason=expired")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session."
        ) from exc
    except jwt.InvalidIssuerError as exc:
        logger.error("jwt_verification_denied reason=issuer_mismatch")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session."
        ) from exc
    except jwt.InvalidAudienceError as exc:
        logger.warning("jwt_verification_denied reason=audience_mismatch")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session."
        ) from exc
    except jwt.PyJWTError as exc:
        logger.warning(
            "jwt_verification_denied reason=invalid_token error_type=%s",
            type(exc).__name__,
        )
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session.") from exc
    except KeyError as exc:
        logger.error("authentication_configuration_invalid missing_required_setting")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication service is temporarily unavailable.",
            headers={"Retry-After": "15"},
        ) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                            detail="Authentication service is temporarily unavailable.",
                            headers={"Retry-After": "15"}) from exc




def require_module(user: dict, module: str) -> None:
    """Fail closed unless the tenant token explicitly grants the module."""
    if user.get("role") == "super_admin":
        raise HTTPException(status_code=403, detail="Platform owners cannot access tenant biometric data.")
    if not user.get("organization_id") and not (user.get("account_type") == "external_user" and module == "timetable"):
        raise HTTPException(status_code=403, detail="Organization context required.")
    if module not in (user.get("modules") or []):
        raise HTTPException(status_code=403, detail=f"{module} module is not active.")


def require_role(user: dict, *allowed: str) -> None:
    roles = set((user.get("organization_role") or "").split(","))
    if user.get("role") == "super_admin" or not roles.intersection(allowed):
        raise HTTPException(status_code=403, detail="Operation is not permitted for your role.")


def require_admin(user: dict) -> None:
    require_role(user, "owner", "org_admin")
