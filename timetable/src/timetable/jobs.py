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
