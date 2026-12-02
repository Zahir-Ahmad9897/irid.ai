"""RQ1 - Does a threshold set on the FP32 model keep its false-accept rate after quantization?

    python scripts/04_rq1_threshold_drift.py --reference ours_fp32 \
        --models ours_int8_dyn ours_int8_static --datasets lfw cfp_fp agedb_30 cplfw

Outputs (work/results/rq1/<dataset>/):
  overall.csv     accuracy, EER, TAR@FAR, FAR/FRR at the deployed threshold 0.40 (+ exact CIs)
  drift.csv       FP32-calibrated threshold applied to every model, cross-validated over folds
  deltas.csv      paired bootstrap CI of (quantized - FP32) changes; 'significant' if CI excludes 0
  agreement.json  per-image cosine between FP32 and quantized embeddings of the same face
  det.png         DET curves
"""
import argparse

import numpy as np

import _common  # noqa: F401

from fqa import data, extract, metrics, models, paths, quant, report

parser = argparse.ArgumentParser()
parser.add_argument("--reference", default="ours_fp32")
parser.add_argument("--models", nargs="+", required=True)
parser.add_argument("--datasets", nargs="+", required=True)
parser.add_argument("--pairs", choices=["auto", "protocol", "exhaustive"], default="auto")
parser.add_argument("--max-impostors", type=int, default=2_000_000)
parser.add_argument("--boot", type=int, default=1000)
args = parser.parse_args()

for dataset in args.datasets:
    out = paths.results_dir(f"rq1/{dataset}")
    ds = data.load(dataset)
    pairs = metrics.build_pairs(ds, args.pairs, args.max_impostors)
    names = [args.reference] + [m for m in args.models if m != args.reference]
    for name in names[1:]:
        if quant.calibration_dataset_of(models.get(name)) == dataset:
            print(f"WARNING: {name} was calibrated on {dataset}; its results here are in-sample.")
    emb = {name: extract.load_embeddings(name, dataset) for name in names}
    scores = {name: metrics.pair_scores(e, pairs) for name, e in emb.items()}

    report.save(report.overall_table(pairs, scores), out / "overall.csv")
    report.save(report.drift_table(pairs, scores, args.reference), out / "drift.csv")
    report.save(report.delta_table(pairs, scores, args.reference, args.boot, desc=f"{dataset} bootstrap"), out / "deltas.csv")
    agreement = {name: report.embedding_agreement(emb[args.reference], emb[name], ds.valid) for name in names[1:]}
    report.save_json(agreement, out / "agreement.json")
    print("agreement:", agreement)
    report.det_plot(pairs, scores, out / "det.png", f"{dataset} ({pairs.protocol} pairs)")
