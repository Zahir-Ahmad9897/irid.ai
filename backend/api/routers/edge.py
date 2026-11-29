"""Edge-to-central HTTP API (SRS section 6).

Device routes (`/edge/v1/*`) authenticate an edge node with its own secret:
`Authorization: Device <device_id>.<secret>`. TLS (and optional mTLS) is
terminated by the reverse proxy in front of the central node.
Admin routes use the normal SSMS bearer token and server-side role checks.
"""
from __future__ import annotations

import asyncio
import json
import threading
import time
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from api.core.inference import execute_inference
from api.deps import get_capacity, get_recognizer, require_recognition_user, tenant_database_context
from api.repositories import edge as edge_repo
from api.services import edge_admin
from api.services.edge_ingest import EdgeRuntime, process_crop
from src.db import control_database_scope, tenant_database_scope
from src.edge.contract import CropMessage

MAX_CROP_BODY_BYTES = 320 * 1024
MAX_HEARTBEAT_BODY_BYTES = 4 * 1024
DEVICE_RATE_PER_SECOND = 30.0
DEVICE_BURST = 60.0
SSE_PING_SECONDS = 15.0

device_router = APIRouter(prefix="/edge/v1", tags=["edge-device"])
admin_router = APIRouter(prefix="/edge", tags=["edge-admin"], dependencies=[Depends(tenant_database_context)])


# ---- device authentication -------------------------------------------------

class _DeviceBucket:
    """Per-device token bucket; a stolen secret cannot flood the inference pool."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._state: dict[str, tuple[float, float]] = {}

    def allow(self, device_id: str) -> bool:
        now = time.monotonic()
        with self._lock:
            tokens, last = self._state.get(device_id, (DEVICE_BURST, now))
            tokens = min(DEVICE_BURST, tokens + (now - last) * DEVICE_RATE_PER_SECOND)
            if tokens < 1.0:
                self._state[device_id] = (tokens, now)
                return False
            self._state[device_id] = (tokens - 1.0, now)
            return True


_buckets = _DeviceBucket()
_UNAUTHORIZED = HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Device authentication required.")


def authenticate_device(request: Request) -> dict:
    """Sync dependency (FastAPI runs it in the threadpool): DB lookup is blocking."""
    scheme, _, credential = request.headers.get("Authorization", "").partition(" ")
    device_id, _, secret = credential.partition(".")
    if scheme != "Device" or not secret:
        raise _UNAUTHORIZED
    try:
        device_id = str(uuid.UUID(device_id))
    except ValueError:
        raise _UNAUTHORIZED from None
    # No tenant is known yet: the lookup needs the trusted control connection.
    with control_database_scope():
        device = edge_repo.get_device_for_auth(device_id)
    if not device or not edge_admin.secret_matches(secret, device["secret_hash"]):
        raise _UNAUTHORIZED
    if not device["active"]:
        raise HTTPException(status_code=403, detail="Device or camera is disabled.")
    if not _buckets.allow(device_id):
        raise HTTPException(status_code=429, detail="Device rate limit exceeded.", headers={"Retry-After": "1"})
    return {key: device[key] for key in ("id", "organization_id", "camera_id", "purpose", "department_id", "camera_name")}


async def _read_bounded(request: Request, limit: int) -> bytes:
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise HTTPException(status_code=413, detail="Payload too large.")
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > limit:
            raise HTTPException(status_code=413, detail="Payload too large.")
    return bytes(body)


def get_edge_runtime(request: Request) -> EdgeRuntime:
    runtime = getattr(request.app.state, "edge_runtime", None)
    if runtime is None:
        runtime = request.app.state.edge_runtime = EdgeRuntime()
    return runtime


# ---- device routes -----------------------------------------------------------

@device_router.post("/crops", status_code=status.HTTP_202_ACCEPTED, summary="Submit one aligned face crop")
async def submit_crop(
    request: Request,
    device: dict = Depends(authenticate_device),
    recognizer=Depends(get_recognizer),
    capacity=Depends(get_capacity),
    runtime: EdgeRuntime = Depends(get_edge_runtime),
) -> dict:
    body = await _read_bounded(request, MAX_CROP_BODY_BYTES)
    try:
        message = CropMessage.model_validate_json(body)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail="Crop message does not match crop.v1.") from exc

    def work() -> dict:
        with tenant_database_scope(device["organization_id"]):
            return process_crop(runtime, recognizer, device, message)

    return await execute_inference(capacity, work)


class Heartbeat(BaseModel):
    model_config = ConfigDict(extra="forbid")
    camera_id: str = Field(min_length=36, max_length=36)
    fps: float = Field(ge=0, le=240)
    temperature_c: float | None = Field(default=None, ge=-40, le=150)
    queue_depth: int = Field(ge=0, le=1_000_000)
    last_error: str | None = Field(default=None, max_length=300)
    version: str = Field(min_length=1, max_length=40)


@device_router.post("/heartbeat", summary="Edge node health report")
async def heartbeat(request: Request, device: dict = Depends(authenticate_device)) -> dict:
    body = await _read_bounded(request, MAX_HEARTBEAT_BODY_BYTES)
    try:
        beat = Heartbeat.model_validate_json(body)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail="Heartbeat is invalid.") from exc
    if beat.camera_id != device["camera_id"]:
        raise HTTPException(status_code=403, detail="This device is not registered for that camera.")

    def work() -> None:
        with tenant_database_scope(device["organization_id"]):
            edge_repo.record_heartbeat(device["id"], device["organization_id"], device["camera_id"],
                                       beat.model_dump(exclude={"camera_id"}))

    await asyncio.to_thread(work)
    return {"status": "ok"}


# ---- admin routes ------------------------------------------------------------

class DeviceCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    camera_id: str = Field(min_length=36, max_length=36)
    name: str = Field(min_length=1, max_length=100)


class PolicyUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    t_high: float = Field(ge=0.3, le=0.8)
    t_low: float = Field(ge=0.0, le=0.8)
    margin: float = Field(ge=0.0, le=0.3)
    night_t_high: float | None = Field(default=None, ge=0.3, le=0.8)
    night_t_low: float | None = Field(default=None, ge=0.0, le=0.8)
    night_margin: float | None = Field(default=None, ge=0.0, le=0.3)
    restricted: bool = False
    alert_start: str = Field(default="22:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    alert_end: str = Field(default="06:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    shadow_mode: bool = True


class ReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: str = Field(pattern=r"^(confirm|reject|reassign)$")
    person_id: str | None = Field(default=None, min_length=36, max_length=36)
    note: str | None = Field(default=None, max_length=500)


def _uuid(value: str, label: str) -> str:
    try:
        return str(uuid.UUID(value))
    except ValueError:
        raise HTTPException(status_code=404, detail=f"{label} was not found.") from None


@admin_router.get("/devices", summary="List edge devices and their health")
def list_devices(user: dict = Depends(require_recognition_user)) -> dict:
    rows = edge_repo.list_devices(user["organization_id"], edge_admin.department_scope(user))
    return {"devices": [dict(row) for row in rows]}


@admin_router.post("/devices", status_code=201, summary="Register an edge device (secret shown once)")
def create_device(payload: DeviceCreate, user: dict = Depends(require_recognition_user)) -> dict:
    return edge_admin.register_device(user, _uuid(payload.camera_id, "Camera"), payload.name)


@admin_router.post("/devices/{device_id}/revoke", summary="Revoke an edge device immediately")
def revoke_device(device_id: str, user: dict = Depends(require_recognition_user)) -> dict:
    return edge_admin.revoke_device(user, _uuid(device_id, "Device"))


@admin_router.put("/cameras/{camera_id}/policy", summary="Set thresholds, alert window and shadow mode")
def update_policy(camera_id: str, payload: PolicyUpdate, user: dict = Depends(require_recognition_user)) -> dict:
    return edge_admin.update_policy(user, _uuid(camera_id, "Camera"), payload.model_dump())


@admin_router.get("/events", summary="Recognition event history (no images, no embeddings)")
def list_events(
    camera_id: str | None = Query(None, min_length=36, max_length=36),
    outcome: str | None = Query(None, pattern=r"^(known|unknown|review|spoof_suspected)$"),
    pending: bool = False,
    before: datetime | None = None,
    limit: int = Query(50, ge=1, le=200),
    user: dict = Depends(require_recognition_user),
) -> dict:
    rows = edge_repo.list_events(
        user["organization_id"], edge_admin.department_scope(user),
        camera_id=_uuid(camera_id, "Camera") if camera_id else None, outcome=outcome,
        review_pending=pending, before=before, limit=limit,
    )
    return {"events": [dict(row) for row in rows]}


@admin_router.post("/events/{event_id}/review", summary="Confirm, reject or reassign a Review event")
def review_event(event_id: str, payload: ReviewRequest, user: dict = Depends(require_recognition_user)) -> dict:
    person_id = _uuid(payload.person_id, "Identity") if payload.person_id else None
    return edge_admin.review_event(user, _uuid(event_id, "Event"), payload.action, person_id, payload.note)


@admin_router.get("/events/stream", summary="Live recognition events (Server-Sent Events)")
async def stream_events(
    request: Request,
    user: dict = Depends(require_recognition_user),
    runtime: EdgeRuntime = Depends(get_edge_runtime),
) -> StreamingResponse:
    sub = runtime.broker.subscribe(user["organization_id"], edge_admin.department_scope(user))

    async def events():
        try:
            yield ": connected\n\n"
            while not await request.is_disconnected():
                try:
                    event = await asyncio.wait_for(sub.queue.get(), timeout=SSE_PING_SECONDS)
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
                    continue
                yield f"event: recognition\ndata: {json.dumps(event, default=str)}\n\n"
        finally:
            runtime.broker.unsubscribe(sub)

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
