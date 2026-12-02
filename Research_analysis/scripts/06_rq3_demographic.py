"""RQ3 - Does quantization change errors equally for every demographic group (RFW)?

Prepare each RFW race as its own dataset with --group (see 01_prepare_data.py), then:

    python scripts/06_rq3_demographic.py --reference ours_fp32 --models ours_int8_dyn ours_int8_static \
        --datasets rfw_african rfw_asian rfw_caucasian rfw_indian

One global threshold is used for all groups (as a deployed system does):
  * the deployed 0.40, and
  * the FP32 threshold giving FAR=1e-3 on all groups pooled (--far).
Reported per group: FAR, FRR (+ exact CIs), protocol accuracy, and across groups the
max/min FAR ratio and max/min FRR ratio ("differential"). The paired bootstrap tests
whether the quantized model's differential differs from FP32's.
"""
import argparse

import numpy as np
import pandas as pd

import _common  # noqa: F401

from fqa import data, extract, metrics, paths, report

parser = argparse.ArgumentParser()
parser.add_argument("--reference", default="ours_fp32")
parser.add_argument("--models", nargs="+", required=True)
parser.add_argument("--datasets", nargs="+", required=True, help="one prepared dataset per group")
parser.add_argument("--pairs", choices=["auto", "protocol", "exhaustive"], default="exhaustive",
                    help="exhaustive gives enough impostors for low-FAR group comparisons")
parser.add_argument("--max-impostors", type=int, default=1_000_000)
parser.add_argument("--far", type=float, default=1e-3)
parser.add_argument("--boot", type=int, default=1000)
args = parser.parse_args()

out = paths.results_dir("rq3")
names = [args.reference] + [m for m in args.models if m != args.reference]
group_scores, group_pairs = {}, {}
for dataset in args.datasets:
    ds = data.load(dataset)
    group = str(ds.groups[0]) or dataset
    pairs = metrics.build_pairs(ds, args.pairs, args.max_impostors)
    group_pairs[group] = pairs
    group_scores[group] = {n: metrics.pair_scores(extract.load_embeddings(n, dataset), pairs) for n in names}

pooled_neg = np.concatenate([group_scores[g][args.reference][~group_pairs[g].same] for g in group_scores])
thresholds = {"deployed": paths.DEPLOYED_THRESHOLD,
              f"fp32_pooled_far{args.far:g}": metrics.threshold_at_far(pooled_neg, args.far)}
print("global thresholds:", thresholds)

rows = []
for tname, thr in thresholds.items():
    for model in names:
        for group, pairs in group_pairs.items():
            s = group_scores[group][model]
            pos, neg = s[pairs.same], s[~pairs.same]
            fa, fr = int(np.sum(neg >= thr)), int(np.sum(pos < thr))
            row = {"threshold_rule": tname, "threshold": thr, "model": model, "group": group,
                   "FAR": fa / len(neg), "FAR_ci": metrics.clopper_pearson(fa, len(neg)),
                   "FRR": fr / len(pos), "FRR_ci": metrics.clopper_pearson(fr, len(pos)),
                   "n_genuine": len(pos), "n_impostor": len(neg)}
            if pairs.protocol == "protocol":
                row["acc_10fold"] = metrics.kfold_accuracy(s, pairs.same, pairs.fold)[0]
            rows.append(row)
per_group = pd.DataFrame(rows)
report.save(per_group, out / "per_group.csv")

summary = (per_group.groupby(["threshold_rule", "model"])
           .agg(FAR_max=("FAR", "max"), FAR_min=("FAR", "min"), FRR_max=("FRR", "max"), FRR_min=("FRR", "min"))
           .reset_index())
summary["FAR_differential"] = summary.FAR_max / summary.FAR_min.replace(0, np.nan)
summary["FRR_differential"] = summary.FRR_max / summary.FRR_min.replace(0, np.nan)
report.save(summary, out / "differential.csv")

# Paired bootstrap of the differential (each group resampled by identity, same draws for all models).
rng_seed = 0
boot = {g: metrics.paired_bootstrap(p, group_scores[g], thresholds=tuple(thresholds.values()),
                                    fars=(), n_boot=args.boot, seed=rng_seed + i, desc=f"{g} bootstrap")
        for i, (g, p) in enumerate(group_pairs.items())}
rows = []
for tname, thr in thresholds.items():
    for kind in ("far", "frr"):
        key = f"{kind}@{thr:.4f}"
        diff_ref = None
        for model in names:
            stack = np.stack([boot[g][model][key] for g in group_pairs])     # groups x reps
            with np.errstate(divide="ignore", invalid="ignore"):
                ratio = stack.max(0) / stack.min(0)
            if model == args.reference:
                diff_ref = ratio
                continue
            delta = ratio - diff_ref
            lo, hi = metrics.ci(delta)
            rows.append({"threshold_rule": tname, "rate": kind.upper(), "model": model,
                         "differential_delta_vs_fp32": float(np.nanmean(delta)), "ci_low": lo, "ci_high": hi,
                         "significant": bool(lo > 0 or hi < 0)})
report.save(pd.DataFrame(rows), out / "differential_deltas.csv")
