"""PostgreSQL admission, fenced worker leases and owner-scoped results."""
import logging
import os
import threading
import uuid
from contextlib import contextmanager

import psycopg
from fastapi import HTTPException
from psycopg.types.json import Jsonb


def database_url():
    return os.getenv("TIMETABLE_JOB_DATABASE_URL") or os.getenv("DATABASE_URL")


@contextmanager
def connection():
    try:
        with psycopg.connect(database_url(), connect_timeout=3) as db:
            yield db
    except psycopg.Error as exc:
        raise HTTPException(503, "Timetable storage is unavailable. Check the database and migrations.") from exc


def submit(owner, key, payload, capacity, retention, max_retained):
    if not owner:
        raise HTTPException(403, "Timetable jobs require an authenticated owner.")
    if key is not None and not 1 <= len(key) <= 128:
        raise HTTPException(400, "Invalid generation request key.")
    with connection() as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtext('timetable-job-admission'))")
        db.execute("""DELETE FROM timetable_generation_jobs WHERE id IN (
           SELECT id FROM (SELECT id, updated_at, row_number() OVER (ORDER BY updated_at DESC) AS n
             FROM timetable_generation_jobs WHERE result->>'status' IN ('completed','failed')) finished
           WHERE updated_at < now() - %s * interval '1 second' OR n > %s)""", (retention, max_retained))
        if key:
            prior = db.execute("SELECT id, payload = %s FROM timetable_generation_jobs WHERE owner_key=%s AND request_key=%s",
                               (Jsonb(payload), owner, key)).fetchone()
            if prior:
                if not prior[1]:
                    raise HTTPException(409, "This generation key was already used for different input.")
                return str(prior[0])
        total, own = db.execute("""SELECT count(*), count(*) FILTER (WHERE owner_key=%s)
            FROM timetable_generation_jobs WHERE result->>'status' IN ('queued','running')""", (owner,)).fetchone()
        if own or total >= capacity:
            raise HTTPException(429, "Generation already running for your account or the solver is busy.", headers={"Retry-After": "10"})
        identifier = uuid.uuid4()
        db.execute("INSERT INTO timetable_generation_jobs(id,owner_key,request_key,payload) VALUES(%s,%s,%s,%s)",
                   (identifier, owner, key, Jsonb(payload)))
        return str(identifier)


def read(identifier, owner):
    try:
        job_id = uuid.UUID(identifier)
    except ValueError:
        return None
    with connection() as db:
        row = db.execute("SELECT result FROM timetable_generation_jobs WHERE id=%s AND owner_key=%s",
                         (job_id, owner)).fetchone()
        return dict(row[0], job_id=identifier) if row else None


STOPPED_MESSAGE = "Timetable generation was stopped before it finished. No timetable was produced."


def cancel(identifier, owner):
    """Owner-scoped stop. Queued jobs stop at once; running jobs are flagged and
    the worker that holds the lease ends them at its next cooperative check."""
    try:
        job_id = uuid.UUID(identifier)
    except ValueError:
        return None
    with connection() as db:
        row = db.execute("""UPDATE timetable_generation_jobs SET updated_at=now(),
            result = CASE WHEN result->>'status'='queued'
              THEN jsonb_build_object('status','failed','stopped',true,'error',%s::text)
              ELSE result || '{"cancel_requested":true}'::jsonb END
            WHERE id=%s AND owner_key=%s AND result->>'status' IN ('queued','running')
            RETURNING result""", (STOPPED_MESSAGE, job_id, owner)).fetchone()
        if row:
            return dict(row[0], job_id=identifier)
    return read(identifier, owner)


def cancel_requested(identifier):
    with connection() as db:
        row = db.execute("SELECT result->>'cancel_requested' FROM timetable_generation_jobs WHERE id=%s",
                         (uuid.UUID(identifier),)).fetchone()
        return bool(row and row[0] == "true")


def claim(seconds):
    with connection() as db:
        db.execute("""UPDATE timetable_generation_jobs SET result='{"status":"failed","error":"Worker interrupted repeatedly. Generate again."}',
            updated_at=now(), lease=NULL WHERE result->>'status'='running' AND lease_until < now() AND deliveries >= 3""")
        row = db.execute("""SELECT id,payload FROM timetable_generation_jobs
            WHERE result->>'status'='queued' OR (result->>'status'='running' AND lease_until < now())
            ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1""").fetchone()
        if not row:
            return None
        token = uuid.uuid4()
        db.execute("""UPDATE timetable_generation_jobs SET lease=%s,lease_until=now()+%s*interval '1 second',
            deliveries=deliveries+1,updated_at=now(),result='{"status":"running"}' WHERE id=%s""", (token, seconds, row[0]))
        return str(row[0]), row[1], token


def update(identifier, token, seconds, fields):
    with connection() as db:
        cursor = db.execute("""UPDATE timetable_generation_jobs SET result=result || %s,
            updated_at=now(),lease_until=now()+%s*interval '1 second'
            WHERE id=%s AND lease=%s AND result->>'status'='running'""", (Jsonb(fields), seconds, identifier, token))
        if not cursor.rowcount:
            raise RuntimeError("Timetable job lease expired")
        if fields.get("status") == "completed" and fields.get("sessions"):
            # Same transaction as the completion: a successful job leaves its
            # owner a saved draft, and a failed one never replaces it. The draft
            # write is a savepoint so a draft-storage fault can never lose the
            # finished job; the result then says so and the browser uploads it.
            try:
                with db.transaction():
                    db.execute(_DRAFT_FROM_JOB, (identifier,))
            except psycopg.Error:
                logging.getLogger(__name__).warning("Timetable draft could not be saved; the job result was kept.")
                db.execute("""UPDATE timetable_generation_jobs SET result = result || '{"draft_saved": false}'::jsonb
                    WHERE id=%s""", (identifier,))


# A new successful generation replaces the owner's draft for that data source
# and discards edits/applied state that belonged to the older draft.
_DRAFT_FROM_JOB = """INSERT INTO timetable_drafts
        (owner_key, data_source, job_id, snapshot, sessions, warnings, edited_rows, applied, updated_at)
    SELECT owner_key, CASE WHEN payload->>'data_source'='system' THEN 'system' ELSE 'manual' END, id,
           payload - 'rule_profile', result->'sessions', COALESCE(result->'warnings', '[]'::jsonb), NULL, false, now()
      FROM timetable_generation_jobs WHERE id=%s
    ON CONFLICT (owner_key, data_source) DO UPDATE SET job_id=EXCLUDED.job_id, snapshot=EXCLUDED.snapshot,
        sessions=EXCLUDED.sessions, warnings=EXCLUDED.warnings, edited_rows=NULL, applied=false, updated_at=now()"""

_DRAFT_COLUMNS = "job_id, data_source, snapshot, sessions, warnings, edited_rows, applied, updated_at"


def _draft(row):
    if not row:
        return None
    job_id, source, snapshot, sessions, warnings, edited_rows, applied, updated_at = row
    return {"job_id": str(job_id), "data_source": source, "snapshot": snapshot, "sessions": sessions,
            "warnings": warnings, "edited_rows": edited_rows, "applied": applied,
            "updated_at": updated_at.timestamp()}


def read_draft(owner, source):
    with connection() as db:
        return _draft(db.execute(f"SELECT {_DRAFT_COLUMNS} FROM timetable_drafts WHERE owner_key=%s AND data_source=%s",
                                 (owner, source)).fetchone())


def save_draft(owner, source, change):
    """Update the owner's current draft, or import one when none is saved.

    Returns (draft, conflict). A change for a different job than the saved
    draft is a conflict: another tab or device generated a newer timetable.
    """
    with connection() as db:
        current = db.execute("SELECT job_id FROM timetable_drafts WHERE owner_key=%s AND data_source=%s FOR UPDATE",
                             (owner, source)).fetchone()
        if current and str(current[0]) != change["job_id"]:
            return None, True
        if current:
            row = db.execute(f"""UPDATE timetable_drafts SET edited_rows=%s, applied=%s, updated_at=now()
                WHERE owner_key=%s AND data_source=%s RETURNING {_DRAFT_COLUMNS}""",
                             (Jsonb(change["edited_rows"]) if change["edited_rows"] is not None else None,
                              change["applied"], owner, source)).fetchone()
            return _draft(row), False
        row = db.execute(f"""INSERT INTO timetable_drafts
                (owner_key, data_source, job_id, snapshot, sessions, warnings, edited_rows, applied)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING {_DRAFT_COLUMNS}""",
                         (owner, source, uuid.UUID(change["job_id"]), Jsonb(change["snapshot"]),
                          Jsonb(change["sessions"]), Jsonb(change["warnings"]),
                          Jsonb(change["edited_rows"]) if change["edited_rows"] is not None else None,
                          change["applied"])).fetchone()
        return _draft(row), False


def delete_draft(owner, source, job_id=None):
    """Idempotent. With ``job_id``, a newer draft than the caller saw is kept."""
    with connection() as db:
        if job_id is None:
            db.execute("DELETE FROM timetable_drafts WHERE owner_key=%s AND data_source=%s", (owner, source))
            return True
        current = db.execute("SELECT job_id FROM timetable_drafts WHERE owner_key=%s AND data_source=%s",
                             (owner, source)).fetchone()
        if current and str(current[0]) != job_id:
            return False
        db.execute("DELETE FROM timetable_drafts WHERE owner_key=%s AND data_source=%s", (owner, source))
        return True


def worker(stop: threading.Event, run, seconds):
    while not stop.is_set():
        try:
            item = claim(seconds)
            if item:
                identifier, payload, token = item
                run(identifier, payload, lambda **fields: update(identifier, token, seconds, fields))
                continue
        except Exception:
            logging.getLogger(__name__).warning("Timetable worker could not finish a queue operation.")
        stop.wait(2)
