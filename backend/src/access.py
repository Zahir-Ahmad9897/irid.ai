"""Tenant authorization seam for organization-scoped backend modules."""

from dataclasses import dataclass
import json
from typing import Optional

from fastapi import HTTPException, status

from src.db import get_db


STATIC_PERMISSIONS = {
    "owner": {"organization:manage", "departments:manage", "department_admins:manage", "faculty:manage", "students:manage", "biometrics:enroll", "biometrics:delete", "recognition:execute", "logs:read", "audit:read", "cameras:manage", "visitors:read", "custom_fields:manage"},
    "org_admin": {"organization:manage", "departments:manage", "department_admins:manage", "faculty:manage", "students:manage", "biometrics:enroll", "biometrics:delete", "recognition:execute", "logs:read", "audit:read", "cameras:manage", "visitors:read", "custom_fields:manage"},
    "department_admin": {"students:manage", "faculty:manage", "courses:manage", "timetable:manage", "biometrics:enroll", "recognition:execute", "custom_fields:manage"},
    "teacher": {"attendance:teach", "students:read"},
    "log_viewer": {"logs:read"},
}


@dataclass(frozen=True)
class AccessContext:
    user_id: str
    organization_id: str
    member_id: str
    roles: frozenset[str]
    permissions: frozenset[str]
    department_ids: frozenset[str]

    def require_department(self, department_id: Optional[str]) -> None:
        if self.roles.intersection({"owner", "org_admin"}):
            return
        if not department_id or department_id not in self.department_ids:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Department access denied.")


def _dynamic_permissions(conn, organization_id: str, roles: set[str]) -> set[str]:
    if not roles:
        return set()
    rows = conn.execute(
        'SELECT role, permission FROM "organizationRole" WHERE "organizationId" = %s AND role = ANY(%s)',
        (organization_id, list(roles)),
    ).fetchall()
    granted = set()
    resource_map = {
        "department": "departments:manage", "departmentAdmin": "department_admins:manage",
        "faculty": "faculty:manage", "student": "students:manage",
        "securityLog": "logs:read", "customField": "custom_fields:manage",
    }
    for row in rows:
        try:
            permission = json.loads(row["permission"] or "{}")
        except (TypeError, json.JSONDecodeError):
            continue
        for resource, actions in permission.items():
            if actions and resource in resource_map:
                granted.add(resource_map[resource])
        biometric = permission.get("biometric", [])
        granted.update(f"biometrics:{action}" for action in biometric if action in {"enroll", "delete"})
        if "recognize" in biometric:
            granted.add("recognition:execute")
    return granted


def authorize(user: dict, organization_id: str, permission: str, department_id: str | None = None) -> AccessContext:
    user_id = user.get("sub")
    if not user_id or not organization_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Organization context is required.")
    if user.get("role") == "super_admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Platform administrators cannot access tenant operational data.")
    with get_db() as conn:
        member = conn.execute(
            'SELECT id, role FROM member WHERE "userId" = %s AND "organizationId" = %s',
            (user_id, organization_id),
        ).fetchone()
        if not member:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Organization access denied.")
        roles = {value.strip() for value in member["role"].split(",") if value.strip()}
        permissions = set().union(*(STATIC_PERMISSIONS.get(role, set()) for role in roles))
        permissions.update(_dynamic_permissions(conn, organization_id, roles))
        assignments = conn.execute(
            "SELECT department_id::text AS department_id FROM department_admin_assignments WHERE member_id = %s",
            (member["id"],),
        ).fetchall()
    context = AccessContext(user_id, organization_id, member["id"], frozenset(roles), frozenset(permissions), frozenset(row["department_id"] for row in assignments))
    if permission not in context.permissions:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permission denied.")
    context.require_department(department_id)
    return context
