import pickle

import cv2
import numpy as np
import pytest

from fqa import data, metrics, models, paths


def test_threshold_at_far_is_tightest_valid_threshold():
    rng = np.random.default_rng(1)
    neg = rng.normal(0, 0.1, 50_000).astype(np.float32)
    for far in (1e-1, 1e-2, 1e-3):
        thr = metrics.threshold_at_far(neg, far)
        assert np.mean(neg >= thr) <= far
        # one step lower admits more than the target would allow
        lower = np.max(neg[neg < thr])
        assert np.mean(neg >= lower) > far or np.isclose(np.mean(neg >= lower), far)


def test_tar_at_far_unresolvable_is_nan():
    neg = np.linspace(-1, 0, 3000)
    pos = np.linspace(0.2, 1, 3000)
    assert np.isnan(metrics.tar_at_far(pos, neg, 1e-3))      # 3 expected accepts < MIN_TAIL
    assert metrics.tar_at_far(pos, neg, 1e-2) == pytest.approx(1.0)


def test_kfold_accuracy_perfect_separation():
    scores = np.r_[np.full(500, 0.8), np.full(500, -0.2)]
    same = np.r_[np.ones(500, bool), np.zeros(500, bool)]
    fold = np.tile(np.arange(10), 100)
    acc, std = metrics.kfold_accuracy(scores, same, fold)
    assert acc == 1.0 and std == 0.0


def _synthetic_pairs(n_id=300, per_id=4, seed=0, noise=0.6):
    rng = np.random.default_rng(seed)
    centers = models.l2n(rng.normal(size=(n_id, 64)))
    labels = np.repeat(np.arange(n_id), per_id)
    emb = centers[labels] + noise * rng.normal(size=(len(labels), 64)) / 8
    ds = data.Dataset("syn", np.zeros((len(labels), 1, 1, 3), np.uint8), np.zeros((0, 2), np.int64),
                      np.zeros(0, bool), labels, np.full(len(labels), ""), np.ones(len(labels), bool),
                      np.arange(n_id).astype(str))
    return ds, emb.astype(np.float32)


def test_exhaustive_pairs_and_cross_calibration():
    paths.ensure_dirs()
    ds, emb = _synthetic_pairs()
    pairs = metrics.build_pairs(ds, "exhaustive", max_impostors=200_000, folds=5, seed=3)
    assert np.all(ds.labels[pairs.a[pairs.same]] == ds.labels[pairs.b[pairs.same]])
    assert np.all(ds.labels[pairs.a[~pairs.same]] != ds.labels[pairs.b[~pairs.same]])
    assert pairs.same.sum() == 300 * 6                       # C(4,2) genuine pairs per identity
    used = pairs.fold >= 0
    assert np.all(metrics.build_pairs(ds, "exhaustive", 200_000, 5, 3).a == pairs.a)  # cached = identical
    s = metrics.pair_scores(emb, pairs)
    res = metrics.cross_calibrated_rates(s, {"ref": s, "same": s.copy()}, pairs, 1e-2)
    assert res["ref"]["fa"] == res["same"]["fa"]
    assert res["ref"]["far"] == pytest.approx(1e-2, rel=0.25)  # out-of-fold, close to target
    assert used.any()


def test_paired_bootstrap_identical_models_have_zero_delta():
    paths.ensure_dirs()
    ds, emb = _synthetic_pairs(seed=5)
    pairs = metrics.build_pairs(ds, "exhaustive", max_impostors=100_000, folds=5, seed=9)
    s = metrics.pair_scores(emb, pairs)
    boot = metrics.paired_bootstrap(pairs, {"a": s, "b": s.copy()}, thresholds=(0.4,), fars=(1e-2,), n_boot=30)
    for key in boot["a"]:
        assert np.allclose(boot["a"][key], boot["b"][key], equal_nan=True)
    point_far = np.mean(s[~pairs.same] >= 0.4)
    assert np.median(boot["a"]["far@0.4000"]) == pytest.approx(point_far, abs=0.02)


def test_cross_precision_scores_use_gallery_and_probe_models():
    ds, emb = _synthetic_pairs(n_id=20)
    pairs = metrics.Pairs(np.array([0]), np.array([1]), np.array([True]), np.array([0]),
                          np.array([0]), np.array([0]), "protocol")
    other = emb.copy(); other[1] = -other[1]
    assert metrics.pair_scores(emb, pairs, other)[0] == pytest.approx(-metrics.pair_scores(emb, pairs)[0], abs=1e-6)


def test_prepare_bin_roundtrip():
    import tempfile
    from pathlib import Path
    tmp_path = Path(tempfile.mkdtemp())
    rng = np.random.default_rng(0)
    imgs = [rng.integers(0, 255, (112, 112, 3), dtype=np.uint8) for _ in range(6)]
    bins = [cv2.imencode(".png", im)[1].tobytes() for im in imgs]
    path = tmp_path / "toy.bin"
    path.write_bytes(pickle.dumps((bins, [True, False, True])))
    ds = data.prepare_bin(path, "toy")
    assert ds.faces.shape == (6, 112, 112, 3)
    assert np.array_equal(ds.faces[3], imgs[3])               # lossless, BGR preserved
    assert ds.pairs.tolist() == [[0, 1], [2, 3], [4, 5]]
    assert ds.issame.tolist() == [True, False, True]


def test_preprocess_matches_backend_formula():
    face = np.random.default_rng(0).integers(0, 255, (112, 112, 3), dtype=np.uint8)
    # backend/src/recognizer.py extract_raw_embedding
    rgb = cv2.cvtColor(face, cv2.COLOR_BGR2RGB)
    expected = (np.transpose(rgb, (2, 0, 1)).astype(np.float32) - 127.5) / 128.0
    assert np.allclose(models.preprocess(face[None], 127.5, 128.0)[0], expected)
