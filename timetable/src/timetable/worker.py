"""Dedicated timetable solver worker (FR-TIMETABLE-QUEUE-001).

Run ``python -m timetable.worker`` on any machine that can reach the job
database to add solver capacity without serving HTTP. Every worker, and the
threads embedded in the API service, takes jobs from the same PostgreSQL queue
in arrival order. Set ``TIMETABLE_EMBEDDED_WORKERS=0`` on the API service when
dedicated workers should do all solving.

On SIGTERM or Ctrl+C the worker stops taking jobs and hands any running job
back to the queue, where another worker restarts it with its full search time.
"""
import logging
import os
import signal
import threading

from timetable import jobs
from timetable.api import JOB_LEASE_SECONDS, MAX_CONCURRENT_JOBS, _run_job

log = logging.getLogger("timetable.worker")


def main(stop=None) -> int:
    logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO").upper(),
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    if not jobs.database_url():
        log.error("Set TIMETABLE_JOB_DATABASE_URL or DATABASE_URL to the timetable job database.")
        return 2
    try:
        with jobs.connection() as db:
            db.execute("SELECT id FROM timetable_generation_jobs LIMIT 0")
    except Exception:  # noqa: BLE001 - report without connection details
        log.error("The timetable job database is unavailable or not migrated.")
        return 2
    slots = max(1, int(os.getenv("TIMETABLE_WORKER_THREADS", str(MAX_CONCURRENT_JOBS))))
    stop = stop or threading.Event()
    if threading.current_thread() is threading.main_thread():
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, lambda *_: stop.set())
    for _ in range(slots):
        threading.Thread(target=jobs.worker, args=(stop, _run_job, JOB_LEASE_SECONDS), daemon=True).start()
    log.info("Timetable worker started with %d solver slot(s).", slots)
    # A timed wait keeps Ctrl+C responsive on Windows.
    while not stop.wait(1):
        pass
    jobs.release_held_leases()
    log.info("Timetable worker stopped.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
