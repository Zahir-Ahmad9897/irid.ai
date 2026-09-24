"""Log listing, reports and deletion audit."""
from datetime import date as date_type

from api.core.errors import DomainError
from api.core.scope import department_scope
from api.repositories import logs as logs_repo


def list_logs(user, status, search, page, page_size, paginated):
    if page < 1 or page_size < 1 or page_size > 200:
        raise DomainError(400, "Page must be positive and page size must be between 1 and 200.")
    if status not in {None, "", "all", "known", "unknown"}:
        raise DomainError(400, "Invalid recognition status filter.")
    scope = department_scope(user)
    total, rows = logs_repo.search_logs(user["organization_id"], scope, status, search, page, page_size)
    if not paginated:
        return rows
    return {
        "items": rows, "page": page, "pageSize": page_size, "total": total,
        "totalPages": max(1, (total + page_size - 1) // page_size),
        "filters": {"status": status or "all", "search": search or ""},
    }


def recognition_report(user, date: str | None):
    try:
        report_date = date_type.fromisoformat(date) if date else None
    except ValueError:
        raise DomainError(422, "Date must use YYYY-MM-DD.") from None
    scope = department_scope(user)
    counts = logs_repo.recognition_counts(user["organization_id"], scope, report_date)
    return {"date": date, "total": counts["total"], "known": counts["known"], "unknown": counts["unknown"]}


def deletion_audit(user):
    return logs_repo.deletion_audit(user.get("organization_id"))
