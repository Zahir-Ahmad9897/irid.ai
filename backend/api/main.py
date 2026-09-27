"""irid.ai API application composition.

Business logic lives in routers, services, and repositories so this module
only owns process lifecycle, middleware, error translation, and route wiring.
"""

from api.core import bootstrap  # noqa: F401  (must load .env before config imports)

import logging
import os
import asyncio
import time
from contextlib import asynccontextmanager, suppress
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from api.core.errors import DomainError
from api.routers import attendance, enrollment, health, identities, logs, platform_gateway, recognition
from api.services.biometric_deletion import recover_biometric_deletions
from api.services.department_purge import department_purge_worker, recover_department_purges
from api.services.enrollment_reconciliation import (enrollment_reconciliation_worker,
                                                     reconcile_biometric_enrollments)
from api.services.retention_worker import retention_worker
from src.capacity import InferenceCapacity
from src.db import close_db, init_db
from src.recognizer import FaceRecognizer
from src.runtime_config import assert_production_security_config

assert_production_security_config(os.environ)

logger = logging.getLogger(__name__)

def security_headers(environment: str) -> dict[str, str]:
    headers = {
        "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none';",
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()",
        # CORS explicitly permits configured same-site dev/API origins.
        "Cross-Origin-Resource-Policy": "same-site",
    }
    if environment.strip().lower() == "production":
        headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains; preload"
    return headers

def parse_cors_origins(raw: str) -> list[str]:
    """Accept exact HTTP(S) origins only; paths, credentials and wildcards fail closed."""
    origins = []
    for item in raw.split(","):
        origin = item.strip()
        if not origin:
            continue
        parsed = urlsplit(origin)
        if (parsed.scheme not in {"http", "https"} or not parsed.hostname
                or parsed.username or parsed.password or parsed.path not in {"", "/"}
                or parsed.query or parsed.fragment or "*" in origin):
            raise RuntimeError("CORS_ORIGINS must contain exact HTTP(S) origins without paths or wildcards.")
        normalized = f"{parsed.scheme}://{parsed.netloc}"
        if normalized not in origins:
            origins.append(normalized)
    if not origins:
        raise RuntimeError("CORS_ORIGINS must contain at least one trusted origin.")
    return origins


CORS_ORIGINS = parse_cors_origins(
    os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173")
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize heavy resources at startup and release them on shutdown."""
    logger.info("Initializing PostgreSQL database...")
    init_db()
    await platform_gateway.start_gateway()
    app.state.inference_capacity = InferenceCapacity()
    try:
        logger.info("Loading FaceRecognizer model...")
        app.state.recognizer = FaceRecognizer()
        reconcile_biometric_enrollments(app.state.recognizer)
        recover_biometric_deletions(app.state.recognizer)
        recover_department_purges(app.state.recognizer)
        reconciliation_task = asyncio.create_task(enrollment_reconciliation_worker(app.state.recognizer))
        retention_task = asyncio.create_task(retention_worker())
        department_purge_task = asyncio.create_task(department_purge_worker(app.state.recognizer))
        logger.info("FaceRecognizer ready.")
        yield
    finally:
        if "reconciliation_task" in locals():
            reconciliation_task.cancel()
            with suppress(asyncio.CancelledError):
                await reconciliation_task
        if "retention_task" in locals():
            retention_task.cancel()
            with suppress(asyncio.CancelledError):
                await retention_task
        if "department_purge_task" in locals():
            department_purge_task.cancel()
            with suppress(asyncio.CancelledError):
                await department_purge_task
        app.state.inference_capacity.close()
        await platform_gateway.close_gateway()
        close_db()
        logger.info("Shutting down.")


app = FastAPI(
    title="irid.ai API",
    description="irid.ai — privacy-aware face recognition using ArcFace and SCRFD.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    # FastAPI authenticates with a bearer token, not ambient cookies.
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Requested-With", "X-Recognition-Stream", "Idempotency-Key"],
    expose_headers=["Retry-After"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    response.headers.setdefault("Server-Timing", f'app;dur={(time.perf_counter() - started) * 1000:.1f}')
    for name, value in security_headers(os.getenv("ENVIRONMENT", "development")).items():
        response.headers.setdefault(name, value)
    return response


@app.exception_handler(DomainError)
async def domain_error_handler(_: Request, exc: DomainError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


for module in (health, enrollment, recognition, attendance, identities, logs):
    app.include_router(module.router)

# The consolidated deployment exposes one public backend. Better Auth and the
# timetable solver remain private loopback modules behind these routes.
app.include_router(platform_gateway.router)
