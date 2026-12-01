"""SSMS (Smart Security & Management System) API application composition.

Business logic lives in routers, services, and repositories so this module
only owns process lifecycle, middleware, error translation, and route wiring.
"""

from api.core import bootstrap  # noqa: F401  (must load .env before config imports)

import os

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from api.core.errors import DomainError
from api.core.http_security import add_security_headers, parse_cors_origins, security_headers
from api.core.lifecycle import lifespan
from api.core.observability import metrics_endpoint, observe_requests
from api.routers import attendance, edge, enrollment, health, identities, logs, platform_gateway, recognition
from src.db import DatabaseUnavailableError
from src.runtime_config import assert_production_security_config
from api.deps import tenant_database_context

assert_production_security_config(os.environ)

CORS_ORIGINS = parse_cors_origins(
    os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173")
)


app = FastAPI(
    title="SSMS API",
    description="SSMS (Smart Security & Management System): privacy-aware face recognition using ArcFace and SCRFD.",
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


app.middleware("http")(add_security_headers)
# Outermost: times and logs every request, including security-header handling.
app.middleware("http")(observe_requests)
app.add_api_route("/metrics", metrics_endpoint, methods=["GET"], include_in_schema=False)


@app.exception_handler(DomainError)
async def domain_error_handler(_: Request, exc: DomainError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


@app.exception_handler(DatabaseUnavailableError)
async def database_unavailable_handler(_: Request, __: DatabaseUnavailableError) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={"detail": "Database temporarily unavailable; please retry."},
        headers={"Retry-After": "5"},
    )


app.include_router(health.router)
# Edge nodes authenticate with device secrets and set their tenant scope per request.
app.include_router(edge.device_router)
app.include_router(edge.admin_router)
for module in (enrollment, recognition, attendance, identities, logs):
    app.include_router(module.router, dependencies=[Depends(tenant_database_context)])

# The consolidated deployment exposes one public backend. Better Auth and the
# timetable solver remain private loopback modules behind these routes.
app.include_router(platform_gateway.router)
