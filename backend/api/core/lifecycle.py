"""Application startup and shutdown orchestration."""

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI

from api.routers import platform_gateway
from api.services.biometric_deletion import recover_biometric_deletions
from api.services.department_purge import department_purge_worker, recover_department_purges
from api.services.enrollment_reconciliation import (
    enrollment_reconciliation_worker,
    reconcile_biometric_enrollments,
)
from api.services.edge_ingest import EdgeRuntime
from api.services.retention_worker import retention_worker
from src.capacity import InferenceCapacity
from src.db import DATABASE_URL, close_db, init_db, control_database_scope
from src.edge.notify_listener import EventListener
from src.recognizer import FaceRecognizer

logger = logging.getLogger(__name__)


async def _cancel(task: asyncio.Task | None) -> None:
    if task is None:
        return
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize heavy resources at startup and release them on shutdown."""
    logger.info("Initializing PostgreSQL database...")
    init_db()
    await platform_gateway.start_gateway()
    app.state.inference_capacity = InferenceCapacity()
    app.state.edge_runtime = EdgeRuntime()
    # NFR-ATTEND-WORKER-018: liveness votes, identity agreement and edge tracks
    # live in this process. More than one worker splits them silently.
    if int(os.getenv("WEB_CONCURRENCY", "1") or 1) > 1:
        logger.error("WEB_CONCURRENCY>1: attendance liveness and track state are per process; "
                     "run one backend worker per camera set or attendance evidence will be split.")
    # LISTEN needs no table access, so the operational (RLS-bound) role is enough.
    edge_listener = EventListener(DATABASE_URL, app.state.edge_runtime.broker)
    edge_listener.start()
    background_tasks: list[asyncio.Task] = []
    try:
        logger.info("Loading FaceRecognizer model...")
        app.state.recognizer = FaceRecognizer()
        # Only trusted maintenance tasks inherit control-plane database access.
        # Request tasks are created outside this context and cannot inherit it.
        with control_database_scope():
            reconcile_biometric_enrollments(app.state.recognizer)
            recover_biometric_deletions(app.state.recognizer)
            recover_department_purges(app.state.recognizer)
            background_tasks.extend(
                [
                    asyncio.create_task(enrollment_reconciliation_worker(app.state.recognizer)),
                    asyncio.create_task(retention_worker()),
                    asyncio.create_task(department_purge_worker(app.state.recognizer)),
                ]
            )
        logger.info("FaceRecognizer ready.")
        yield
    finally:
        for task in background_tasks:
            await _cancel(task)
        await asyncio.to_thread(edge_listener.stop)
        app.state.inference_capacity.close()
        await platform_gateway.close_gateway()
        close_db()
        logger.info("Shutting down.")
