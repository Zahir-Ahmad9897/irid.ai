"""Resumable embedding extraction: model x dataset -> work/embeddings/<model>/<dataset>.npy

Raw (un-normalised) float32 embeddings are stored; analysis normalises them. Progress
is checkpointed every chunk, so an interrupted overnight run resumes where it stopped.
Invalid (failed-alignment) images get zero vectors and are never used by any pair.
"""

from __future__ import annotations

import json
import platform
import time

import numpy as np

from . import data, models, paths


def extract(model_name: str, dataset: str, *, provider: str = "cpu", threads: int = 0,
            batch: int = 32, chunk: int = 1024, limit: int = 0, embedder=None, bar=None) -> np.ndarray:
    """`embedder` overrides the ONNX Runtime session (e.g. a PyTorch GPU model in the
    checkpoint sweep); it must take uint8 BGR (N,112,112,3) and return (N,D) float32.
    `bar` is an optional tqdm bar advanced per batch (replaces the per-chunk log lines)."""
    ds = data.load(dataset)
    final = paths.emb_path(model_name, dataset)
    if final.exists() and not limit:
        return np.load(final)
    final.parent.mkdir(parents=True, exist_ok=True)
    n = min(limit, len(ds.faces)) if limit else len(ds.faces)
    partial = final.with_suffix(f".partial{n}.npy")
    progress = final.with_suffix(f".progress{n}.json")

    if embedder is None:
        embedder = models.Embedder(models.get(model_name), provider, threads)
    dim = embedder(np.zeros((1, 112, 112, 3), np.uint8)).shape[1]
    if partial.exists() and progress.exists():
        out = np.lib.format.open_memmap(partial, mode="r+")
        done = json.loads(progress.read_text())["done"]
        if bar is None:
            print(f"[{model_name}/{dataset}] resuming at {done}/{n}")
    else:
        out = np.lib.format.open_memmap(partial, mode="w+", dtype=np.float32, shape=(n, dim))
        done = 0

    start, start_done = time.perf_counter(), done
    while done < n:
        end = min(done + chunk, n)
        for s in range(done, end, batch):
            e = min(s + batch, end)
            out[s:e] = embedder(np.asarray(ds.faces[s:e]))
            if bar is not None:
                bar.update(e - s)
        out[done:end][~ds.valid[done:end]] = 0.0
        out.flush()
        done = end
        progress.write_text(json.dumps({"done": done}))
        rate = (done - start_done) / max(time.perf_counter() - start, 1e-9)
        eta = (n - done) / max(rate, 1e-9)
        if bar is None:
            print(f"[{model_name}/{dataset}] {done}/{n}  {rate:.1f} img/s  ETA {eta / 60:.1f} min", flush=True)

    del out
    if limit:
        return np.load(partial)
    arr = np.load(partial)
    np.save(final, arr)
    final.with_suffix(".json").write_text(json.dumps({
        "model": model_name, "dataset": dataset, "n": n, "dim": int(dim), "provider": provider,
        "threads": threads, "batch": batch, "host": platform.node(), "processor": platform.processor(),
    }, indent=2))
    partial.unlink(missing_ok=True)
    progress.unlink(missing_ok=True)
    return arr


def status(model_name: str, dataset: str) -> tuple[int, int]:
    """(images already embedded, total images) for a full run, without loading a model."""
    n = len(data.load(dataset).faces)
    final = paths.emb_path(model_name, dataset)
    if final.exists():
        return n, n
    progress = final.with_suffix(f".progress{n}.json")
    if progress.exists() and final.with_suffix(f".partial{n}.npy").exists():
        return int(json.loads(progress.read_text())["done"]), n
    return 0, n


def load_embeddings(model_name: str, dataset: str) -> np.ndarray:
    path = paths.emb_path(model_name, dataset)
    if not path.exists():
        raise FileNotFoundError(f"Missing embeddings {path}. Run scripts/03_extract.py first.")
    return np.load(path)
