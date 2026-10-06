"""SQL for departments. No permission logic here."""
from src.db import get_db


def get_active_department(department_id, organization_id):
    with get_db() as conn:
        return conn.execute(
            "SELECT id FROM departments WHERE id=%s AND organization_id=%s AND archived_at IS NULL",
            (department_id, organization_id),
        ).fetchone()
