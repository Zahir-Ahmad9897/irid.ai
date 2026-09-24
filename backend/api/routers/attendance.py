from fastapi import APIRouter, Depends, Header

from api.core.image_io import decode_base64_image
from api.core.inference import check_stream_affinity, execute_inference
from api.deps import get_capacity, get_recognizer, require_attendance_user
from api.schemas import Base64RecognitionRequest, RecognitionResponse
from api.services.attendance import get_teacher_session_camera_id
from api.services.recognition import recognize_faces

router = APIRouter(tags=["attendance"])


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
