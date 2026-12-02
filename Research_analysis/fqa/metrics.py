"""Verification metrics with explicit resolution limits and paired bootstrap CIs.

Conventions
-----------
* Scores are cosine similarities of L2-normalised embeddings; a pair is accepted when
  score >= threshold (same rule as backend `_identify_embedding`).
* FAR (= FMR) and FRR (= FNMR) are computed on the given pairs. A FAR target t is only
  *resolvable* when there are at least `MIN_TAIL / t` impostor pairs; otherwise NaN is
  reported instead of an optimistic number.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

import numpy as np
from scipy import stats

from . import paths
from .data import Dataset
from .models import l2n

MIN_TAIL = 10  # need >= 10 expected impostor accepts at the target FAR


# ------------------------------------------------------------------ pairs

@dataclass
class Pairs:
    a: np.ndarray            # image index
    b: np.ndarray
    same: np.ndarray         # bool
    fold: np.ndarray         # int, -1 = not used for cross-calibration
    cluster_a: np.ndarray    # identity (or pair id) used by the cluster bootstrap
    cluster_b: np.ndarray
    protocol: str

    def __len__(self) -> int:
        return len(self.a)


def build_pairs(ds: Dataset, mode: str = "auto", max_impostors: int = 2_000_000,
                folds: int = 10, seed: int = 0) -> Pairs:
    """'protocol' = the dataset's official pairs; 'exhaustive' = all genuine pairs plus
    a fixed random sample of impostor pairs (needs identity labels). Pair sets are
    cached so every model is scored on exactly the same pairs (paired comparison)."""
    if mode == "auto":
        mode = "protocol" if ds.has_pairs else "exhaustive"
    cache = paths.DATA / f"{ds.name}.pairs-{mode}-{max_impostors}-{folds}-{seed}.npz"
    if cache.exists():
        z = np.load(cache)
        return Pairs(z["a"], z["b"], z["same"], z["fold"], z["ca"], z["cb"], mode)

    if mode == "protocol":
        a, b = ds.pairs[:, 0], ds.pairs[:, 1]
        same = ds.issame.astype(bool)
        n = len(a)
        fold = (np.arange(n) * folds // n).astype(np.int64)   # official order = official folds
        if ds.has_labels:
            ca, cb = ds.labels[a], ds.labels[b]
        else:  # no identities in .bin files: each pair is its own cluster
            ca = cb = np.arange(n)
    elif mode == "exhaustive":
        if not ds.has_labels:
            raise ValueError(f"{ds.name} has no identity labels; exhaustive pairs impossible.")
        rng = np.random.default_rng(seed)
        idx = np.flatnonzero(ds.valid)
        labels = ds.labels[idx]
        ga, gb = [], []
        order = np.argsort(labels, kind="stable")
        sorted_idx, sorted_lab = idx[order], labels[order]
        starts = np.flatnonzero(np.r_[True, sorted_lab[1:] != sorted_lab[:-1]])
        ends = np.r_[starts[1:], len(sorted_lab)]
        for s, e in zip(starts, ends):
            members = sorted_idx[s:e]
            if len(members) > 1:
                i, j = np.triu_indices(len(members), 1)
                ga.append(members[i]); gb.append(members[j])
        ga = np.concatenate(ga) if ga else np.zeros(0, np.int64)
        gb = np.concatenate(gb) if gb else np.zeros(0, np.int64)
        draw = int(max_impostors * 1.2) + 1000
        ia, ib = rng.choice(idx, draw), rng.choice(idx, draw)
        keep = ds.labels[ia] != ds.labels[ib]
        ia, ib = ia[keep][:max_impostors], ib[keep][:max_impostors]
        a, b = np.r_[ga, ia], np.r_[gb, ib]
        same = np.r_[np.ones(len(ga), bool), np.zeros(len(ia), bool)]
        ca, cb = ds.labels[a], ds.labels[b]
        id_fold = np.random.default_rng(seed + 1).integers(0, folds, ds.labels.max() + 1)
        fa, fb = id_fold[ca], id_fold[cb]
        fold = np.where(fa == fb, fa, -1)  # identity-disjoint folds
    else:
        raise ValueError(mode)

    pairs = Pairs(a, b, same, fold, ca, cb, mode)
    np.savez(cache, a=a, b=b, same=same, fold=fold, ca=ca, cb=cb)
    return pairs


def pair_scores(emb_a: np.ndarray, pairs: Pairs, emb_b: Optional[np.ndarray] = None,
                chunk: int = 500_000) -> np.ndarray:
    """Cosine score of each pair. With emb_b, image a uses emb_a and image b uses emb_b
    (cross-precision: enrolled by one model, probed by another)."""
    ea, eb = l2n(emb_a), l2n(emb_a if emb_b is None else emb_b)
    out = np.empty(len(pairs), np.float32)
    for s in range(0, len(pairs), chunk):
        sl = slice(s, s + chunk)
        out[sl] = np.einsum("ij,ij->i", ea[pairs.a[sl]], eb[pairs.b[sl]])
    return out


# ----------------------------------------------------------------- basic rates

def _above(value) -> float:
    """Next representable value above `value` in the scores' own dtype. Doing this in
    float64 for float32 scores would round back to `value` and admit ties."""
    value = np.asarray(value)
    return float(np.nextafter(value, np.array(np.inf, dtype=value.dtype)))


def threshold_at_far(neg: np.ndarray, far: float, weights: Optional[np.ndarray] = None) -> float:
    """Smallest threshold whose FAR on `neg` does not exceed `far`."""
    if weights is None:
        desc = np.sort(neg)[::-1]
        k = int(np.floor(far * len(desc)))
        if k >= len(desc):
            return -np.inf
        return _above(desc[k])
    order = np.argsort(neg)[::-1]
    w = weights[order] / weights.sum()
    cum = np.cumsum(w)
    k = int(np.searchsorted(cum, far, side="right"))
    if k >= len(order):
        return -np.inf
    return _above(neg[order][k])


def resolvable(n_neg: float, far: float) -> bool:
    return n_neg * far >= MIN_TAIL


def rates(pos: np.ndarray, neg: np.ndarray, thr: float, wpos=None, wneg=None) -> tuple[float, float]:
    """(FAR, FRR) at threshold, optionally bootstrap-weighted."""
    if wpos is None:
        return float(np.mean(neg >= thr)), float(np.mean(pos < thr))
    return (float(np.sum(wneg * (neg >= thr)) / np.sum(wneg)),
            float(np.sum(wpos * (pos < thr)) / np.sum(wpos)))


def tar_at_far(pos, neg, far, wpos=None, wneg=None) -> float:
    n_eff = len(neg) if wneg is None else float(np.sum(wneg))
    if not resolvable(n_eff, far):
        return float("nan")
    thr = threshold_at_far(neg, far, wneg)
    return 1.0 - rates(pos, neg, thr, wpos, wneg)[1]


def eer(pos, neg) -> tuple[float, float]:
    thr = np.unique(np.quantile(np.r_[pos, neg], np.linspace(0, 1, 4001)))
    far = np.array([np.mean(neg >= t) for t in thr])
    frr = np.array([np.mean(pos < t) for t in thr])
    i = int(np.argmin(np.abs(far - frr)))
    return float((far[i] + frr[i]) / 2), float(thr[i])


def kfold_accuracy(scores: np.ndarray, same: np.ndarray, fold: np.ndarray) -> tuple[float, float]:
    """InsightFace-style accuracy: threshold tuned on k-1 folds, tested on the held-out fold."""
    accs = []
    grid = np.arange(-1.0, 1.0, 0.001)
    for k in np.unique(fold[fold >= 0]):
        train, test = (fold != k) & (fold >= 0), fold == k
        s, y = scores[train], same[train]
        acc_train = [np.mean((s >= t) == y) for t in grid]
        t = grid[int(np.argmax(acc_train))]
        accs.append(np.mean((scores[test] >= t) == same[test]))
    return float(np.mean(accs)), float(np.std(accs))


def clopper_pearson(k: int, n: int, alpha: float = 0.05) -> tuple[float, float]:
    if n == 0:
        return float("nan"), float("nan")
    lo = stats.beta.ppf(alpha / 2, k, n - k + 1) if k > 0 else 0.0
    hi = stats.beta.ppf(1 - alpha / 2, k + 1, n - k) if k < n else 1.0
    return float(lo), float(hi)


# --------------------------------------------------------- cross-calibration

def cross_calibrated_rates(calib_scores: np.ndarray, test_scores: dict[str, np.ndarray],
                           pairs: Pairs, far: float) -> dict:
    """Threshold drift without in-sample bias: for each fold k the threshold is set on
    `calib_scores` (FP32) using the other folds at target `far`, then every model is
    evaluated on fold k at that threshold. Counts are pooled over folds."""
    out = {name: {"fa": 0, "n_neg": 0, "fr": 0, "n_pos": 0} for name in test_scores}
    thresholds = []
    for k in np.unique(pairs.fold[pairs.fold >= 0]):
        train = (pairs.fold != k) & (pairs.fold >= 0)
        test = pairs.fold == k
        neg_train = calib_scores[train & ~pairs.same]
        if not resolvable(len(neg_train), far):
            return {}
        thr = threshold_at_far(neg_train, far)
        thresholds.append(thr)
        for name, s in test_scores.items():
            neg, pos = s[test & ~pairs.same], s[test & pairs.same]
            out[name]["fa"] += int(np.sum(neg >= thr)); out[name]["n_neg"] += len(neg)
            out[name]["fr"] += int(np.sum(pos < thr)); out[name]["n_pos"] += len(pos)
    for name, c in out.items():
        c["far"] = c["fa"] / max(c["n_neg"], 1)
        c["frr"] = c["fr"] / max(c["n_pos"], 1)
        c["far_ci"] = clopper_pearson(c["fa"], c["n_neg"])
        c["frr_ci"] = clopper_pearson(c["fr"], c["n_pos"])
        c["far_ratio_to_target"] = c["far"] / far
    out["_thresholds"] = {"mean": float(np.mean(thresholds)), "min": float(np.min(thresholds)),
                          "max": float(np.max(thresholds))}
    return out


# --------------------------------------------------------------- bootstrap

def paired_bootstrap(pairs: Pairs, score_sets: dict[str, np.ndarray], *,
                     thresholds=(paths.DEPLOYED_THRESHOLD,), fars=(1e-3,), n_boot: int = 1000,
                     seed: int = 0, mask: Optional[np.ndarray] = None,
                     desc: str = "bootstrap") -> dict[str, dict[str, np.ndarray]]:
    """Cluster bootstrap over identities (over pairs when identities are unknown).
    The same resample weights are applied to every model, so model differences are
    paired. Returns {model: {"far@t", "frr@t", "tar@far=f": replicate array}}."""
    rng = np.random.default_rng(seed)
    sel = np.ones(len(pairs), bool) if mask is None else mask
    cla, clb, same = pairs.cluster_a[sel], pairs.cluster_b[sel], pairs.same[sel]
    clusters, inverse = np.unique(np.r_[cla, clb], return_inverse=True)
    ca, cb = inverse[: len(cla)], inverse[len(cla):]
    same_cluster = ca == cb
    prepared = {}
    for name, s in score_sets.items():
        s = s[sel]
        pos, neg = s[same], s[~same]
        order = np.argsort(neg)[::-1]
        prepared[name] = (pos, neg, order, neg[order])
    out = {name: {} for name in score_sets}
    from .progress import bar

    for r in bar(range(n_boot), desc=desc, unit="resample", leave=False):
        counts = np.bincount(rng.integers(0, len(clusters), len(clusters)), minlength=len(clusters)).astype(float)
        w = np.where(same_cluster, counts[ca], counts[ca] * counts[cb])
        wpos, wneg = w[same], w[~same]
        sp, sn = wpos.sum(), wneg.sum()
        for name, (pos, neg, order, neg_desc) in prepared.items():
            res = out[name]
            for t in thresholds:
                res.setdefault(f"far@{t:.4f}", np.empty(n_boot))[r] = np.sum(wneg * (neg >= t)) / sn
                res.setdefault(f"frr@{t:.4f}", np.empty(n_boot))[r] = np.sum(wpos * (pos < t)) / sp
            cum = np.cumsum(wneg[order]) / sn
            for f in fars:
                key = f"tar@far={f:g}"
                if not resolvable(len(neg), f):
                    res.setdefault(key, np.full(n_boot, np.nan))
                    continue
                k = int(np.searchsorted(cum, f, side="right"))
                thr = _above(neg_desc[k]) if k < len(neg_desc) else -np.inf
                res.setdefault(key, np.empty(n_boot))[r] = np.sum(wpos * (pos >= thr)) / sp
    return out


def ci(values: np.ndarray, alpha: float = 0.05) -> tuple[float, float]:
    v = values[np.isfinite(values)]
    if len(v) == 0:
        return float("nan"), float("nan")
    return float(np.quantile(v, alpha / 2)), float(np.quantile(v, 1 - alpha / 2))
