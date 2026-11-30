"""SQL for attendance sessions and records."""
from src.db import get_db


def get_roster_person_ids(session_id) -> list[str]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT student_id FROM attendance_records WHERE session_id=%s", (session_id,)
        ).fetchall()
    return [str(row["student_id"]) for row in rows]


def mark_live_match(session_id, organization_id, person_id, similarity, seen_at=None):
    """Returns None if the session is not active (or `seen_at` is outside it),
    else True/False = a record was updated.

    `seen_at` is the capture time of edge evidence (FR-ATTEND-EDGE-002); the
    browser path omits it and the database clock is used.
    """
    params = {"session": session_id, "org": organization_id, "person": person_id,
              "similarity": similarity, "seen": seen_at}
    with get_db() as conn:
        # Serialize with end/review/finalize operations on this row.
        active = conn.execute(
            """SELECT id FROM class_sessions WHERE id=%(session)s AND organization_id=%(org)s
                  AND state='active' AND actual_end>NOW()
                  AND actual_start<=COALESCE(%(seen)s::timestamptz,NOW())
                  AND actual_end>COALESCE(%(seen)s::timestamptz,NOW())
                  FOR UPDATE""",
            params,
        ).fetchone()
        if not active:
            return None
        updated = conn.execute(
            """UPDATE attendance_records ar
                  SET evidence_status='live_match',
                      first_seen_at=LEAST(COALESCE(first_seen_at,COALESCE(%(seen)s::timestamptz,NOW())),
                                          COALESCE(%(seen)s::timestamptz,NOW())),
                      last_seen_at=GREATEST(COALESCE(last_seen_at,COALESCE(%(seen)s::timestamptz,NOW())),
                                            COALESCE(%(seen)s::timestamptz,NOW())),
                      best_similarity=GREATEST(COALESCE(best_similarity,-1),%(similarity)s),updated_at=NOW()
                 FROM biometric_identity_records b
                WHERE ar.session_id=%(session)s AND b.organization_id=%(org)s AND b.person_id=%(person)s
                  AND b.person_id=ar.student_id AND b.archived_at IS NULL
                  AND b.enrollment_state='active' AND ar.status='unresolved'
                RETURNING ar.student_id""",
            params,
        ).fetchone()
    return bool(updated)


def get_teacher_active_session(session_id, organization_id, user_id):
    with get_db() as conn:
        # Ownership first; the caller distinguishes "not yours" from "ended".
        return conn.execute(
            """SELECT cs.camera_id::text AS camera_id,
                      (cs.state='active' AND cs.actual_end>NOW()) AS is_live
                 FROM class_sessions cs JOIN teachers t ON t.id=cs.teacher_id
                WHERE cs.id=%s AND cs.organization_id=%s AND t.user_id=%s""",
            (session_id, organization_id, user_id),
        ).fetchone()
