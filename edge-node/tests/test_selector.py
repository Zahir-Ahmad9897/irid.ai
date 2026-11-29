from dataclasses import dataclass

from ssms_edge.selector import CropSelector


@dataclass
class C:
    score: float
    name: str = ""


def _pass(sel, duration, scores, fps=10, track="t", gate=lambda i: True):
    out = []
    n = int(duration * fps)
    for i in range(n):
        now = i / fps
        cand = C(scores[i % len(scores)], f"c{i}") if gate(i) else None
        out += sel.update(track, 0.0, now, cand)
    out += sel.end(track)
    return out


def test_normal_pass_early_best_final_at_most_three():
    sel = CropSelector()
    out = _pass(sel, 2.5, [0.5, 0.7, 0.6, 0.9, 0.4])
    kinds = [k for k, _ in out]
    assert kinds == ["early", "best", "final"]
    assert out[0][1].name == "c0"
    # best is the highest candidate collected after early, up to t=1.0
    assert out[1][1].score == 0.9


def test_short_pass_early_and_final():
    sel = CropSelector()
    out = _pass(sel, 0.5, [0.5, 0.8, 0.6])
    assert [k for k, _ in out] == ["early", "final"]
    assert out[1][1].score == 0.8


def test_single_frame_final_reuses_overall_best():
    sel = CropSelector()
    out = sel.update("t", 0.0, 0.0, C(0.7, "only")) + sel.end("t")
    assert [(k, c.name) for k, c in out] == [("early", "only"), ("final", "only")]


def test_long_stay_repeats_best_every_3s():
    sel = CropSelector(best_after_s=1.0, best_every_s=3.0)
    out = _pass(sel, 7.5, [0.5, 0.6])
    kinds = [k for k, _ in out]
    assert kinds == ["early", "best", "best", "best", "final"]  # best at 1.0, 4.0, 7.0


def test_no_passing_candidate_sends_nothing():
    sel = CropSelector()
    assert _pass(sel, 3.0, [0.5], gate=lambda i: False) == []


def test_best_waits_for_visibility_even_with_late_first_candidate():
    sel = CropSelector()
    # face passes the gate only from t=0.8 on; track first seen at t=0
    out = _pass(sel, 1.5, [0.6, 0.7], gate=lambda i: i >= 8)
    assert [k for k, _ in out] == ["early", "best", "final"]


def test_tracks_are_independent():
    sel = CropSelector()
    a = sel.update("a", 0.0, 0.0, C(0.5))
    b = sel.update("b", 0.0, 0.0, C(0.6))
    assert a[0][0] == b[0][0] == "early"
    assert sel.end("a")[0][1].score == 0.5
    assert sel.end("unknown") == []
