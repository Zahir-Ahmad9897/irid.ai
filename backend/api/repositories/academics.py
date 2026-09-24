"""SQL for semesters and course offerings."""
from src.db import get_db


def get_active_semester(semester_id, organization_id, department_id):
    with get_db() as conn:
        return conn.execute(
            "SELECT id FROM academic_semesters WHERE id=%s AND organization_id=%s "
            "AND department_id=%s AND archived_at IS NULL",
            (semester_id, organization_id, department_id),
        ).fetchone()


def list_valid_offering_ids(organization_id, department_id, semester_id, offering_ids):
    with get_db() as conn:
        return conn.execute(
            "SELECT id::text AS id FROM course_offerings WHERE organization_id=%s AND department_id=%s "
            "AND semester_id=%s AND id=ANY(%s::uuid[]) AND archived_at IS NULL",
            (organization_id, department_id, semester_id, offering_ids or []),
        ).fetchall()
