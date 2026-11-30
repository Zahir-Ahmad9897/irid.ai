import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from pydantic import BaseModel

from api.core.image_io import MAX_UPLOAD_BYTES, decode_base64_image, decode_image_file
from api.core.inference import check_stream_affinity, execute_inference
from api.deps import (get_capacity, get_recognizer, limit_attendance_recognition,
                      require_attendance_user)
from api.schemas import Base64RecognitionRequest, RecognitionResponse
from api.services.attendance import get_teacher_session_camera_id
from api.services.edge_admin import list_session_sightings
from api.services.recognition import recognize_faces
from src.config import (
    DEFAULT_SIMILARITY_THRESHOLD,
    MAX_SIMILARITY_THRESHOLD,
    MIN_SIMILARITY_THRESHOLD,
)

router = APIRouter(tags=["attendance"])


class CameraSighting(BaseModel):
    event_id: str
    outcome: Literal["review", "spoof_suspected"]
    display_name: str | None = None
    # FR-ATTEND-EDGE-010: most likely roster student for a Review; a hint, not a match.
    candidate_name: str | None = None
    captured_at: datetime


class SessionSightingsResponse(BaseModel):
    session_id: str
    session_state: str
    sightings: list[CameraSighting]
    possible_matches: int
    spoof_suspected: int


@router.get(
    "/attendance/sessions/{session_id}/camera-sightings",
    response_model=SessionSightingsResponse,
    summary="Room-camera sightings of this class still waiting for review (teacher, read-only)",
)
def session_camera_sightings(
    session_id: str,
    user: dict = Depends(require_attendance_user),
) -> SessionSightingsResponse:
    try:
        session_id = str(uuid.UUID(session_id))
    except ValueError:
        raise HTTPException(status_code=404, detail="Class session not found.") from None
    return SessionSightingsResponse(**list_session_sightings(user, session_id))


@router.post(
    "/attendance/sessions/{session_id}/recognize",
    response_model=RecognitionResponse,
    summary="Recognize attendance from a compact multipart camera frame",
)
async def recognize_attendance(
    session_id: str,
    file: UploadFile = File(...),
    stream_id: str = Form(..., min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$"),
    threshold: float = Form(
        DEFAULT_SIMILARITY_THRESHOLD,
        ge=MIN_SIMILARITY_THRESHOLD,
        le=MAX_SIMILARITY_THRESHOLD,
    ),  # compatibility; server policy is authoritative
    recognition_stream: str | None = Header(None, alias="X-Recognition-Stream"),
    user: dict = Depends(require_attendance_user),
    _rate_limit=Depends(limit_attendance_recognition),
    recognizer=Depends(get_recognizer),
    capacity=Depends(get_capacity),
) -> RecognitionResponse:
    check_stream_affinity("video", stream_id, recognition_stream)
    camera_id = get_teacher_session_camera_id(user, session_id)
    file_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    return await execute_inference(
        capacity,
        lambda: recognize_faces(
            recognizer, decode_image_file(file_bytes), user,
            "video", stream_id, camera_id, session_id=session_id,
        ),
    )


@router.post(
    "/attendance/sessions/{session_id}/recognize/base64",
    response_model=RecognitionResponse,
    summary="Recognize attendance from a teacher-operated transient webcam frame",
)
async def recognize_attendance_base64(
    session_id: str,
    payload: Base64RecognitionRequest,
    recognition_stream: str | None = Header(None, alias="X-Recognition-Stream"),
    user: dict = Depends(require_attendance_user),
    _rate_limit=Depends(limit_attendance_recognition),
    recognizer=Depends(get_recognizer),
    capacity=Depends(get_capacity),
) -> RecognitionResponse:
    check_stream_affinity("video", payload.stream_id, recognition_stream)
    camera_id = get_teacher_session_camera_id(user, session_id)
    return await execute_inference(
        capacity,
        lambda: recognize_faces(
            recognizer, decode_base64_image(payload.image_base64), user,
            "video", payload.stream_id, camera_id, session_id=session_id,
        ),
    )
