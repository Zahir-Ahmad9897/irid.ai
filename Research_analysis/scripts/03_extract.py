"""Extract embeddings for models x datasets (resumable; safe to leave running overnight).

    python scripts/03_extract.py --models ours_fp32 ours_int8_dyn ours_int8_static \
        --datasets lfw cfp_fp agedb_30 cplfw

INT8 models must run on CPU (default). FP32 models may use --provider cuda; check the
CPU/GPU difference once with scripts/03b_compare_providers.py before mixing them.
"""
import argparse

import _common  # noqa: F401

from fqa import extract, models

parser = argparse.ArgumentParser()
parser.add_argument("--models", nargs="+", required=True)
parser.add_argument("--datasets", nargs="+", required=True)
parser.add_argument("--provider", choices=["cpu", "cuda"], default="cpu")
parser.add_argument("--threads", type=int, default=0, help="0 = ONNX Runtime default (all cores)")
parser.add_argument("--batch", type=int, default=32)
args = parser.parse_args()

from tqdm import tqdm

for model in args.models:
    if models.get(model).precision.startswith("int8") and args.provider != "cpu":
        raise SystemExit(f"{model} is INT8: extract it on CPU so it matches deployment.")

jobs = [(m, d, *extract.status(m, d)) for m in args.models for d in args.datasets]
total, already = sum(j[3] for j in jobs), sum(j[2] for j in jobs)
# One bar over every model x dataset job; images finished in an earlier run count as done.
with tqdm(total=total, initial=already, unit="img", smoothing=0.05, dynamic_ncols=True,
          bar_format="{l_bar}{bar}| {n_fmt}/{total_fmt} [{elapsed} elapsed, {remaining} left, {rate_fmt}]") as bar:
    for i, (model, dataset, done, n) in enumerate(jobs, 1):
        if done == n:
            continue
        bar.set_description(f"job {i}/{len(jobs)} {model}/{dataset}")
        extract.extract(model, dataset, provider=args.provider, threads=args.threads,
                        batch=args.batch, bar=bar)
        bar.write(f"finished {model}/{dataset}")
print("done")
