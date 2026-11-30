"""FastAPI app entrypoint for the timetable generation service.

The service listens on loopback only and is reached through the trusted
platform gateway, which authenticates callers and stamps job ownership. No
browser talks to it directly, so it carries no CORS policy of its own.
"""
import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from timetable import jobs
from timetable.api import EMBEDDED_WORKERS, JOB_LEASE_SECONDS, _run_job, router as timetable_router


@asynccontextmanager
async def lifespan(_app):
    stop = threading.Event()
    if jobs.database_url():
        with jobs.connection() as db:
            db.execute("SELECT id FROM timetable_generation_jobs LIMIT 0")
        # Dedicated ``python -m timetable.worker`` processes can add or replace
        # these (TIMETABLE_EMBEDDED_WORKERS=0); all share the PostgreSQL queue.
        for _ in range(EMBEDDED_WORKERS):
            threading.Thread(target=jobs.worker, args=(stop, _run_job, JOB_LEASE_SECONDS), daemon=True).start()
    elif os.getenv("ENVIRONMENT", "").lower() == "production":
        raise RuntimeError("Production scheduling requires a PostgreSQL job database.")
    try:
        yield
    finally:
        stop.set()
        jobs.release_held_leases()

app = FastAPI(
    title="Timetable Service",
    description="CP-SAT based academic timetable generation.",
    version="1.0.0",
    lifespan=lifespan,
)

app.include_router(timetable_router)


@app.get('/health/live')
def liveness():
    return {'status': 'alive'}


@app.get('/health')
@app.get('/health/ready')
def readiness():
    try:
        if not jobs.database_url():
            raise RuntimeError('Job persistence is not configured')
        with jobs.connection() as db:
            db.execute("SET LOCAL statement_timeout = '3000ms'")
            # Validate both connectivity and the required queue schema/privileges.
            db.execute('SELECT id FROM timetable_generation_jobs LIMIT 0')
        return {'status': 'healthy', 'database_ready': True}
    except Exception:
        return JSONResponse(status_code=503,
                            content={'status': 'degraded', 'database_ready': False},
                            headers={'Retry-After': '5'})
