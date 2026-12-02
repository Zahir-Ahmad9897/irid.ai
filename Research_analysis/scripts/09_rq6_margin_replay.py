"""RQ6 - Does open-set search + roster acceptance + margin reduce wrong attendance marks,
including under quantization and cross-precision drift? (Replays the backend rule; no training.)

Needs an identity-labelled dataset (LFW folders or an RFW race prepared with 01_prepare_data.py):

    python scripts/09_rq6_margin_replay.py --dataset lfw_ids \
        --configs ours_fp32:ours_fp32 ours_fp32:ours_int8_dyn ours_fp32:ours_int8_static \
                  ours_int8_static:ours_int8_static

Each config is GALLERY:PROBE (model that enrolled the templates : model that reads the camera).
Outputs work/results/rq6/<dataset>/: grid.csv (all policies x thresholds x margins),
deployed.csv (the deployed 0.40 / 0.05 operating point) and tradeoff.png.
"""
import argparse

import numpy as np
import pandas as pd

import _common  # noqa: F401

from fqa import data, extract, openset, paths, report

parser = argparse.ArgumentParser()
parser.add_argument("--dataset", required=True)
parser.add_argument("--configs", nargs="+", required=True)
parser.add_argument("--roster", type=int, default=40, help="students per class session")
parser.add_argument("--trials", type=int, default=300)
parser.add_argument("--probes", type=int, default=100, help="non-roster probes of each type per trial")
parser.add_argument("--templates", type=int, default=1)
parser.add_argument("--seed", type=int, default=0)
args = parser.parse_args()

ds = data.load(args.dataset)
if not ds.has_labels:
    raise SystemExit(f"{args.dataset} has no identity labels; prepare an identity-folder dataset.")
proto = openset.build_protocol(ds, args.templates, seed=args.seed)
print(f"gallery: {len(proto.enrolled)} enrolled identities, {len(proto.probe_idx)} probes "
      f"({int((proto.probe_owner < 0).sum())} from never-enrolled visitors)")

out = paths.results_dir(f"rq6/{args.dataset}")
rows = []
for config in args.configs:
    gallery, probe = config.split(":")
    scores = openset.identity_scores(extract.load_embeddings(gallery, args.dataset),
                                     extract.load_embeddings(probe, args.dataset), proto)
    for r in openset.simulate(scores, proto, roster_size=args.roster, trials=args.trials,
                              probes_per_type=args.probes, seed=args.seed):
        rows.append({"gallery": gallery, "probe": probe, **r})
grid = pd.DataFrame(rows)
grid.to_csv(out / "grid.csv", index=False)

deployed = grid[np.isclose(grid.threshold, paths.DEPLOYED_THRESHOLD)
                & ((grid.policy != "open_margin") | np.isclose(grid.margin, paths.DEPLOYED_MARGIN))]
report.save(deployed[["gallery", "probe", "policy", "margin", "correct_mark_rate", "wrong_person_mark_rate",
                      "miss_rate", "false_mark_rate_section", "false_mark_rate_visitor"]], out / "deployed.csv")

# Equal-miss comparison: false marks of each policy at the threshold giving the same correct-mark rate.
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

fig, axes = plt.subplots(1, len(args.configs), figsize=(5 * len(args.configs), 4), squeeze=False)
for ax, config in zip(axes[0], args.configs):
    gallery, probe = config.split(":")
    sub = grid[(grid.gallery == gallery) & (grid.probe == probe)]
    for (policy, margin), g in sub.groupby(["policy", "margin"]):
        if policy == "open_margin" and not np.isclose(margin, paths.DEPLOYED_MARGIN):
            continue
        false_any = (g.false_mark_rate_section + g.false_mark_rate_visitor) / 2 + g.wrong_person_mark_rate
        ax.plot(false_any.clip(lower=1e-5), g.correct_mark_rate, marker=".", label=f"{policy} m={margin:g}")
    ax.set_xscale("log"); ax.set_xlabel("wrong marks (avg of non-roster false marks + wrong-person)")
    ax.set_ylabel("correct-mark rate"); ax.set_title(f"{gallery} -> {probe}", fontsize=9)
    ax.grid(alpha=0.3); ax.legend(fontsize=7)
fig.tight_layout(); fig.savefig(out / "tradeoff.png", dpi=200); plt.close(fig)
print(f"wrote {out}")
