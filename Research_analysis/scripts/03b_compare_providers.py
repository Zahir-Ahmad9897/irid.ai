"""Check that FP32 embeddings from GPU and CPU agree before mixing them (run on Kaggle/GPU host).

    python scripts/03b_compare_providers.py ours_fp32 lfw --n 1000
"""
import argparse

import numpy as np

import _common  # noqa: F401

from fqa import data, models, paths, report

parser = argparse.ArgumentParser()
parser.add_argument("model")
parser.add_argument("dataset")
parser.add_argument("--n", type=int, default=1000)
args = parser.parse_args()

spec = models.get(args.model)
faces = np.asarray(data.load(args.dataset).faces[: args.n])
cpu = models.Embedder(spec, "cpu")
gpu = models.Embedder(spec, "cuda")
e_cpu = np.concatenate([cpu(faces[i:i + 32]) for i in range(0, len(faces), 32)])
e_gpu = np.concatenate([gpu(faces[i:i + 32]) for i in range(0, len(faces), 32)])
agree = report.embedding_agreement(e_cpu, e_gpu, np.ones(len(faces), bool))
agree["max_abs_diff_normalised"] = float(np.abs(models.l2n(e_cpu) - models.l2n(e_gpu)).max())
print(agree)
print("Negligible if 1 - min cosine is orders of magnitude below the FP32-vs-INT8 gap (RQ1 'agreement').")
report.save_json(agree, paths.results_dir("provider_check") / f"{args.model}_{args.dataset}.json")
