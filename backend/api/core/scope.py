"""Tenant/department scoping helpers shared by services."""
from api.core.errors import DomainError


def department_scope(user: dict) -> list[str] | None:
    """None = whole organization. List = restricted to these departments."""
    if user.get("organization_role") != "department_admin":
        return None
    ids = user.get("department_ids") or []
    if not ids:
        raise DomainError(403, "Department assignment required.")
    return ids
