"""FastAPI app entrypoint for the timetable generation service.

The service listens on loopback only and is reached through the trusted
platform gateway, which authenticates callers and stamps job ownership. No
browser talks to it directly, so it carries no CORS policy of its own.
"""
import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI

from timetable import jobs
from timetable.api import JOB_STALE_SECONDS, MAX_CONCURRENT_JOBS, _run_job, router as timetable_router


@asynccontextmanager
async def lifespan(_app):
    stop = threading.Event()
    if jobs.database_url():
        with jobs.connection() as db:
            db.execute("SELECT id FROM timetable_generation_jobs LIMIT 0")
        for _ in range(MAX_CONCURRENT_JOBS):
            threading.Thread(target=jobs.worker, args=(stop, _run_job, JOB_STALE_SECONDS), daemon=True).start()
    elif os.getenv("ENVIRONMENT", "").lower() == "production":
        raise RuntimeError("Production scheduling requires a PostgreSQL job database.")
    try:
        yield
    finally:
        stop.set()

app = FastAPI(
    title="Timetable Service",
    description="CP-SAT based academic timetable generation.",
    version="1.0.0",
    lifespan=lifespan,
)

app.include_router(timetable_router)
