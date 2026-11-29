"""FastAPI dependencies: auth guards and access to app-scoped resources."""
import logging
import ipaddress
import os

from fastapi import Depends, HTTPException, Request, status

from api.security import require_module, require_role, require_user
from src.rate_limit import BiometricRateLimiter, ConcurrencyLimitExceeded, RateLimitExceeded
from src.db import tenant_database_scope

logger = logging.getLogger(__name__)


async def tenant_database_context(user: dict = Depends(require_user)):
    # An async yield dependency propagates context to downstream sync handlers
    # and their worker threads, then resets it at the end of this request.
    if user.get('organization_id') and user.get('role') != 'super_admin':
        with tenant_database_scope(user['organization_id']):
            yield
    else:
        yield  # downstream role guard denies access; no tenant scope is granted
_biometric_rate_limiter = BiometricRateLimiter()


def _client_ip(request: Request) -> str:
    candidate = request.client.host if request.client else "unknown"
    if os.getenv("TRUST_PROXY_HEADERS", "false").lower() == "true":
        candidate = request.headers.get("X-Real-IP", candidate)
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return "unknown"


def _log_rate_limit_denial(user: dict, endpoint: str, exc: Exception) -> None:
    """Log selected identifiers only; never serialize the request or claims."""
    logger.warning(
        "biometric_rate_limit_denied tenant=%s user=%s endpoint=%s scope=%s retry_after=%s",
        user.get("organization_id"), user.get("sub"), endpoint,
        getattr(exc, "scope", "tenant_concurrency"), getattr(exc, "retry_after", 1),
    )


async def require_security_user(user: dict = Depends(require_user)) -> dict:
    require_module(user, "security")
    return user


async def require_enrollment_user(user: dict = Depends(require_user)) -> dict:
    if user.get("role") == "super_admin" or not user.get("organization_id"):
        raise HTTPException(status_code=403, detail="Tenant enrollment access required.")
    if not ({"security", "attendance_beta"} & set(user.get("modules") or [])):
        raise HTTPException(status_code=403, detail="No active module permits identity enrollment.")
    require_role(user, "owner", "org_admin", "department_admin")
    return user


async def require_attendance_user(user: dict = Depends(require_user)) -> dict:
    require_module(user, "attendance_beta")
    return user


async def require_recognition_user(user: dict = Depends(require_security_user)) -> dict:
    """Admin-side (non-teacher) recognition endpoints."""
    require_role(user, "owner", "org_admin", "department_admin")
    return user


def ensure_org_admin(user: dict) -> None:
    if user.get("organization_role") not in {"owner", "org_admin"}:
        raise HTTPException(status_code=403, detail="Organization-admin access required.")


def ensure_department_admin(user: dict) -> None:
    if user.get("organization_role") != "department_admin":
        raise HTTPException(status_code=403, detail="Department-admin access required.")


def get_recognizer(request: Request):
    return request.app.state.recognizer


def get_capacity(request: Request):
    return request.app.state.inference_capacity


def biometric_limit(policy_name: str):
    """Enforce shared quotas after authentication but before image decoding/inference."""
    def dependency(request: Request, user: dict = Depends(require_user)):
        client_ip = _client_ip(request)
        try:
            permit = _biometric_rate_limiter.check(policy_name, user, client_ip)
        except (RateLimitExceeded, ConcurrencyLimitExceeded) as exc:
            _log_rate_limit_denial(user, request.url.path, exc)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Biometric request quota exceeded. Try again later.",
                headers={"Retry-After": str(exc.retry_after)},
            ) from exc
        try:
            yield permit
        finally:
            permit.release()
    return dependency


limit_recognition = biometric_limit("recognize")
limit_recognition_base64 = biometric_limit("recognize_base64")
limit_enrollment = biometric_limit("enroll")
limit_attendance_recognition = biometric_limit("attendance")
limit_identity_deletion = biometric_limit("identity_delete")
