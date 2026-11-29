"""Pure edge-domain rules: decision invariant, fusion, liveness vote, alerts, tracks, contract."""
import random
from datetime import datetime, time, timedelta, timezone

import numpy as np
import pytest
from pydantic import ValidationError

from src.edge.alerts import in_window, should_alert
from src.edge.contract import CropMessage, check_freshness
from src.edge.decision import Candidate, DecisionPolicy, Outcome, decide, select_policy
from src.edge.fusion import flip_fused_embedding, fuse_track, l2_normalize
from src.edge.liveness_vote import vote
from src.edge.tracks import MAX_SAMPLES_PER_TRACK, TrackRegistry
from src.edge.unknowns import UnknownRegistry


# ---- decision (INV-RECOG-001) -------------------------------------------------

def test_known_requires_threshold_and_margin_property():
    """Seeded property test over 5,000 random score pairs and policies."""
    rng = random.Random(1234)
    for _ in range(5000):
        t_high = rng.uniform(0.3, 0.8)
        policy = DecisionPolicy(t_high, rng.uniform(0.0, t_high - 1e-6), rng.uniform(0.0, 0.3))
        s1 = rng.uniform(-1, 1)
        s2 = rng.uniform(-1, s1) if rng.random() < 0.8 else None
        top2 = Candidate("p2", "B", s2) if s2 is not None else None
        result = decide(policy, Candidate("p1", "A", s1), top2)
        if result.outcome is Outcome.KNOWN:
            assert s1 >= policy.t_high
            assert s2 is None or s1 - s2 >= policy.margin
            assert result.person_id == "p1"
        else:
            assert result.person_id is None
        if s1 < policy.t_low:
            assert result.outcome is Outcome.UNKNOWN


def test_look_alike_goes_to_review_not_known():
    policy = DecisionPolicy(0.40, 0.28, 0.05)
    result = decide(policy, Candidate("a", "A", 0.62), Candidate("b", "B", 0.60))
    assert result.outcome is Outcome.REVIEW and result.person_id is None


def test_empty_gallery_is_unknown():
    assert decide(DecisionPolicy(), None, None).outcome is Outcome.UNKNOWN


@pytest.mark.parametrize("args", [(0.2, 0.1, 0.05), (0.4, 0.5, 0.05), (0.4, 0.2, 0.5), (0.4, float("nan"), 0.05)])
def test_unsafe_policies_are_rejected(args):
    with pytest.raises(ValueError):
        DecisionPolicy(*args)


def test_same_identity_cannot_be_both_candidates():
    with pytest.raises(ValueError):
        decide(DecisionPolicy(), Candidate("a", "A", 0.7), Candidate("a", "A", 0.6))


def test_night_profile_only_applies_in_night_mode():
    day, night = DecisionPolicy(0.4, 0.28, 0.05), DecisionPolicy(0.5, 0.3, 0.08)
    assert select_policy(day, night, True) is night
    assert select_policy(day, night, False) is day
    assert select_policy(day, None, True) is day


# ---- fusion -------------------------------------------------------------------

def test_flip_fusion_is_normalized_and_reports_raw_norm():
    def raw_embed(image):
        return np.array([3.0, 4.0]) if image[0, 0, 0] == 1 else np.array([4.0, 3.0])

    crop = np.zeros((2, 2, 3), dtype=np.uint8)
    crop[0, 0, 0] = 1
    vector, quality = flip_fused_embedding(raw_embed, crop)
    assert quality == pytest.approx(5.0)
    assert np.linalg.norm(vector) == pytest.approx(1.0)
    assert vector[0] == pytest.approx(vector[1])


def test_track_fusion_uses_best_quality_samples():
    good, bad = l2_normalize(np.array([1.0, 0.0])), l2_normalize(np.array([0.0, 1.0]))
    fused = fuse_track([(good, 30.0), (good, 29.0), (bad, 1.0)], best_k=2)
    assert fused == pytest.approx([1.0, 0.0])


def test_zero_embedding_is_rejected():
    with pytest.raises(ValueError):
        l2_normalize(np.zeros(4))


# ---- liveness vote --------------------------------------------------------------

@pytest.mark.parametrize("statuses,expected", [
    (["live"], "uncertain"), (["live", "live"], "live"), (["live", "spoof", "live"], "live"),
    (["spoof", "spoof", "live"], "spoof"), (["uncertain", "live", "uncertain"], "uncertain"),
    (["spoof", "spoof", "live", "live", "live"], "live"),  # only the last 3 count
])
def test_two_of_three_vote(statuses, expected):
    assert vote(statuses) == expected


# ---- alerts ---------------------------------------------------------------------

def test_after_hours_window_crosses_midnight():
    start, end = time(22, 0), time(6, 0)
    assert in_window(time(23, 30), start, end) and in_window(time(5, 59), start, end)
    assert not in_window(time(12, 0), start, end)


@pytest.mark.parametrize("purpose,outcome,restricted,clock,expected", [
    ("interior", "unknown", False, time(12, 0), False),
    ("interior", "unknown", False, time(23, 0), True),
    ("entrance", "unknown", True, time(12, 0), True),
    ("entrance", "known", True, time(23, 0), False),
    ("entrance", "review", True, time(23, 0), False),
    ("attendance", "unknown", True, time(23, 0), False),
    ("attendance", "spoof_suspected", False, time(10, 0), True),
])
def test_alert_policy(purpose, outcome, restricted, clock, expected):
    assert should_alert(purpose=purpose, outcome=outcome, restricted=restricted, local_time=clock) is expected


# ---- tracks and unknowns ----------------------------------------------------------

def test_track_registry_is_bounded_and_expires():
    clock = [0.0]
    registry = TrackRegistry(ttl_seconds=10, max_tracks=3, clock=lambda: clock[0])
    first = registry.get_or_create("org", "cam", "t1")
    assert registry.get_or_create("org", "cam", "t1") is first
    for name in ("t2", "t3", "t4"):
        registry.get_or_create("org", "cam", name)
    assert len(registry) == 3
    clock[0] = 100.0
    registry.get_or_create("org", "cam", "t5")
    assert len(registry) == 1


def test_resent_crop_is_not_fused_twice():
    state = TrackRegistry().get_or_create("org", "cam", "t")
    vector = l2_normalize(np.array([1.0, 2.0, 3.0]))
    TrackRegistry.add_sample(state, vector, 20.0)
    TrackRegistry.add_sample(state, vector.copy(), 20.0)
    assert len(state.samples) == 1


def test_track_keeps_only_best_samples():
    state = TrackRegistry().get_or_create("org", "cam", "t")
    rng = np.random.default_rng(7)
    for quality in range(MAX_SAMPLES_PER_TRACK + 5):
        TrackRegistry.add_sample(state, l2_normalize(rng.normal(size=16)), float(quality))
    assert len(state.samples) == MAX_SAMPLES_PER_TRACK
    assert min(q for _, q in state.samples) == 5.0


def test_unknowns_link_same_face_and_isolate_tenants():
    clock = [0.0]
    registry = UnknownRegistry(window_seconds=600, link_similarity=0.45, clock=lambda: clock[0])
    face = l2_normalize(np.array([1.0, 0.1, 0.0]))
    other = l2_normalize(np.array([0.0, 0.0, 1.0]))
    temp = registry.resolve("org-a", face)
    assert registry.resolve("org-a", face) == temp
    assert registry.resolve("org-a", other) != temp
    assert registry.resolve("org-b", face) != temp
    clock[0] = 601.0
    assert registry.resolve("org-a", face) != temp


# ---- contract ---------------------------------------------------------------------

def _message(**overrides):
    base = {
        "message_id": "6f1d3c1e-1b0a-4d7e-9b7f-2a4c9e0d1f11", "schema": "crop.v1",
        "camera_id": "7a2b4c6d-8e9f-4a1b-9c2d-3e4f5a6b7c8d", "track_id": "1700000000-1", "kind": "early",
        "captured_at": "2026-11-29T10:00:00+00:00", "crop_jpeg_b64": "A" * 32,
        "quality": {"det_score": 0.9, "face_px": 120, "yaw": 5.0, "pitch": 2.0, "blur": 150.0},
        "align_version": "arcface-5pt-112-v1",
    }
    base.update(overrides)
    return base


def test_contract_accepts_a_valid_message():
    assert CropMessage.model_validate(_message()).kind == "early"


@pytest.mark.parametrize("overrides", [
    {"schema": "crop.v2"}, {"kind": "frame"}, {"captured_at": "2026-11-29T10:00:00"},
    {"context_jpeg_b64": "B" * 32}, {"context_bbox": [10, 10, 5, 5], "context_jpeg_b64": "B" * 32},
    {"track_id": "bad id with spaces"}, {"unexpected": 1}, {"crop_jpeg_b64": "A" * (200 * 1024)},
])
def test_contract_rejects_bad_messages(overrides):
    with pytest.raises(ValidationError):
        CropMessage.model_validate(_message(**overrides))


def test_freshness_rejects_old_and_future_crops():
    now = datetime(2026, 11, 29, 10, 0, tzinfo=timezone.utc)
    check_freshness(now - timedelta(minutes=5), now)
    with pytest.raises(ValueError):
        check_freshness(now - timedelta(minutes=20), now)
    with pytest.raises(ValueError):
        check_freshness(now + timedelta(minutes=10), now)
