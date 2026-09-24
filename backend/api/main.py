"""irid.ai API application composition.

Business logic lives in routers, services, and repositories so this module
only owns process lifecycle, middleware, error translation, and route wiring.
"""

from api.core import bootstrap  # noqa: F401  (must load .env before config imports)

import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from api.core.errors import DomainError
from api.routers import attendance, enrollment, health, identities, logs, recognition
from api.services.biometric_deletion import recover_biometric_deletions
from src.capacity import InferenceCapacity
from src.db import close_db, init_db
from src.recognizer import FaceRecognizer
from src.runtime_config import assert_production_security_config

assert_production_security_config(os.environ)

logger = logging.getLogger(__name__)

CORS_ORIGINS = os.getenv(
    "CORS_ORIGINS", "http://localhost:3000,http://localhost:5173"
).split(",")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize heavy resources at startup and release them on shutdown."""
    logger.info("Initializing PostgreSQL database...")
    init_db()
    app.state.inference_capacity = InferenceCapacity()
    try:
        logger.info("Loading FaceRecognizer model...")
        app.state.recognizer = FaceRecognizer()
        recover_biometric_deletions(app.state.recognizer)
        logger.info("FaceRecognizer ready.")
        yield
    finally:
        app.state.inference_capacity.close()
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
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Recognition-Stream"],
)


@app.exception_handler(DomainError)
async def domain_error_handler(_: Request, exc: DomainError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


for module in (health, enrollment, recognition, attendance, identities, logs):
    app.include_router(module.router)
