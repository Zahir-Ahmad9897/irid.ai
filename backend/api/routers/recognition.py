from fastapi import APIRouter, Depends, File, Form, Header, UploadFile, status

from api.core.image_io import MAX_UPLOAD_BYTES, decode_base64_image, decode_image_file
from api.core.inference import check_stream_affinity, execute_inference
from api.deps import (get_capacity, get_recognizer, limit_recognition,
                      limit_recognition_base64, require_recognition_user)
from api.schemas import Base64RecognitionRequest, RecognitionResponse
from api.services.recognition import recognize_faces
from src.config import (
    DEFAULT_SIMILARITY_THRESHOLD,
    MAX_SIMILARITY_THRESHOLD,
    MIN_SIMILARITY_THRESHOLD,
)

router = APIRouter(tags=["recognition"])


@router.post("/recognize", response_model=RecognitionResponse, status_code=status.HTTP_200_OK,
             summary="Recognize face(s) in an image")
async def recognize_face(
    file: UploadFile = File(..., description="Image file to scan and recognize"),
    threshold: float = Form(  # accepted for old clients; the server ignores it
        DEFAULT_SIMILARITY_THRESHOLD,
        ge=MIN_SIMILARITY_THRESHOLD,
        le=MAX_SIMILARITY_THRESHOLD,
        description="Deprecated and ignored: the acceptance threshold is set by the operator, never by the client.",
        deprecated=True,
    ),
    mode: str = Form("image", pattern="^(image|video)$"),
    stream_id: str | None = Form(None, min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$"),
    camera_id: str | None = Form(None, min_length=36, max_length=36),
    recognition_stream: str | None = Header(None, alias="X-Recognition-Stream"),
    user: dict = Depends(require_recognition_user),
    _rate_limit=Depends(limit_recognition),
    recognizer=Depends(get_recognizer),
    capacity=Depends(get_capacity),
) -> RecognitionResponse:
    check_stream_affinity(mode, stream_id, recognition_stream)
    file_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    return await execute_inference(
        capacity,
        lambda: recognize_faces(recognizer, decode_image_file(file_bytes), user, mode, stream_id, camera_id),
    )


@router.post("/recognize/base64", response_model=RecognitionResponse,
             summary="Recognize from a transient base64 image")
async def recognize_face_base64(
    payload: Base64RecognitionRequest,
    recognition_stream: str | None = Header(None, alias="X-Recognition-Stream"),
    user: dict = Depends(require_recognition_user),
    _rate_limit=Depends(limit_recognition_base64),
    recognizer=Depends(get_recognizer),
    capacity=Depends(get_capacity),
) -> RecognitionResponse:
    check_stream_affinity(payload.mode, payload.stream_id, recognition_stream)
    return await execute_inference(
        capacity,
        lambda: recognize_faces(
            recognizer, decode_base64_image(payload.image_base64), user,
            payload.mode, payload.stream_id, payload.camera_id,
        ),
    )
