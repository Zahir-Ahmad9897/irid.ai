"""Shared evaluation tables for RQ1-RQ3."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from . import metrics, paths
from .metrics import Pairs

DEFAULT_FARS = (1e-2, 1e-3, 1e-4, 1e-5)


def overall_table(pairs: Pairs, scores: dict[str, np.ndarray], fars=DEFAULT_FARS,
                  threshold: float = paths.DEPLOYED_THRESHOLD, mask=None) -> pd.DataFrame:
    sel = np.ones(len(pairs), bool) if mask is None else mask
    rows = []
    for name, s in scores.items():
        pos, neg = s[sel & pairs.same], s[sel & ~pairs.same]
        fa, fr = int(np.sum(neg >= threshold)), int(np.sum(pos < threshold))
        row = {"model": name, "n_genuine": len(pos), "n_impostor": len(neg),
               "mean_genuine": float(pos.mean()), "mean_impostor": float(neg.mean()),
               f"FAR@{threshold:.2f}": fa / len(neg), f"FAR@{threshold:.2f}_ci": metrics.clopper_pearson(fa, len(neg)),
               f"FRR@{threshold:.2f}": fr / len(pos), f"FRR@{threshold:.2f}_ci": metrics.clopper_pearson(fr, len(pos)),
               "EER": metrics.eer(pos, neg)[0]}
        if pairs.protocol == "protocol" and mask is None:
            row["acc_10fold"], row["acc_10fold_std"] = metrics.kfold_accuracy(s, pairs.same, pairs.fold)
        for f in fars:
            row[f"TAR@FAR={f:g}"] = metrics.tar_at_far(pos, neg, f)
        rows.append(row)
    return pd.DataFrame(rows)


def drift_table(pairs: Pairs, scores: dict[str, np.ndarray], reference: str, fars=DEFAULT_FARS) -> pd.DataFrame:
    """RQ1: threshold set on the reference (FP32) model, cross-calibrated over folds."""
    rows = []
    for f in fars:
        res = metrics.cross_calibrated_rates(scores[reference], scores, pairs, f)
        if not res:
            rows.append({"target_FAR": f, "model": "-", "note": "unresolvable with this many impostor pairs"})
            continue
        thr = res.pop("_thresholds")
        for name, c in res.items():
            rows.append({"target_FAR": f, "model": name, "threshold_mean": thr["mean"],
                         "realized_FAR": c["far"], "FAR_ci": c["far_ci"],
                         "FAR_ratio_to_target": c["far_ratio_to_target"],
                         "realized_FRR": c["frr"], "FRR_ci": c["frr_ci"],
                         "false_accepts": c["fa"], "n_impostor": c["n_neg"]})
    return pd.DataFrame(rows)


def delta_table(pairs: Pairs, scores: dict[str, np.ndarray], reference: str, n_boot: int,
                fars=(1e-3,), mask=None, seed: int = 0, desc: str = "bootstrap") -> pd.DataFrame:
    """Paired bootstrap CI of (model - reference) for FAR/FRR at the deployed threshold
    and TAR at fixed FAR. A CI excluding 0 is a significant change."""
    boot = metrics.paired_bootstrap(pairs, scores, fars=fars, n_boot=n_boot, seed=seed, mask=mask, desc=desc)
    rows = []
    for name in scores:
        if name == reference:
            continue
        for key, values in boot[name].items():
            diff = values - boot[reference][key]
            lo, hi = metrics.ci(diff)
            finite = diff[np.isfinite(diff)]
            rows.append({"model": name, "metric": key,
                         "delta_mean": float(finite.mean()) if len(finite) else float("nan"),
                         "ci_low": lo, "ci_high": hi, "significant": bool(lo > 0 or hi < 0)})
    return pd.DataFrame(rows)


def embedding_agreement(emb_ref: np.ndarray, emb_other: np.ndarray, valid: np.ndarray) -> dict:
    """Per-image cosine between two models' embeddings of the same face."""
    from .models import l2n

    cos = np.sum(l2n(emb_ref[valid]) * l2n(emb_other[valid]), axis=1)
    return {"n": int(valid.sum()), "mean": float(cos.mean()), "min": float(cos.min()),
            "p01": float(np.quantile(cos, 0.01)), "p05": float(np.quantile(cos, 0.05)),
            "median": float(np.median(cos))}


def det_plot(pairs: Pairs, scores: dict[str, np.ndarray], out: Path, title: str, mask=None) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    sel = np.ones(len(pairs), bool) if mask is None else mask
    fig, ax = plt.subplots(figsize=(5.5, 4.5))
    for name, s in scores.items():
        pos, neg = s[sel & pairs.same], s[sel & ~pairs.same]
        thr = np.unique(np.quantile(neg, np.linspace(0, 1, 2000)))
        far = np.array([np.mean(neg >= t) for t in thr])
        frr = np.array([np.mean(pos < t) for t in thr])
        keep = far > 0
        ax.loglog(far[keep], frr[keep] + 1e-6, label=name)
    ax.axvline(1 / max((sel & ~pairs.same).sum(), 1), color="grey", ls=":", lw=1)
    ax.set_xlabel("FAR (false match rate)"); ax.set_ylabel("FRR (false non-match rate)")
    ax.set_title(title); ax.grid(True, which="both", alpha=0.3); ax.legend(fontsize=8)
    fig.tight_layout(); fig.savefig(out, dpi=200); plt.close(fig)


def save(df: pd.DataFrame, out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(out, index=False)
    print(f"\n== {out.relative_to(paths.WORK)}")
    with pd.option_context("display.max_columns", 30, "display.width", 200, "display.float_format", "{:.5g}".format):
        print(df.to_string(index=False))


def save_json(obj, out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(obj, indent=2, default=float))
