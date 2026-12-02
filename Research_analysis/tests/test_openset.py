import numpy as np

from fqa import openset


def _proto(n_id, probe_owner):
    return openset.Protocol(np.arange(n_id), np.arange(n_id), np.arange(n_id),
                            np.arange(len(probe_owner)), np.asarray(probe_owner))


def _row(rows, policy, t, m=0.0):
    return next(r for r in rows if r["policy"] == policy and np.isclose(r["threshold"], t) and np.isclose(r["margin"], m))


def test_visitor_resembling_a_student_is_marked_only_by_closed_search():
    # 3 identities, roster will be everyone except identity 2 in some trials.
    # Probe 0: genuine of id 0 (clear). Probe 1: visitor whose best match is id 2 (0.9)
    # but who also scores 0.6 with id 1.
    scores = np.array([[0.9, 0.1, 0.1],
                       [0.1, 0.6, 0.9]], np.float32)
    proto = _proto(3, [0, -1])
    rows = openset.simulate(scores, proto, roster_size=2, trials=200, probes_per_type=1,
                            thresholds=[0.5], margins=(0.0, 0.05))
    closed, open_ = _row(rows, "closed", 0.5), _row(rows, "open", 0.5)
    # Closed search marks the visitor whenever id 1 is on the roster and id 2 is not.
    assert closed["false_mark_rate_visitor"] > 0.2
    # Open search sees id 2 is the best match; it is off-roster in those trials -> no mark.
    assert open_["false_mark_rate_visitor"] < closed["false_mark_rate_visitor"]


def test_margin_blocks_ambiguous_genuine_match():
    scores = np.array([[0.62, 0.60, 0.0],      # ambiguous genuine of id 0
                       [0.90, 0.10, 0.0]], np.float32)
    proto = _proto(3, [0, 0])
    rows = openset.simulate(scores, proto, roster_size=3, trials=50, probes_per_type=0,
                            thresholds=[0.5], margins=(0.0, 0.05))
    no_margin, margin = _row(rows, "open_margin", 0.5, 0.0), _row(rows, "open_margin", 0.5, 0.05)
    assert margin["correct_mark_rate"] < no_margin["correct_mark_rate"]
    assert margin["wrong_person_mark_rate"] == 0.0


def test_margin_equal_to_gap_passes_like_backend():
    # backend meets_margin: 0.45 - 0.40 counts as meeting a 0.05 margin
    # float64, as Qdrant scores reach the backend as Python floats; in float32 the
    # gap is 0.04999998 and the backend would (correctly) reject it too.
    scores = np.array([[0.45, 0.40]], np.float64)
    proto = _proto(2, [0])
    rows = openset.simulate(scores, proto, roster_size=2, trials=5, probes_per_type=0,
                            thresholds=[0.4], margins=(0.05,))
    assert _row(rows, "open_margin", 0.4, 0.05)["correct_mark_rate"] == 1.0


def test_identity_scores_take_best_template():
    g = np.eye(4, dtype=np.float32)
    proto = openset.Protocol(np.arange(2), np.array([0, 1, 2]), np.array([0, 0, 1]), np.array([3, 0]), np.array([1, 0]))
    probe = g.copy(); probe[3] = [0.0, 0.6, 0.8, 0.0]
    s = openset.identity_scores(g, probe, proto)
    assert s.shape == (2, 2)
    assert np.isclose(s[0, 0], 0.6) and np.isclose(s[0, 1], 0.8)
