"""FastAPI dependencies: auth guards and access to app-scoped resources."""
from fastapi import Depends, HTTPException, Request

from api.security import require_module, require_role, require_user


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
