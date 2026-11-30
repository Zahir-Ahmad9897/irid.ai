"""Central-node processing of one edge crop (SRS sections 4.3, 4.4 and 10).

Flow per crop: freshness + idempotency -> decode -> flip-fused embedding ->
track fusion -> top-2 identity search -> Known/Unknown/Review decision ->
(attendance cameras) liveness vote + attendance mark -> event revision ->
alert decision -> persist + publish. Only decisions are stored, never crops
or embeddings.
"""
from __future__ import annotations

import base64
import binascii
import logging
import os
from dataclasses import dataclass, field, replace
from datetime import datetime, time, timezone

import cv2
import numpy as np

from api.core.errors import DomainError
from api.repositories import attendance as attendance_repo
from api.repositories import edge as edge_repo
from src.config import ATTENDANCE_MIN_AGREEING_FRAMES, ATTENDANCE_MIN_MARGIN
from src.edge.alerts import DEFAULT_AFTER_HOURS_END, DEFAULT_AFTER_HOURS_START, should_alert
from src.edge.broker import EventBroker
from src.edge.contract import ALIGN_VERSION, CropMessage, check_freshness
from src.edge.decision import Candidate, Decision, DecisionPolicy, Outcome, decide, select_policy
from src.edge.fusion import flip_fused_embedding
from src.edge.liveness_vote import vote
from src.edge.notify_listener import encode as encode_notification
from src.edge.tracks import TrackRegistry, TrackState
from src.edge.unknowns import UnknownRegistry

logger = logging.getLogger(__name__)

ALIGNED_SHAPE = (112, 112, 3)
MAX_CONTEXT_SIDE = 512


def _env_flag(name: str, default: str) -> bool:
    return os.getenv(name, default).strip().lower() == "true"


@dataclass
class EdgeRuntime:
    """Process-wide state for the central node; created once at startup."""
    tracks: TrackRegistry = field(default_factory=TrackRegistry)
    unknowns: UnknownRegistry = field(default_factory=UnknownRegistry)
    broker: EventBroker = field(default_factory=EventBroker)
    flip_fusion: bool = field(default_factory=lambda: _env_flag("EDGE_FLIP_FUSION", "true"))
    # 0 disables the gate until a site calibrates it (SRS FR-RECOG-003).
    min_embedding_norm: float = field(default_factory=lambda: float(os.getenv("EDGE_MIN_EMBEDDING_NORM", "0")))
    site_timezone: str = field(default_factory=lambda: os.getenv("EDGE_SITE_TIMEZONE", "UTC"))


def _decode_jpeg(data_b64: str, *, label: str) -> np.ndarray:
    try:
        raw = base64.b64decode(data_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise DomainError(422, f"{label} is not valid base64.") from exc
    image = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise DomainError(422, f"{label} is not a decodable image.")
    return image


def decode_aligned_crop(data_b64: str) -> np.ndarray:
    image = _decode_jpeg(data_b64, label="Aligned crop")
    if image.shape != ALIGNED_SHAPE:
        raise DomainError(422, "Aligned crop must be 112x112 BGR.")
    return image


def decode_context_crop(data_b64: str, bbox: list[int]) -> np.ndarray:
    image = _decode_jpeg(data_b64, label="Context crop")
    height, width = image.shape[:2]
    if max(height, width) > MAX_CONTEXT_SIDE:
        raise DomainError(422, "Context crop is too large.")
    x1, y1, x2, y2 = bbox
    if x2 > width or y2 > height:
        raise DomainError(422, "context_bbox lies outside the context crop.")
    return image


def _policies(row) -> tuple[DecisionPolicy, DecisionPolicy | None]:
    if row is None:
        return DecisionPolicy(), None
    day = DecisionPolicy(row["t_high"], row["t_low"], row["margin"])
    night = None
    if row["night_t_high"] is not None:
        night = DecisionPolicy(row["night_t_high"], row["night_t_low"], row["night_margin"])
    return day, night


def _local_time(zone: str, now: datetime) -> time:
    try:
        from zoneinfo import ZoneInfo
        return now.astimezone(ZoneInfo(zone)).time()
    except Exception:  # missing tzdata: fall back to UTC rather than failing ingest
        return now.astimezone(timezone.utc).time()


def _candidates(ranked: list[dict]) -> tuple[Candidate | None, Candidate | None]:
    items = [Candidate(r["person_id"], r["display_name"], r["score"]) for r in ranked[:2]]
    return (items[0] if items else None), (items[1] if len(items) > 1 else None)


def process_crop(runtime: EdgeRuntime, recognizer, device: dict, message: CropMessage, *,
                 now: datetime | None = None, repo=edge_repo, attendance=attendance_repo) -> dict:
    """Process one crop for an authenticated device. Runs in a worker thread."""
    now = now or datetime.now(timezone.utc)
    org = device["organization_id"]
    if message.camera_id != device["camera_id"]:
        raise DomainError(403, "This device is not registered for that camera.")
    if message.align_version != ALIGN_VERSION:
        raise DomainError(409, "Edge alignment version does not match the central model.")
    try:
        check_freshness(message.captured_at, now)
    except ValueError as exc:
        raise DomainError(422, str(exc)) from exc
    if not repo.claim_message(message.message_id, org, device["id"]):
        return {"status": "accepted", "duplicate": True}
    # FR-ATTEND-EDGE-003: a claim is only final once the crop was processed. If
    # processing fails with a server error, release it so the edge's retry is
    # handled instead of being acknowledged as a duplicate and lost.
    try:
        return _process_claimed(runtime, recognizer, device, message, now, repo, attendance)
    except DomainError as exc:
        if exc.status_code >= 500:
            _release(repo, message.message_id, org)
        raise
    except Exception:
        _release(repo, message.message_id, org)
        raise


def _release(repo, message_id: str, org: str) -> None:
    try:
        repo.release_message(message_id, org)
    except Exception:  # keep the original failure; the edge retry will be seen as a duplicate
        logger.exception("edge_message_release_failed tenant=%s", org)


def _process_claimed(runtime: EdgeRuntime, recognizer, device: dict, message: CropMessage,
                     now: datetime, repo, attendance) -> dict:
    org = device["organization_id"]
    purpose = device["purpose"]
    is_attendance = purpose == "attendance"
    session_id = roster = None
    if is_attendance:
        session_id = repo.find_active_session(device["camera_id"], org, message.captured_at)
        if session_id is None:
            # No class was running in this room when the crop was captured:
            # attendance cameras do not act as security cameras.
            return {"status": "accepted", "ignored": "no_active_session"}
        roster = attendance.get_roster_person_ids(session_id)

    crop = decode_aligned_crop(message.crop_jpeg_b64)
    embedding, quality = flip_fused_embedding(recognizer.extract_raw_embedding, crop, enabled=runtime.flip_fusion)
    liveness_status = None
    if is_attendance:
        if message.context_jpeg_b64 is None:
            liveness_status = "uncertain"  # fail closed: no context, no attendance
        else:
            context = decode_context_crop(message.context_jpeg_b64, message.context_bbox)
            liveness_status = recognizer.evaluate_liveness_crop(context, message.context_bbox).status

    policy_row = repo.get_camera_policy(device["camera_id"], org)
    day, night = _policies(policy_row)
    policy = select_policy(day, night, message.night_mode)
    if is_attendance and policy.margin < ATTENDANCE_MIN_MARGIN:
        # FR-ATTEND-MATCH-001: a camera policy may be stricter than the server
        # attendance margin, never looser (same floor as the teacher-device path; SQA D5).
        policy = replace(policy, margin=ATTENDANCE_MIN_MARGIN)

    state = runtime.tracks.get_or_create(org, device["camera_id"], message.track_id)
    with state.lock:
        # FR-ATTEND-TRACK-016 x EDGE-003: a retried message (claim released after
        # a failure) re-runs processing, but its votes were already counted.
        if session_id is not None:
            runtime.tracks.bind_session(state, session_id)
        fresh = runtime.tracks.first_count(state, message.message_id)
        low_quality = runtime.min_embedding_norm > 0 and quality < runtime.min_embedding_norm
        if not low_quality:
            added = runtime.tracks.add_sample(state, embedding, quality)
            if not added and message.kind == "final":
                # The edge re-sends its best crop as `final` when nothing better came:
                # the same pixels under a new message id are not a second frame for
                # liveness or agreement (SQA D2).
                fresh = False
        if liveness_status is not None and fresh:
            state.liveness.append(liveness_status)
        if not state.samples:
            if message.kind != "final":
                return {"status": "accepted", "skipped": "low_quality"}
            decision_outcome, decision = Outcome.REVIEW.value, None
            candidate = None
        else:
            # FR-ATTEND-MATCH-001: rank against the whole organization gallery so
            # the margin is measured against every identity, then accept only
            # roster members. A non-roster person is never named in class.
            ranked = recognizer.rank_identities(org, state.fused(), limit=2)
            decision = decide(policy, *_candidates(ranked))
            if roster is not None and decision.person_id is not None and decision.person_id not in set(roster):
                decision = Decision(Outcome.UNKNOWN, None, None, decision.similarity, decision.margin)
            decision_outcome = decision.outcome.value
            # FR-ATTEND-EDGE-010: remember the most likely roster student for a
            # Review, so the teacher sees "possibly <name>". Never a mark by itself.
            top = ranked[0] if ranked else None
            candidate = (top["person_id"] if roster is not None and top is not None
                         and top["person_id"] in set(roster) and float(top["score"]) >= policy.t_low else None)
        return _finish(runtime, state, device, message, policy_row, decision, decision_outcome,
                       quality, session_id, now, repo, attendance, candidate=candidate, fresh=fresh)


def _finish(runtime, state: TrackState, device, message, policy_row, decision, outcome, quality,
            session_id, now, repo, attendance, candidate: str | None = None, fresh: bool = True) -> dict:
    org = device["organization_id"]
    is_attendance = device["purpose"] == "attendance"
    person_id = decision.person_id if decision else None
    display_name = decision.display_name if decision else None
    live = None
    if is_attendance:
        live = vote(state.liveness)
        if live == "spoof":
            outcome, person_id, display_name = Outcome.SPOOF_SUSPECTED.value, None, None
        elif outcome == Outcome.KNOWN.value and live != "live":
            # Recognized but not yet proven live: wait for more crops, then Review.
            outcome, person_id, display_name = Outcome.REVIEW.value, None, None

    attendance_marked_now = False
    if not fresh:
        pass  # a retry neither adds to nor resets the agreement it already counted
    elif is_attendance and outcome == Outcome.KNOWN.value:
        if state.agreeing_person == person_id:
            state.agreeing_crops += 1
        else:
            state.agreeing_person, state.agreeing_crops = person_id, 1
    elif is_attendance:
        state.agreeing_person, state.agreeing_crops = None, 0
    if (is_attendance and outcome == Outcome.KNOWN.value and not state.attendance_marked
            and state.agreeing_crops >= ATTENDANCE_MIN_AGREEING_FRAMES):
        marked = attendance.mark_live_match(session_id, org, person_id, decision.similarity,
                                            seen_at=message.captured_at)
        if marked is None:
            return {"status": "accepted", "ignored": "session_ended"}
        state.attendance_marked = attendance_marked_now = bool(marked)

    previous = (state.outcome, state.person_id, state.temp_id)
    temp_id = None
    if outcome == Outcome.UNKNOWN.value and not is_attendance:
        temp_id = runtime.unknowns.resolve(org, state.fused())

    changed = (outcome, person_id, temp_id) != previous
    state.temp_id = temp_id
    if state.revision and not changed and not attendance_marked_now:
        return {"status": "accepted", "event_id": state.event_id, "revision": state.revision, "changed": False}

    # Only an attendance Review keeps a candidate (DB CHECK in migration 142).
    candidate_person_id = candidate if is_attendance and outcome == Outcome.REVIEW.value else None
    restricted = bool(policy_row["restricted"]) if policy_row else False
    shadow = bool(policy_row["shadow_mode"]) if policy_row else True
    window_start = policy_row["alert_start"] if policy_row else DEFAULT_AFTER_HOURS_START
    window_end = policy_row["alert_end"] if policy_row else DEFAULT_AFTER_HOURS_END
    alert = (not shadow and not state.alerted and should_alert(
        purpose=device["purpose"], outcome=outcome, restricted=restricted,
        local_time=_local_time(runtime.site_timezone, now), window_start=window_start, window_end=window_end,
    ))
    state.alerted = state.alerted or alert
    state.revision += 1
    state.outcome, state.person_id = outcome, person_id

    event = {
        "event_id": state.event_id, "organization_id": org, "camera_id": device["camera_id"],
        "department_id": device.get("department_id"), "track_id": message.track_id,
        "revision": state.revision, "outcome": outcome, "person_id": person_id,
        "display_name": display_name, "temp_id": temp_id,
        "similarity": decision.similarity if decision else None,
        "margin": decision.margin if decision else None,
        "embedding_quality": round(quality, 4), "liveness": live, "night_mode": message.night_mode,
        "alert": alert, "attendance_session_id": session_id, "attendance_marked": state.attendance_marked,
        "candidate_person_id": candidate_person_id,
        "review_state": "pending" if outcome in {Outcome.REVIEW.value, Outcome.SPOOF_SUSPECTED.value} else "none",
        "captured_at": message.captured_at,
    }
    # The candidate is a hint for the class teacher, not a security-feed identification.
    public = {k: v for k, v in event.items()
              if k not in {"organization_id", "embedding_quality", "candidate_person_id"}}
    public.update(camera_name=device.get("camera_name"), camera_purpose=device["purpose"],
                  captured_at=message.captured_at.isoformat(), decided_at=now.isoformat())
    # Delivered to live operators by every backend's LISTEN thread (src/edge/notify_listener.py).
    repo.upsert_event(event, encode_notification(org, public))
    logger.info("edge_event tenant=%s camera=%s event=%s rev=%s outcome=%s alert=%s",
                org, device["camera_id"], state.event_id, state.revision, outcome, alert)
    return {"status": "accepted", "event_id": state.event_id, "revision": state.revision, "changed": True}
