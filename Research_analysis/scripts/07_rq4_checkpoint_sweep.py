"""RQ4 - When during training do quantization sensitivity and the error gap appear?

Runs on a GPU host with PyTorch (Kaggle). For each training checkpoint (no training):
  1. download ckpt_epochN.pt from the private HF repo (HF_TOKEN env / Kaggle secret)
  2. load the backbone into iResNet50 and export FP32 ONNX
  3. FP32 embeddings on GPU (PyTorch), static-INT8 embeddings on CPU (ONNX Runtime)
  4. per epoch: verification metrics for FP32 and INT8, and FP32-vs-INT8 agreement

    python scripts/07_rq4_checkpoint_sweep.py --epochs 5-23 --datasets lfw cplfw \
        --calib calfw --int8-every 1 --delete-checkpoints

Then summarise (any machine): python scripts/07_rq4_checkpoint_sweep.py --summarise-only ...
First run --verify to confirm the final checkpoint reproduces the released ONNX model.
"""
import argparse
import os

import numpy as np
import pandas as pd

import _common  # noqa: F401

from fqa import data, extract, metrics, models, paths, quant, report

REPO = "zahir9897/face-recognition-checkpoints"

parser = argparse.ArgumentParser()
parser.add_argument("--epochs", default="5-23", help="e.g. 5-23 or 5,10,23")
parser.add_argument("--datasets", nargs="+", default=["lfw", "cplfw"])
parser.add_argument("--calib", default="calfw", help="calibration dataset for static INT8 (not evaluated)")
parser.add_argument("--int8-every", type=int, default=1, help="quantize every k-th epoch (CPU time)")
parser.add_argument("--device", default="cuda")
parser.add_argument("--delete-checkpoints", action="store_true", help="free disk after each epoch")
parser.add_argument("--verify", action="store_true", help="compare last epoch with released ONNX and exit")
parser.add_argument("--summarise-only", action="store_true")
args = parser.parse_args()

if "-" in args.epochs:
    lo, hi = map(int, args.epochs.split("-"))
    epochs = list(range(lo, hi + 1))
else:
    epochs = [int(e) for e in args.epochs.split(",")]


def fp32_name(e): return f"ckpt_e{e:02d}_fp32"
def int8_name(e): return f"ckpt_e{e:02d}_int8_static"


def process(epoch: int, do_int8: bool) -> None:
    from huggingface_hub import hf_hub_download

    from fqa import iresnet

    ckpt = hf_hub_download(REPO, f"ckpt_epoch{epoch}.pt", token=os.environ.get("HF_TOKEN"))
    model, how = iresnet.load_backbone(ckpt)
    print(f"epoch {epoch}: loaded backbone by {how}")
    onnx_path = paths.MODELS / f"{fp32_name(epoch)}.onnx"
    if not onnx_path.exists():
        iresnet.export_onnx(model, str(onnx_path))
    models.register(models.ModelSpec(fp32_name(epoch), onnx_path.name, 127.5, 128.0, "fp32",
                                     notes=f"epoch {epoch}; {how}"))
    torch_embedder = iresnet.TorchEmbedder(model, args.device)
    for ds in args.datasets:
        extract.extract(fp32_name(epoch), ds, embedder=torch_embedder, batch=128)
    if do_int8:
        if not paths.emb_path(int8_name(epoch), args.datasets[-1]).exists():
            if not (paths.MODELS / f"{int8_name(epoch)}.onnx").exists():
                quant.quantize_static(fp32_name(epoch), int8_name(epoch), args.calib)
            for ds in args.datasets:
                extract.extract(int8_name(epoch), ds, provider="cpu")
    if args.delete_checkpoints:
        os.remove(os.path.realpath(ckpt))


def verify() -> None:
    from huggingface_hub import hf_hub_download

    from fqa import iresnet

    last = epochs[-1]
    model, how = iresnet.load_backbone(hf_hub_download(REPO, f"ckpt_epoch{last}.pt", token=os.environ.get("HF_TOKEN")))
    faces = np.asarray(data.load(args.datasets[0]).faces[:64])
    torch_emb = iresnet.TorchEmbedder(model, args.device)(faces)
    released = models.Embedder(models.get("ours_fp32"))(faces)
    agree = report.embedding_agreement(torch_emb, released, np.ones(len(faces), bool))
    print(f"epoch {last} ({how}) vs released iresnet50_arcface.onnx: {agree}")
    print("min cosine > 0.999 means this checkpoint IS the deployed model.")


def summarise() -> None:
    rows = []
    for e in epochs:
        for ds_name in args.datasets:
            if not paths.emb_path(fp32_name(e), ds_name).exists():
                continue
            ds = data.load(ds_name)
            pairs = metrics.build_pairs(ds)
            e32 = extract.load_embeddings(fp32_name(e), ds_name)
            scores = {"fp32": metrics.pair_scores(e32, pairs)}
            has_int8 = paths.emb_path(int8_name(e), ds_name).exists()
            if has_int8:
                e8 = extract.load_embeddings(int8_name(e), ds_name)
                scores["int8"] = metrics.pair_scores(e8, pairs)
                scores["fp32->int8"] = metrics.pair_scores(e32, pairs, e8)
            table = report.overall_table(pairs, scores, fars=(1e-2, 1e-3))
            for _, r in table.iterrows():
                rows.append({"epoch": e, "dataset": ds_name, "variant": r.model,
                             "acc_10fold": r.get("acc_10fold", np.nan), "EER": r.EER,
                             "TAR@FAR=0.01": r["TAR@FAR=0.01"], "TAR@FAR=0.001": r["TAR@FAR=0.001"],
                             "FAR@0.40": r["FAR@0.40"], "FRR@0.40": r["FRR@0.40"],
                             "mean_impostor": r.mean_impostor, "mean_genuine": r.mean_genuine})
            if has_int8:
                agree = report.embedding_agreement(e32, e8, ds.valid)
                rows.append({"epoch": e, "dataset": ds_name, "variant": "agreement",
                             "cos_mean": agree["mean"], "cos_p01": agree["p01"], "cos_min": agree["min"]})
    df = pd.DataFrame(rows)
    out = paths.results_dir("rq4")
    report.save(df, out / "trajectory.csv")
    plot(df, out)


def plot(df: pd.DataFrame, out) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    for ds_name, sub in df.groupby("dataset"):
        fig, axes = plt.subplots(1, 3, figsize=(13, 3.6))
        for variant, v in sub[sub.variant != "agreement"].groupby("variant"):
            axes[0].plot(v.epoch, v["TAR@FAR=0.01"], marker="o", label=variant)
            axes[1].plot(v.epoch, v["FAR@0.40"], marker="o", label=variant)
        ag = sub[sub.variant == "agreement"]
        if len(ag):
            axes[2].plot(ag.epoch, 1 - ag.cos_mean, marker="o", label="1 - mean cos")
            axes[2].plot(ag.epoch, 1 - ag.cos_p01, marker="s", label="1 - 1st pct cos")
            axes[2].set_yscale("log")
        for ax, title in zip(axes, ("TAR @ FAR=1e-2", "FAR @ deployed 0.40", "FP32 vs INT8 embedding gap")):
            ax.set_title(f"{ds_name}: {title}"); ax.set_xlabel("epoch"); ax.grid(alpha=0.3); ax.legend(fontsize=7)
        fig.tight_layout(); fig.savefig(out / f"trajectory_{ds_name}.png", dpi=200); plt.close(fig)


if args.verify:
    verify()
elif not args.summarise_only:
    from fqa.progress import bar
    for i, e in enumerate(bar(epochs, desc="checkpoints", unit="epoch", position=1)):
        process(e, do_int8=(i % args.int8_every == 0) or e == epochs[-1])
    summarise()
else:
    summarise()
