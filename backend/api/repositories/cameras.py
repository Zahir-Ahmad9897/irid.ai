"""SQL for cameras."""
from src.db import get_db


def get_enabled_camera(camera_id, organization_id):
    with get_db() as conn:
        return conn.execute(
            """SELECT name,department_id,purpose,source_type FROM cameras WHERE id=%s AND organization_id=%s
               AND purpose IN ('entrance','interior','exit','attendance') AND enabled AND archived_at IS NULL""",
            (camera_id, organization_id),
        ).fetchone()
