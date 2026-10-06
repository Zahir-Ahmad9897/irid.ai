"""SQL for recognition logs, reports and deletion audit."""
from datetime import date, timedelta

from api.audit_queries import deletion_audit_query
from src.db import get_db, get_tenant_db


def search_logs(organization_id, department_ids, status, search, page, page_size):
    where = ["organization_id = %s"]
    params: list[object] = [organization_id]
    if department_ids is not None:
        where.append("department_id = ANY(%s::uuid[])")
        params.append(department_ids)
    if status and status != "all":
        where.append("status = %s")
        params.append(status)
    if search:
        escaped = search.strip()[:100].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        where.append("name ILIKE %s")
        params.append(f"%{escaped}%")
    clause = " AND ".join(where)
    with get_db() as conn:
        total = conn.execute(f"SELECT COUNT(*)::int AS count FROM system_logs WHERE {clause}", params).fetchone()["count"]
        rows = conn.execute(
            f"SELECT * FROM system_logs WHERE {clause} ORDER BY timestamp DESC LIMIT %s OFFSET %s",
            [*params, page_size, (page - 1) * page_size],
        ).fetchall()
    return total, rows


def recognition_counts(organization_id, department_ids, report_date: date | None):
    query = """SELECT COUNT(*) AS total,
                      COUNT(*) FILTER (WHERE status='known') AS known,
                      COUNT(*) FILTER (WHERE status='unknown') AS unknown
                 FROM system_logs WHERE organization_id=%s"""
    params: list[object] = [organization_id]
    if department_ids is not None:
        query += " AND department_id = ANY(%s::uuid[])"
        params.append(department_ids)
    if report_date:
        query += " AND timestamp >= %s AND timestamp < %s"
        params.extend([report_date, report_date + timedelta(days=1)])
    with get_db() as conn:
        return conn.execute(query, params).fetchone()


def deletion_audit(organization_id):
    query, params = deletion_audit_query(organization_id)
    with get_tenant_db(organization_id) as conn:
        return conn.execute(query, params).fetchall()
