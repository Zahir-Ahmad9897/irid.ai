"""Central ingest flow with fake recognizer and repositories (no DB, no models)."""
import base64
import uuid
from datetime import datetime, time, timezone

import cv2
import numpy as np
import pytest

from api.core.errors import DomainError
from api.services.edge_ingest import EdgeRuntime, process_crop
from src.edge.contract import CropMessage

NOW = datetime(2026, 11, 29, 23, 0, tzinfo=timezone.utc)
CAMERA = "7a2b4c6d-8e9f-4a1b-9c2d-3e4f5a6b7c8d"


def jpeg(shape=(112, 112, 3)) -> str:
    ok, data = cv2.imencode(".jpg", np.full(shape, 128, dtype=np.uint8))
    assert ok
    return base64.b64encode(data.tobytes()).decode()


def message(kind="early", track="t-1", **extra):
    payload = {
        "message_id": str(uuid.uuid4()), "schema": "crop.v1", "camera_id": CAMERA, "track_id": track,
        "kind": kind, "captured_at": NOW.isoformat(), "crop_jpeg_b64": jpeg(),
        "quality": {"det_score": 0.9, "face_px": 120, "yaw": 1.0, "pitch": 1.0, "blur": 200.0},
        "align_version": "arcface-5pt-112-v1",
    }
    payload.update(extra)
    return CropMessage.model_validate(payload)


class FakeRecognizer:
    def __init__(self, ranked, liveness=("live",)):
        self.ranked = ranked
        self.liveness = list(liveness)
        self.searches = []

    def extract_raw_embedding(self, image):
        return np.array([10.0, 0.0, 0.0, 0.0])

    def rank_identities(self, org, embedding, limit=2, person_ids=None):
        self.searches.append(person_ids)
        return self.ranked[:limit]

    def evaluate_liveness_crop(self, context, bbox):
        status = self.liveness.pop(0) if self.liveness else "uncertain"
        return type("Result", (), {"status": status})()


class FakeRepo:
    def __init__(self, policy=None, session="s-1"):
        self.policy = policy
        self.session = session
        self.claimed = set()
        self.events = []
        self.notifications = []

    def claim_message(self, message_id, org, device_id):
        if message_id in self.claimed:
            return False
        self.claimed.add(message_id)
        return True

    def find_active_session(self, camera_id, org):
        return self.session

    def get_camera_policy(self, camera_id, org):
        return self.policy

    def upsert_event(self, event, notify_payload=None):
        self.events.append(dict(event))
        self.notifications.append(notify_payload)


class FakeAttendance:
    def __init__(self):
        self.marked = []

    def get_roster_person_ids(self, session_id):
        return ["student-1"]

    def mark_live_match(self, session_id, org, person_id, similarity):
        self.marked.append(person_id)
        return True


def device(purpose="interior"):
    return {"id": "d-1", "organization_id": "org-1", "camera_id": CAMERA, "purpose": purpose,
            "department_id": "dep-1", "camera_name": "Corridor A"}


def live_policy(**overrides):
    row = {"t_high": 0.40, "t_low": 0.28, "margin": 0.05, "night_t_high": None, "night_t_low": None,
           "night_margin": None, "restricted": False, "alert_start": time(22, 0), "alert_end": time(6, 0),
           "shadow_mode": False}
    row.update(overrides)
    return row


def run(runtime, recognizer, repo, msg, purpose="interior", attendance=None):
    return process_crop(runtime, recognizer, device(purpose), msg, now=NOW, repo=repo,
                        attendance=attendance or FakeAttendance())


def test_known_person_creates_one_event_and_no_alert():
    repo, runtime = FakeRepo(live_policy()), EdgeRuntime()
    recognizer = FakeRecognizer([{"person_id": "p-1", "display_name": "Ayesha", "score": 0.7}])
    result = run(runtime, recognizer, repo, message())
    assert result["changed"] and repo.events[0]["outcome"] == "known"
    assert repo.events[0]["alert"] is False
    # Same decision on a later crop: no new revision.
    again = run(runtime, recognizer, repo, message(kind="best"))
    assert again["changed"] is False and len(repo.events) == 1


def test_redelivered_message_is_idempotent():
    repo, runtime = FakeRepo(live_policy()), EdgeRuntime()
    recognizer = FakeRecognizer([{"person_id": "p-1", "display_name": "A", "score": 0.7}])
    msg = message()
    run(runtime, recognizer, repo, msg)
    assert run(runtime, recognizer, repo, msg) == {"status": "accepted", "duplicate": True}
    assert len(repo.events) == 1


def test_unknown_after_hours_alerts_once_with_temp_id():
    repo, runtime = FakeRepo(live_policy()), EdgeRuntime()
    recognizer = FakeRecognizer([{"person_id": "p-1", "display_name": "A", "score": 0.1}])
    run(runtime, recognizer, repo, message())
    event = repo.events[-1]
    assert event["outcome"] == "unknown" and event["alert"] is True and event["temp_id"].startswith("U-")


def test_shadow_mode_never_alerts():
    repo, runtime = FakeRepo(live_policy(shadow_mode=True)), EdgeRuntime()
    recognizer = FakeRecognizer([{"person_id": "p-1", "display_name": "A", "score": 0.1}])
    run(runtime, recognizer, repo, message())
    assert repo.events[-1]["alert"] is False


def test_unconfigured_camera_defaults_to_shadow_mode():
    repo, runtime = FakeRepo(None), EdgeRuntime()
    recognizer = FakeRecognizer([{"person_id": "p-1", "display_name": "A", "score": 0.1}])
    run(runtime, recognizer, repo, message())
    assert repo.events[-1]["alert"] is False


def test_attendance_marks_only_after_two_live_crops():
    repo, runtime, attendance = FakeRepo(live_policy()), EdgeRuntime(), FakeAttendance()
    recognizer = FakeRecognizer([{"person_id": "student-1", "display_name": "S", "score": 0.7}],
                                liveness=["live", "live"])
    ctx = {"context_jpeg_b64": jpeg((256, 256, 3)), "context_bbox": [80, 80, 176, 176]}
    run(runtime, recognizer, repo, message(**ctx), purpose="attendance", attendance=attendance)
    assert repo.events[-1]["outcome"] == "review" and attendance.marked == []
    run(runtime, recognizer, repo, message(kind="best", **ctx), purpose="attendance", attendance=attendance)
    assert repo.events[-1]["outcome"] == "known" and attendance.marked == ["student-1"]
    assert recognizer.searches[-1] == ["student-1"]  # search limited to the class roster


def test_attendance_spoof_blocks_mark_and_alerts():
    repo, runtime, attendance = FakeRepo(live_policy()), EdgeRuntime(), FakeAttendance()
    recognizer = FakeRecognizer([{"person_id": "student-1", "display_name": "S", "score": 0.7}],
                                liveness=["spoof", "spoof"])
    ctx = {"context_jpeg_b64": jpeg((256, 256, 3)), "context_bbox": [80, 80, 176, 176]}
    for kind in ("early", "best"):
        run(runtime, recognizer, repo, message(kind=kind, **ctx), purpose="attendance", attendance=attendance)
    event = repo.events[-1]
    assert event["outcome"] == "spoof_suspected" and event["alert"] is True
    assert event["person_id"] is None and attendance.marked == []


def test_attendance_without_context_fails_closed():
    repo, runtime, attendance = FakeRepo(live_policy()), EdgeRuntime(), FakeAttendance()
    recognizer = FakeRecognizer([{"person_id": "student-1", "display_name": "S", "score": 0.9}])
    for kind in ("early", "best", "final"):
        run(runtime, recognizer, repo, message(kind=kind), purpose="attendance", attendance=attendance)
    assert attendance.marked == [] and repo.events[-1]["outcome"] == "review"


def test_attendance_camera_without_class_is_ignored():
    repo, runtime = FakeRepo(live_policy(), session=None), EdgeRuntime()
    recognizer = FakeRecognizer([{"person_id": "p", "display_name": "S", "score": 0.9}])
    result = run(runtime, recognizer, repo, message(), purpose="attendance")
    assert result["ignored"] == "no_active_session" and repo.events == []


def test_wrong_camera_and_alignment_are_rejected():
    repo, runtime = FakeRepo(live_policy()), EdgeRuntime()
    recognizer = FakeRecognizer([])
    with pytest.raises(DomainError) as caught:
        run(runtime, recognizer, repo, message(camera_id=str(uuid.uuid4())))
    assert caught.value.status_code == 403
    with pytest.raises(DomainError) as caught:
        run(runtime, recognizer, repo, message(align_version="other"))
    assert caught.value.status_code == 409


def test_non_aligned_crop_is_rejected():
    repo, runtime = FakeRepo(live_policy()), EdgeRuntime()
    with pytest.raises(DomainError) as caught:
        run(runtime, FakeRecognizer([]), repo, message(crop_jpeg_b64=jpeg((200, 200, 3))))
    assert caught.value.status_code == 422


def test_events_never_carry_embeddings_or_images():
    repo, runtime = FakeRepo(live_policy()), EdgeRuntime()
    run(runtime, FakeRecognizer([{"person_id": "p", "display_name": "A", "score": 0.7}]), repo, message())
    for value in repo.events[0].values():
        assert not isinstance(value, (np.ndarray, bytes, list))


def test_every_revision_is_announced_without_tenant_secrets_or_vectors():
    import json
    repo, runtime = FakeRepo(live_policy()), EdgeRuntime()
    run(runtime, FakeRecognizer([{"person_id": "p", "display_name": "A", "score": 0.7}]), repo, message())
    payload = json.loads(repo.notifications[0])
    assert payload["organization_id"] == "org-1"
    assert payload["event"]["event_id"] == repo.events[0]["event_id"]
    assert "embedding_quality" not in payload["event"] and "organization_id" not in payload["event"]
