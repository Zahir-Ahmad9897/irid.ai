"""SQL for edge devices, camera policies and recognition events.

Parameterized SQL only. Device authentication runs before any tenant is known,
so the caller wraps `get_device_for_auth` in `control_database_scope()`; every
other function runs inside the device's or user's tenant scope (RLS).
"""
from __future__ import annotations

import json

from src.db import get_db

EVENT_COLUMNS = """e.id::text AS event_id, e.revision, e.camera_id::text AS camera_id, c.name AS camera_name,
    c.purpose AS camera_purpose, e.department_id::text AS department_id, e.track_id, e.outcome,
    e.person_id::text AS person_id, e.display_name, e.temp_id, e.similarity, e.margin, e.liveness,
    e.night_mode, e.alert, e.attendance_marked, e.review_state, e.review_note, e.reviewed_at,
    e.captured_at, e.decided_at"""


def get_device_for_auth(device_id: str):
    with get_db() as conn:
        return conn.execute(
            """SELECT d.id::text AS id, d.organization_id, d.camera_id::text AS camera_id, d.secret_hash,
                      d.enabled AND c.enabled AND c.archived_at IS NULL AS active,
                      c.purpose, c.department_id::text AS department_id, c.name AS camera_name
                 FROM edge_devices d JOIN cameras c ON c.id=d.camera_id
                WHERE d.id=%s""",
            (device_id,),
        ).fetchone()


def claim_message(message_id: str, organization_id: str, device_id: str) -> bool:
    """True the first time a message id is seen; False for a redelivery."""
    with get_db() as conn:
        row = conn.execute(
            """INSERT INTO edge_messages (message_id, organization_id, device_id) VALUES (%s,%s,%s)
               ON CONFLICT (message_id) DO NOTHING RETURNING message_id""",
            (message_id, organization_id, device_id),
        ).fetchone()
    return row is not None


def release_message(message_id: str, organization_id: str) -> None:
    """Undo a claim whose processing failed, so the edge's retry is processed (no silent loss)."""
    with get_db() as conn:
        conn.execute("DELETE FROM edge_messages WHERE message_id=%s AND organization_id=%s",
                     (message_id, organization_id))


def get_camera_policy(camera_id: str, organization_id: str):
    with get_db() as conn:
        return conn.execute(
            """SELECT t_high, t_low, margin, night_t_high, night_t_low, night_margin, restricted,
                      alert_start, alert_end, shadow_mode
                 FROM edge_camera_policies WHERE camera_id=%s AND organization_id=%s""",
            (camera_id, organization_id),
        ).fetchone()


def find_active_session(camera_id: str, organization_id: str, captured_at) -> str | None:
    """The class that was running on this camera when the crop was captured.

    FR-ATTEND-EDGE-002: a buffered crop delivered late belongs to the class of
    its capture time, never to whichever class happens to be active at delivery.
    """
    with get_db() as conn:
        row = conn.execute(
            """SELECT id::text AS id FROM class_sessions
                WHERE camera_id=%s AND organization_id=%s AND state='active' AND actual_end>NOW()
                  AND actual_start<=%s AND actual_end>%s
                ORDER BY actual_start DESC LIMIT 1""",
            (camera_id, organization_id, captured_at, captured_at),
        ).fetchone()
    return row["id"] if row else None


def upsert_event(event: dict, notify_payload: str | None = None) -> None:
    """Persist a revision and, in the same transaction, announce it to every backend process."""
    with get_db() as conn:
        conn.execute(
            """INSERT INTO recognition_events (id, organization_id, camera_id, department_id, track_id, revision,
                   outcome, person_id, display_name, temp_id, similarity, margin, embedding_quality, liveness,
                   night_mode, alert, attendance_session_id, attendance_marked, review_state, captured_at,
                   candidate_person_id)
               VALUES (%(event_id)s, %(organization_id)s, %(camera_id)s, %(department_id)s, %(track_id)s,
                   %(revision)s, %(outcome)s, %(person_id)s, %(display_name)s, %(temp_id)s, %(similarity)s,
                   %(margin)s, %(embedding_quality)s, %(liveness)s, %(night_mode)s, %(alert)s,
                   %(attendance_session_id)s, %(attendance_marked)s, %(review_state)s, %(captured_at)s,
                   %(candidate_person_id)s)
               ON CONFLICT (id) DO UPDATE SET revision=EXCLUDED.revision, outcome=EXCLUDED.outcome,
                   person_id=EXCLUDED.person_id, display_name=EXCLUDED.display_name, temp_id=EXCLUDED.temp_id,
                   similarity=EXCLUDED.similarity, margin=EXCLUDED.margin,
                   embedding_quality=EXCLUDED.embedding_quality, liveness=EXCLUDED.liveness,
                   candidate_person_id=EXCLUDED.candidate_person_id,
                   alert=recognition_events.alert OR EXCLUDED.alert,
                   attendance_session_id=COALESCE(EXCLUDED.attendance_session_id, recognition_events.attendance_session_id),
                   attendance_marked=recognition_events.attendance_marked OR EXCLUDED.attendance_marked,
                   review_state=CASE WHEN recognition_events.review_state IN ('none','pending')
                                     THEN EXCLUDED.review_state ELSE recognition_events.review_state END,
                   decided_at=NOW()
               WHERE recognition_events.organization_id=EXCLUDED.organization_id""",
            event,
        )
        if notify_payload is not None:
            conn.execute("SELECT pg_notify('ssms_edge_events', %s)", (notify_payload,))


def record_heartbeat(device_id: str, organization_id: str, camera_id: str, health: dict) -> None:
    with get_db() as conn:
        conn.execute(
            "UPDATE edge_devices SET last_seen_at=NOW(), health=%s::jsonb, updated_at=NOW() "
            "WHERE id=%s AND organization_id=%s",
            (json.dumps(health), device_id, organization_id),
        )
        conn.execute(
            "UPDATE cameras SET adapter_state='ready', updated_at=NOW() WHERE id=%s AND organization_id=%s "
            "AND adapter_state<>'ready'",
            (camera_id, organization_id),
        )


# ---- administration -------------------------------------------------------

def get_camera(camera_id: str, organization_id: str):
    with get_db() as conn:
        return conn.execute(
            """SELECT id::text AS id, name, purpose, source_type, department_id::text AS department_id, enabled
                 FROM cameras WHERE id=%s AND organization_id=%s AND archived_at IS NULL""",
            (camera_id, organization_id),
        ).fetchone()


def create_device(*, device_id, organization_id, camera_id, name, secret_hash, actor) -> bool:
    """False when the camera already has an active device."""
    with get_db() as conn:
        exists = conn.execute(
            "SELECT 1 FROM edge_devices WHERE camera_id=%s AND organization_id=%s AND enabled FOR UPDATE",
            (camera_id, organization_id),
        ).fetchone()
        if exists:
            return False
        conn.execute(
            """INSERT INTO edge_devices (id, organization_id, camera_id, name, secret_hash, created_by_user_id)
               VALUES (%s,%s,%s,%s,%s,%s)""",
            (device_id, organization_id, camera_id, name, secret_hash, actor),
        )
        # The camera is now driven by an SSMS edge node, not a browser.
        conn.execute(
            """UPDATE cameras SET source_type='sdk', sdk_provider='ssms-edge', device_identifier=%s,
                      adapter_state='configured', updated_at=NOW()
                WHERE id=%s AND organization_id=%s""",
            (device_id, camera_id, organization_id),
        )
        conn.execute(
            "INSERT INTO edge_camera_policies (camera_id, organization_id, updated_by_user_id) VALUES (%s,%s,%s) "
            "ON CONFLICT (camera_id) DO NOTHING",
            (camera_id, organization_id, actor),
        )
    return True


def list_devices(organization_id: str, department_ids: list[str] | None):
    with get_db() as conn:
        return conn.execute(
            """SELECT d.id::text AS id, d.name, d.camera_id::text AS camera_id, c.name AS camera_name,
                      c.purpose AS camera_purpose, c.department_id::text AS department_id, d.enabled,
                      d.revoked_at, d.last_seen_at, d.health, d.created_at,
                      (d.enabled AND d.last_seen_at > NOW() - INTERVAL '30 seconds') AS online,
                      p.t_high, p.t_low, p.margin, p.night_t_high, p.night_t_low, p.night_margin,
                      p.restricted, p.alert_start, p.alert_end, p.shadow_mode
                 FROM edge_devices d JOIN cameras c ON c.id=d.camera_id
                 LEFT JOIN edge_camera_policies p ON p.camera_id=d.camera_id
                WHERE d.organization_id=%s AND (%s::uuid[] IS NULL OR c.department_id=ANY(%s::uuid[]))
                ORDER BY d.enabled DESC, c.name""",
            (organization_id, department_ids, department_ids),
        ).fetchall()


def revoke_device(device_id: str, organization_id: str, department_ids: list[str] | None):
    with get_db() as conn:
        return conn.execute(
            """UPDATE edge_devices d SET enabled=FALSE, revoked_at=NOW(), updated_at=NOW()
                 FROM cameras c
                WHERE d.id=%s AND d.organization_id=%s AND c.id=d.camera_id AND d.enabled
                  AND (%s::uuid[] IS NULL OR c.department_id=ANY(%s::uuid[]))
                RETURNING d.camera_id::text AS camera_id""",
            (device_id, organization_id, department_ids, department_ids),
        ).fetchone()


def upsert_policy(camera_id: str, organization_id: str, policy: dict, actor: str) -> None:
    with get_db() as conn:
        conn.execute(
            """INSERT INTO edge_camera_policies (camera_id, organization_id, t_high, t_low, margin, night_t_high,
                   night_t_low, night_margin, restricted, alert_start, alert_end, shadow_mode, updated_by_user_id)
               VALUES (%(camera_id)s, %(organization_id)s, %(t_high)s, %(t_low)s, %(margin)s, %(night_t_high)s,
                   %(night_t_low)s, %(night_margin)s, %(restricted)s, %(alert_start)s, %(alert_end)s,
                   %(shadow_mode)s, %(actor)s)
               ON CONFLICT (camera_id) DO UPDATE SET t_high=EXCLUDED.t_high, t_low=EXCLUDED.t_low,
                   margin=EXCLUDED.margin, night_t_high=EXCLUDED.night_t_high, night_t_low=EXCLUDED.night_t_low,
                   night_margin=EXCLUDED.night_margin, restricted=EXCLUDED.restricted,
                   alert_start=EXCLUDED.alert_start, alert_end=EXCLUDED.alert_end,
                   shadow_mode=EXCLUDED.shadow_mode, updated_by_user_id=EXCLUDED.updated_by_user_id,
                   updated_at=NOW()""",
            {**policy, "camera_id": camera_id, "organization_id": organization_id, "actor": actor},
        )


def list_events(organization_id: str, department_ids: list[str] | None, *, camera_id=None, outcome=None,
                review_pending=False, before=None, limit=50):
    with get_db() as conn:
        return conn.execute(
            f"""SELECT {EVENT_COLUMNS}
                  FROM recognition_events e LEFT JOIN cameras c ON c.id=e.camera_id
                 WHERE e.organization_id=%(org)s
                   AND (%(depts)s::uuid[] IS NULL OR e.department_id=ANY(%(depts)s::uuid[]))
                   AND (%(camera)s::uuid IS NULL OR e.camera_id=%(camera)s::uuid)
                   AND (%(outcome)s::text IS NULL OR e.outcome=%(outcome)s::text)
                   AND (NOT %(pending)s OR e.review_state='pending')
                   AND (%(before)s::timestamptz IS NULL OR e.decided_at<%(before)s::timestamptz)
                 ORDER BY e.decided_at DESC LIMIT %(limit)s""",
            {"org": organization_id, "depts": department_ids, "camera": camera_id, "outcome": outcome,
             "pending": review_pending, "before": before, "limit": limit},
        ).fetchall()


def review_event(event_id: str, organization_id: str, department_ids: list[str] | None, *, state: str,
                 person_id: str | None, display_name: str | None, note: str | None, actor: str):
    with get_db() as conn:
        return conn.execute(
            f"""UPDATE recognition_events e SET review_state=%(state)s, reviewed_by_user_id=%(actor)s,
                       reviewed_at=NOW(), review_note=%(note)s,
                       person_id=CASE WHEN %(state)s='reassigned' THEN %(person)s::uuid ELSE e.person_id END,
                       display_name=CASE WHEN %(state)s='reassigned' THEN %(name)s ELSE e.display_name END
                  FROM cameras c
                 WHERE e.id=%(event)s AND e.organization_id=%(org)s AND e.review_state='pending'
                   AND c.id=e.camera_id
                   AND (%(depts)s::uuid[] IS NULL OR e.department_id=ANY(%(depts)s::uuid[]))
             RETURNING {EVENT_COLUMNS}""",
            {"state": state, "actor": actor, "note": note, "person": person_id, "name": display_name,
             "event": event_id, "org": organization_id, "depts": department_ids},
        ).fetchone()


def get_identity_name(person_id: str, organization_id: str) -> str | None:
    with get_db() as conn:
        row = conn.execute(
            """SELECT display_name FROM biometric_identity_records
                WHERE person_id=%s AND organization_id=%s AND archived_at IS NULL
                ORDER BY enrolled_at DESC LIMIT 1""",
            (person_id, organization_id),
        ).fetchone()
    return row["display_name"] if row else None
