"""RQ2 - Can FP32-enrolled templates be matched by INT8 probes (server enrols, edge probes)?

For each pair (a, b), image a is the enrolled template and image b is the probe:
  fp32->fp32   both full precision           (server only)
  int8->int8   both quantized                (edge only)
  fp32->int8   template FP32, probe INT8     (the SSMS server/edge split)

    python scripts/05_rq2_cross_precision.py --gallery ours_fp32 --probe ours_int8_static \
        --datasets lfw cfp_fp agedb_30 cplfw
"""
import argparse

import numpy as np

import _common  # noqa: F401

from fqa import data, extract, metrics, paths, report

parser = argparse.ArgumentParser()
parser.add_argument("--gallery", default="ours_fp32")
parser.add_argument("--probe", required=True)
parser.add_argument("--datasets", nargs="+", required=True)
parser.add_argument("--pairs", choices=["auto", "protocol", "exhaustive"], default="auto")
parser.add_argument("--max-impostors", type=int, default=2_000_000)
parser.add_argument("--boot", type=int, default=1000)
args = parser.parse_args()

for dataset in args.datasets:
    out = paths.results_dir(f"rq2/{dataset}/{args.gallery}__{args.probe}")
    pairs = metrics.build_pairs(data.load(dataset), args.pairs, args.max_impostors)
    g, p = extract.load_embeddings(args.gallery, dataset), extract.load_embeddings(args.probe, dataset)
    ref = f"{args.gallery}->{args.gallery}"
    scores = {
        ref: metrics.pair_scores(g, pairs),
        f"{args.probe}->{args.probe}": metrics.pair_scores(p, pairs),
        f"{args.gallery}->{args.probe}": metrics.pair_scores(g, pairs, p),
    }
    report.save(report.overall_table(pairs, scores), out / "overall.csv")
    report.save(report.drift_table(pairs, scores, ref), out / "drift.csv")
    report.save(report.delta_table(pairs, scores, ref, args.boot, desc=f"{dataset} bootstrap"), out / "deltas.csv")
    report.det_plot(pairs, scores, out / "det.png", f"{dataset}: cross-precision")
