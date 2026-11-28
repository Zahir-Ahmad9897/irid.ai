"""Recognition orchestration (image, live-video, attendance)."""
import numpy as np

from api.core.errors import DomainError
from api.repositories import attendance, cameras
from api.schemas import DetectionPrediction, RecognitionResponse
from api.services.attendance import CLASS_ENDED_MESSAGE
from src.camera_pipeline import allows_browser_capture, requires_liveness
from src.config import DEFAULT_SIMILARITY_THRESHOLD
from src.db import insert_log


def recognize_faces(
    recognizer,
    image: np.ndarray,
    user: dict,
    mode: str = "image",
    stream_id: str | None = None,
    camera_id: str | None = None,
    session_id: str | None = None,
) -> RecognitionResponse:
    if mode == "video" and not stream_id:
        raise DomainError(400, "Video recognition requires stream_id.")

    org_id = user.get("organization_id")
    # Clients cannot lower the acceptance threshold; calibration is an operator decision.
    threshold = DEFAULT_SIMILARITY_THRESHOLD

    camera_name = "Image verification"
    camera = None
    camera_purpose = None
    attendance_session_id = None
    attendance_updated = 0
    roster_person_ids = None

    if mode == "video":
        if not camera_id and not session_id:
            raise DomainError(400, "Live security recognition requires a configured camera.")
        if camera_id:
            camera = cameras.get_enabled_camera(camera_id, org_id)
            if not camera:
                raise DomainError(403, "Camera is not enabled or is outside your organization scope.")
            if session_id is None and not allows_browser_capture(camera["purpose"], camera["source_type"]):
                raise DomainError(403, "This camera must be processed by its configured deployment adapter.")
            if user.get("organization_role") == "department_admin" and str(camera["department_id"]) not in user.get("department_ids", []):
                raise DomainError(403, "Camera is outside your department scope.")
            camera_name = camera["name"]
            camera_purpose = camera["purpose"]
        else:
            camera_name = "Teacher device camera"
            camera_purpose = "attendance"

        if camera_purpose == "attendance":
            if not session_id:
                raise DomainError(403, "Use the assigned class attendance endpoint.")
            attendance_session_id = session_id
            roster_person_ids = attendance.get_roster_person_ids(session_id)

    user_departments = user.get("department_ids") or []
    log_department_id = (
        camera.get("department_id") if camera
        else (user_departments[0] if len(user_departments) == 1 else None)
    )
    actor = user.get("sub") or user.get("email") or "unknown"
    stream_key = f"{org_id}:{actor}:{camera_id}:{session_id}:{stream_id}" if mode == "video" else None

    predictions: list[DetectionPrediction] = []
    for pred in recognizer.recognize(
        image=image,
        organization_id=org_id,
        threshold=threshold,
        department_ids=user_departments if user.get("organization_role") == "department_admin" else None,
        person_ids=roster_person_ids,
        mode=mode,
        stream_key=stream_key,
        # Camera purpose is authoritative: security cameras skip PAD; classroom
        # attendance cameras fail closed unless temporal PAD reaches LIVE.
        require_liveness=requires_liveness(camera_purpose),
    ):
        predictions.append(DetectionPrediction(
            bbox=pred["bbox"], name=pred["name"], similarity=pred["similarity"],
            matched=pred["matched"], liveness=pred["liveness"],
        ))
        liveness = pred.get("liveness")

        if (camera_purpose == "attendance" and attendance_session_id and pred["matched"]
                and liveness and liveness["status"] == "live"):
            outcome = attendance.mark_live_match(attendance_session_id, org_id, pred["person_id"], pred["similarity"])
            if outcome is None:
                # The class ended between the access check and this frame. Tell the
                # client instead of returning a misleading success with no evidence.
                raise DomainError(409, CLASS_ENDED_MESSAGE)
            if outcome:
                attendance_updated += 1

        if mode == "image" or pred.get("liveness_event", True):
            insert_log(
                camera=camera_name,
                name=pred["name"],
                status="known" if pred["matched"] else "unknown",
                confidence=pred["similarity"],
                liveness_status=liveness["status"] if liveness else None,
                liveness_score=liveness["score"] if liveness else None,
                liveness_model=liveness["model"] if liveness else None,
                liveness_frames=liveness["frames_evaluated"] if liveness else None,
                organization_id=org_id,
                department_id=log_department_id,
            )

    return RecognitionResponse(
        status="success", detected_faces=len(predictions), predictions=predictions,
        camera_purpose=camera_purpose, attendance_session_id=attendance_session_id,
        attendance_updated=attendance_updated,
    )
