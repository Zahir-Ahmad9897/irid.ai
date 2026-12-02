"""Recognition orchestration (image, live-video, attendance)."""
import threading
import time
from collections import deque

import numpy as np

from api.core.errors import DomainError
from api.repositories import attendance, cameras
from api.schemas import DetectionPrediction, RecognitionResponse
from api.services.attendance import CLASS_ENDED_MESSAGE
from src.camera_pipeline import allows_browser_capture, requires_liveness
from src.config import (ATTENDANCE_AGREEMENT_WINDOW_SECONDS, ATTENDANCE_MIN_AGREEING_FRAMES,
                        DEFAULT_SIMILARITY_THRESHOLD)
from src.db import insert_log


class IdentityAgreement:
    """FR-ATTEND-TRACK-016: one accepted frame is not enough to mark a student.

    Counts accepted live frames per (stream, student) inside a sliding window;
    a mark is allowed once `required` frames agree. In-process state: the
    backend runs as one worker (see docs/requirements/attendance-auto-hardening.md).
    """

    MAX_KEYS = 5000

    def __init__(self, required: int, window_seconds: float, clock=time.monotonic):
        self.required, self.window, self.clock = required, window_seconds, clock
        self._seen: dict[tuple[str, str], deque] = {}
        self._lock = threading.Lock()

    def confirm(self, stream_key: str, person_id: str) -> bool:
        now = self.clock()
        with self._lock:
            if len(self._seen) > self.MAX_KEYS:
                self._seen = {k: v for k, v in self._seen.items() if v and now - v[-1] <= self.window}
            frames = self._seen.setdefault((stream_key, person_id), deque(maxlen=max(self.required, 1)))
            while frames and now - frames[0] > self.window:
                frames.popleft()
            frames.append(now)
            return len(frames) >= self.required


identity_agreement = IdentityAgreement(ATTENDANCE_MIN_AGREEING_FRAMES, ATTENDANCE_AGREEMENT_WINDOW_SECONDS)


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
        roster_person_ids=roster_person_ids,
        mode=mode,
        stream_key=stream_key,
        # Camera purpose is authoritative: security cameras skip PAD; classroom
        # attendance cameras fail closed unless temporal PAD reaches LIVE.
        require_liveness=requires_liveness(camera_purpose),
    ):
        predictions.append(DetectionPrediction(
            bbox=pred["bbox"], name=pred["name"], similarity=pred["similarity"],
            matched=pred["matched"], person_id=pred.get("person_id") if pred["matched"] else None,
            liveness=pred["liveness"], roster_status=pred.get("roster_status"),
        ))
        liveness = pred.get("liveness")

        if (camera_purpose == "attendance" and attendance_session_id and pred["matched"]
                and liveness and liveness["status"] == "live"
                and identity_agreement.confirm(stream_key, pred["person_id"])):
            outcome = attendance.mark_live_match(attendance_session_id, org_id, pred["person_id"], pred["similarity"])
            if outcome is None:
                # The class ended between the access check and this frame. Tell the
                # client instead of returning a misleading success with no evidence.
                raise DomainError(409, CLASS_ENDED_MESSAGE)
            if outcome:
                attendance_updated += 1

        # NFR-ATTEND-PRIV-015: classroom sightings are attendance evidence, not
        # security events; they stay out of the security system log.
        if camera_purpose != "attendance" and (mode == "image" or pred.get("liveness_event", True)):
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
