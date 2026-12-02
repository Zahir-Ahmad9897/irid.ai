"""RQ5 - Latency, memory and size on the target low-end CPU (run ON the device you report).

    python scripts/08_rq5_benchmark.py --models ours_fp32 ours_int8_dyn ours_int8_static ref_mbf_fp32 \
        --threads 1 0 --runs 200

Each model runs in a fresh subprocess so peak memory is not polluted by other models.
Also times the production pipeline components (SCRFD det_10g at 640x640, MiniFASNetV2 at
80x80) and derives frames/s for k faces as det + k * (PAD + embedding) - a component sum,
stated as such. Do not run anything else on the machine while benchmarking.
"""
import argparse
import json
import os
import platform
import subprocess
import sys
import time

import numpy as np

import _common  # noqa: F401

from fqa import models, paths, report

PAD_MODEL = paths.REPO_ROOT / "backend" / "models" / "minifasnet_v2.onnx"
DET_MODEL = models.INSIGHTFACE_HOME / "buffalo_l" / "det_10g.onnx"


def peak_rss_mb() -> float:
    try:
        import psutil
        info = psutil.Process().memory_info()
        return round(getattr(info, "peak_wset", info.rss) / 1e6, 1)
    except ImportError:
        return float("nan")


def time_session(path, feed: dict, threads: int, runs: int, warmup: int) -> dict:
    session = models.make_session(path, "cpu", threads)
    for _ in range(warmup):
        session.run(None, feed)
    lat = []
    for _ in range(runs):
        t = time.perf_counter()
        session.run(None, feed)
        lat.append((time.perf_counter() - t) * 1000)
    lat = np.array(lat)
    return {"median_ms": float(np.median(lat)), "p95_ms": float(np.percentile(lat, 95)),
            "mean_ms": float(lat.mean()), "std_ms": float(lat.std()), "peak_rss_mb": peak_rss_mb()}


def single(kind: str, name: str, threads: int, runs: int, warmup: int) -> dict:
    rng = np.random.default_rng(0)
    if kind == "embed":
        spec = models.get(name)
        path = spec.resolved()
        x = models.preprocess(rng.integers(0, 255, (1, 112, 112, 3), dtype=np.uint8), spec.mean, spec.std)
    elif kind == "det":
        path, x = DET_MODEL, rng.standard_normal((1, 3, 640, 640)).astype(np.float32)
    else:
        path, x = PAD_MODEL, rng.uniform(0, 255, (1, 3, 80, 80)).astype(np.float32)
    import onnxruntime as ort
    input_name = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"]).get_inputs()[0].name
    result = time_session(path, {input_name: x}, threads, runs, warmup)
    result.update({"kind": kind, "model": name, "threads": threads, "file_mb": round(path.stat().st_size / 1e6, 1)})
    return result


def platform_info() -> dict:
    import onnxruntime as ort
    info = {"machine": platform.machine(), "processor": platform.processor(), "system": platform.platform(),
            "logical_cpus": os.cpu_count(), "onnxruntime": ort.__version__, "python": platform.python_version()}
    try:
        import cpuinfo
        c = cpuinfo.get_cpu_info()
        info["cpu_brand"] = c.get("brand_raw")
        flags = set(c.get("flags", []))
        info["int8_dot_product"] = sorted(flags & {"avx512_vnni", "avx_vnni", "avx512vnni", "asimddp", "i8mm", "amx_int8"})
        info["avx2"] = "avx2" in flags
    except ImportError:
        if os.path.exists("/proc/cpuinfo"):
            text = open("/proc/cpuinfo").read()
            info["int8_dot_product"] = [f for f in ("avx512_vnni", "avx_vnni", "asimddp", "i8mm") if f in text]
        else:
            info["int8_dot_product"] = "unknown (pip install py-cpuinfo)"
    return info


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--models", nargs="+", default=["ours_fp32", "ours_int8_dyn", "ours_int8_static"])
    parser.add_argument("--threads", nargs="+", type=int, default=[1, 0], help="0 = all cores")
    parser.add_argument("--runs", type=int, default=200)
    parser.add_argument("--warmup", type=int, default=20)
    parser.add_argument("--faces", nargs="+", type=int, default=[1, 5, 20])
    parser.add_argument("--_single", nargs=3, metavar=("KIND", "NAME", "THREADS"), help=argparse.SUPPRESS)
    args = parser.parse_args()

    if args._single:
        kind, name, threads = args._single
        print("RESULT " + json.dumps(single(kind, name, int(threads), args.runs, args.warmup)))
        sys.exit(0)

    jobs = [("embed", m) for m in args.models if models.get(m).resolved().is_file()]
    jobs += [("det", "scrfd_det_10g")] if DET_MODEL.is_file() else []
    jobs += [("pad", "minifasnet_v2")] if PAD_MODEL.is_file() else []
    results = []
    from fqa.progress import bar
    runs = bar(total=len(jobs) * len(args.threads), desc="benchmark runs", unit="run")
    for kind, name in jobs:
        for t in args.threads:
            runs.set_description_str(f"benchmark {name} threads={t}")
            proc = subprocess.run([sys.executable, __file__, "--_single", kind, name, str(t),
                                   "--runs", str(args.runs), "--warmup", str(args.warmup)],
                                  capture_output=True, text=True)
            runs.update(1)
            line = next((l for l in proc.stdout.splitlines() if l.startswith("RESULT ")), None)
            if line is None:
                runs.write(f"FAILED {kind} {name} threads={t}:\n{proc.stderr[-2000:]}")
                continue
            r = json.loads(line[7:])
            results.append(r)
            runs.write(f"{kind:5s} {name:22s} threads={t}  median {r['median_ms']:7.2f} ms  "
                  f"p95 {r['p95_ms']:7.2f} ms  peak {r['peak_rss_mb']} MB  file {r['file_mb']} MB")

    runs.close()
    import pandas as pd
    df = pd.DataFrame(results)
    out = paths.results_dir("rq5")
    host = platform.node().replace(" ", "_") or "host"
    report.save(df, out / f"latency_{host}.csv")

    pipeline = []
    for t in args.threads:
        part = df[df.threads == t].set_index(["kind", "model"]).median_ms
        det = part.get(("det", "scrfd_det_10g"), np.nan)
        pad = part.get(("pad", "minifasnet_v2"), np.nan)
        for kind, m in jobs:
            if kind != "embed":
                continue
            for k in args.faces:
                total = det + k * (pad + part[("embed", m)])
                pipeline.append({"threads": t, "model": m, "faces": k, "frame_ms": total, "fps": 1000 / total})
    report.save(pd.DataFrame(pipeline), out / f"pipeline_{host}.csv")
    report.save_json(platform_info(), out / f"platform_{host}.json")
    print(platform_info())
