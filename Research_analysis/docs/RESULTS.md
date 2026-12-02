# Research log: what has been run, how long it took, what it showed

Laptop: i3-8130U, 4 threads, AVX2, no VNNI, ONNX Runtime 1.19.2, Python 3.10 (`..\.venv`).
Every session starts with:

```powershell
cd D:\FaceRecognition\Research_analysis
..\.venv\Scripts\Activate.ps1
```

## Steps completed

| # | Step | Command | Time taken | Output |
|---|---|---|---|---|
| 0 | Tests | `python -m pytest -q tests -p no:cacheprovider` | 2 s | 12 passed |
| 1 | Small reference model | `python -c "from insightface.app import FaceAnalysis; FaceAnalysis(name='buffalo_s')"` | 2 min | `~\.insightface\models\buffalo_s\` |
| 2 | Test files | Kaggle `tungvippro/evaluation`, `train\` folder → `D:\data\` (lfw, cfp_fp, agedb_30, calfw, cplfw `.bin`) | ~6 min | `D:\data\*.bin` (outside the repo) |
| 3 | Prepare data | `python scripts/01_prepare_data.py bin D:/data/<set>.bin --name <set>` × 5 | ~5 min | `work\data\` |
| 4 | Static INT8 (minmax) | `python scripts/02_quantize.py static ours_fp32 ours_int8_static --calib calfw --n 512` | ~3 min | `work\models\ours_int8_static.onnx` |
| 5 | Embeddings | `python scripts/03_extract.py --models ours_fp32 ours_int8_dyn ours_int8_static --datasets lfw cfp_fp agedb_30 cplfw` | 3 h 46 min (150k images) | `work\embeddings\` |
| 6 | RQ1 | `python scripts/04_rq1_threshold_drift.py --models ours_int8_dyn ours_int8_static --datasets lfw cfp_fp agedb_30 cplfw` | ~3 min | `work\results\rq1\<set>\` |

Source of the `.bin` files: a third-party Kaggle copy of InsightFace's evaluation files
(`lfw.bin` is byte-identical in size, 64,699,411, to InsightFace's `faces_emore` copy). In
the paper, cite the original datasets, not the Kaggle page.

File sizes (bytes): agedb_30 75,887,628; calfw 74,157,257; cfp_fp 75,522,345;
cplfw 62,610,952; lfw 64,699,411. Each set: 12,000 faces / 6,000 pairs (CFP-FP 14,000 / 7,000), 0 invalid.

## Model inspection (`00_inspect_models.py`)

| Model | Size | Float Conv | INT8 params |
|---|---|---|---|
| ours_fp32 | 174.4 MB | 53 | 0% |
| ours_int8_dyn (deployed) | 135.9 MB | 53 | 29.5% (final FC only) |
| ours_int8_static (minmax, 512 CALFW) | 44.0 MB | 0 | 99.8% |
| ref_r50_fp32 | 174.4 MB | 53 | 0% |
| ref_mbf_fp32 | 13.6 MB | 49 | 0% |

Static quantization logs 26 `Axis 1 is out-of-range` warnings for 1-D batch-norm weights;
those tensors get per-tensor scales. Harmless.

## RQ1 results: threshold drift (minmax static INT8)

10-fold accuracy (%):

| Model | LFW | CFP-FP | AgeDB-30 | CPLFW |
|---|---|---|---|---|
| ours_fp32 | 99.38 | 93.70 | 93.92 | 88.43 |
| ours_int8_dyn | 99.37 | 93.79 | 93.98 | 88.48 |
| ours_int8_static | 98.05 | 90.50 | 89.43 | 84.28 |

Realized FAR when the FP32 threshold for FAR = 1e-2 is applied (cross-calibrated):

| Model | LFW | CFP-FP | AgeDB-30 | CPLFW |
|---|---|---|---|---|
| ours_fp32 | 1.03% | 1.06% | 1.07% | 1.00% |
| ours_int8_dyn | 1.03% | 1.11% | 1.07% | 1.00% |
| ours_int8_static | 2.73% (2.7×) | 2.14% (2.1×) | 2.47% (2.5×) | 1.90% (1.9×) |

At the deployed threshold 0.40 (paired bootstrap, 1000 resamples, change against FP32):

| Set | FP32 FRR | Static INT8 ΔFRR (95% CI) | Static INT8 ΔFAR (95% CI) |
|---|---|---|---|
| LFW | 3.9% | +4.5 pts (3.7, 5.2) sig. | +0.03 pts n.s. |
| CFP-FP | 37.4% | +12.4 pts (11.0, 13.8) sig. | −0.03 pts n.s. |
| AgeDB-30 | 41.4% | +14.4 pts (12.8, 16.0) sig. | +0.16 pts n.s. |
| CPLFW | 46.0% | +10.5 pts (9.2, 11.9) sig. | +0.68 pts (0.33, 1.03) sig. |

Per-image cosine to FP32: dynamic INT8 mean 0.99998 (min 0.9997);
static INT8 mean 0.84–0.88, p01 0.21–0.55, min about 0.

Findings:
1. The deployed dynamic INT8 is equivalent to FP32 (no significant change), but it is not
   real INT8: all convolutions stay FP32.
2. Full static INT8 shifts the score distribution: the FP32-calibrated threshold gives
   1.9–2.7× the target FAR, and FRR at 0.40 rises 4.5–14 points.
3. Even FP32 at the deployed 0.40 rejects 37–46% of genuine pairs on pose and age sets.
   The threshold is strict for this (CASIA-scale) model; relevant to RQ6.
4. TAR@FAR ≤ 1e-3 is not measurable with 3,000 impostor pairs (NaN by design); RFW
   exhaustive pairs are needed.

Open issue: a cosine of 0.85 to FP32 may reflect poor minmax calibration rather than
INT8 itself. A calibration ablation (minmax / percentile / entropy) is required before
claiming that static INT8 is inherently harmful.

## Overnight run 2026-12-01 (`run_overnight.ps1`, started 22:56)

| Step | Time taken | Result |
|---|---|---|
| Quantize percentile (512 CALFW) | 11.7 min | `ours_int8_pct`, 44.05 MB, 0 float Conv, 99.8% INT8 |
| Quantize entropy (512 CALFW) | 4.3 min | `ours_int8_ent`, 44.05 MB, 0 float Conv, 99.8% INT8 |
| Inspect models | 0.5 min | 7 models listed |
| Extract embeddings (pct, ent × 4 sets) | 112 min (~14.9 img/s) | `work\embeddings\` |
| RQ1 (5 models × 4 sets) | 0.8 min | `work\results\rq1\` |
| RQ2 minmax / percentile / entropy | 0.3 min each | `work\results\rq2\` |

Finished 2026-12-02 01:06, all 8 steps passed. The ORT crash fix held on real data. Full log: `logs.md`.

### Calibration ablation (RQ1, all static per-channel QDQ, 512 CALFW faces)

10-fold accuracy (%):

| Model | LFW | CFP-FP | AgeDB-30 | CPLFW |
|---|---|---|---|---|
| ours_fp32 | 99.38 | 93.70 | 93.92 | 88.43 |
| minmax | 98.05 | 90.50 | 89.43 | 84.28 |
| percentile | 98.17 | 90.54 | 89.47 | 84.70 |
| entropy | 98.07 | 90.50 | 89.67 | 84.47 |

Ratio of realized FAR to target, at the FP32 threshold for FAR = 1e-2:

| Model | LFW | CFP-FP | AgeDB-30 | CPLFW |
|---|---|---|---|---|
| minmax | 2.73× | 2.14× | 2.47× | 1.90× |
| percentile | 2.63× | 2.14× | 2.17× | 1.80× |
| entropy | 2.73× | 2.14× | 2.33× | 1.80× |

ΔFRR at 0.40 compared with FP32 (all significant):

| Model | LFW | CFP-FP | AgeDB-30 | CPLFW |
|---|---|---|---|---|
| minmax | +4.5 | +12.4 | +14.4 | +10.5 |
| percentile | +4.3 | +13.1 | +14.7 | +10.7 |
| entropy | +4.6 | +12.9 | +13.7 | +10.5 |

On CPLFW, ΔFAR at 0.40 is significant for all three methods: +0.68, +0.61 and +0.54 points.

Mean cosine to FP32 is 0.84–0.88 for all three methods, and they differ by 0.004 or less.

**Finding 5: calibration method does not explain the drift.** Percentile and entropy
give the same results as minmax, within 0.4 accuracy points and with overlapping CIs.
This closes the open issue above: the degradation comes from full static INT8 of this
model (per-channel weights, uint8 activations), not from a poor choice of activation
ranges.

### RQ2: cross-precision (gallery enrolled in FP32, probe run in INT8)

| Set | Mean impostor score: FP32 / INT8 / mixed | Ratio of realized FAR to target (1e-2): INT8 / mixed | FRR at 0.40: INT8 / mixed | Accuracy: INT8 / mixed |
|---|---|---|---|---|
| LFW | 0.014 / 0.043 / 0.014 | 2.73× / 0.97× | 8.4% / 8.3% | 98.05 / 98.67 |
| CFP-FP | 0.008 / 0.039 / 0.010 | 2.14× / 1.06× | 49.9% / 52.7% | 90.50 / 90.86 |
| AgeDB-30 | 0.041 / 0.075 / 0.039 | 2.47× / 1.10× | 55.8% / 56.8% | 89.43 / 91.27 |
| CPLFW | 0.042 / 0.065 / 0.036 | 1.90× / 0.97× | 56.5% / 58.1% | 84.28 / 85.43 |

The table shows minmax results; percentile and entropy are within ±0.01.

**Finding 6: INT8 adds a shared bias that inflates impostor scores.**
- When both embeddings come from INT8, the mean impostor score rises by about 3×.
- When the gallery is FP32 and only the probe is INT8, impostor scores return to the FP32 level, and the FAR at the FP32 threshold returns to its target (0.93–1.10×). The significant ΔFAR on CPLFW disappears: +0.14 points, not significant.
- FRR, however, gets worse: ΔFRR at 0.40 is +4.4, +15.3, +15.3 and +12.2 points.
- For deployment: re-enrolling the gallery under INT8 (the INT8-to-INT8 setup) causes FAR drift. Keeping the gallery in FP32 keeps FAR calibrated but raises genuine rejections. Either way, the threshold has to be re-tuned per precision.

## RQ5: latency on the i3-8130U (`run_cpu.ps1` step 1, 2026-12-02, 20.1 min)

Median and p95 latency in ms for one face (200 runs, 20 warm-up runs); "4 threads" means all cores:

| Model | Size | 1 thread | 4 threads | Speedup vs FP32 (1 / 4 threads) |
|---|---|---|---|---|
| ours_fp32 | 174.4 MB | 474 (p95 939) | 284 (p95 360) | 1.00× / 1.00× |
| ours_int8_dyn | 135.9 MB | 351 (373) | 246 (300) | 1.35× / 1.16× |
| ours_int8_static | 44.1 MB | 240 (273) | 182 (228) | 1.98× / 1.56× |
| ref_mbf_fp32 | 13.6 MB | 63 (107) | 45 (86) | 7.5× / 6.3× |
| SCRFD det_10g at 640×640 | 16.9 MB | 1075 | 624 | — |
| MiniFASNetV2 (PAD) | 1.7 MB | 11.4 | 5.0 | — |

Estimated whole pipeline, all cores: detection + k × (PAD + embedding). This is a sum of the component timings, not a measured end-to-end run.

| Model | Frames/s with 1 face | Frames/s with 5 faces | Frames/s with 20 faces |
|---|---|---|---|
| ours_fp32 | 1.10 | 0.48 | 0.16 |
| ours_int8_dyn | 1.14 | 0.53 | 0.18 |
| ours_int8_static | 1.23 | 0.64 | 0.23 |
| ref_mbf_fp32 | 1.48 | 1.14 | 0.61 |

**Finding 7: INT8 buys little speed on this laptop.** Detection takes about 624 ms
per frame, so for one face, static INT8 speeds up the whole pipeline by only 1.12×.
The gain grows to 1.47× at 20 faces. Static INT8 costs 4–5 accuracy points on the
hard sets (RQ1) in exchange for this. The small FP32 model (MobileFaceNet) is 4× faster
than static INT8 of iResNet50. **Its accuracy has not been measured yet; this is needed
for a fair trade-off.**

Caveats:
- Peak memory is NaN because `psutil` is not installed.
- The VNNI flags show as "unknown" because `py-cpuinfo` is not installed. The CPU has no VNNI anyway.
- FP32 with 1 thread is noisy (std 285 ms). Re-run it on an idle, plugged-in laptop if it is used for headline numbers.

## CPU run 2026-12-02 (`run_cpu.ps1`), progress

| Step | Time taken | Result |
|---|---|---|
| RQ5 benchmark | 20.1 min | see above |
| HF upload | 11.8 min | private dataset `zahir9897/fqa-rq4` (fqa-rq4.zip, 1.10 GB) |
| Prepare lfw_ids (SCRFD alignment) | 69.6 min | 13,233 images, 5,749 identities, 38 alignment failures (excluded for all models) |
| Extract lfw_ids (3 models, 39,699 images) | 67 min (9.9 img/s average) | `work\embeddings\*\lfw_ids` |
| RQ6 margin replay | 1.2 min | `work\results\rq6\lfw_ids\` |

All 5 steps passed and finished at 11:44.

## RQ6: attendance decisions (lfw_ids, deployed 0.40 and margin 0.05)

Setup:
- 1,340 enrolled identities with 1 template each, and 7,793 probes, 1,400 of them from never-enrolled visitors.
- 300 simulated class sessions with a roster of 40, and 100 non-roster probes of each type per session.

Policies:
- **closed:** search the roster only.
- **open:** search the whole gallery, and mark only if the top match is on the roster.
- **open + margin:** as open, plus the top score must beat the second-best by at least 0.05. This is the deployed rule.

All rates are in %.

| Gallery → probe | Policy | Correct mark | Wrong person | Missed | False mark: other-section student | False mark: visitor |
|---|---|---|---|---|---|---|
| FP32 → FP32 | closed | 96.83 | 0.058 | 3.12 | 1.063 | 1.147 |
| FP32 → FP32 | open | 96.24 | 0.050 | 3.71 | 0.033 | 0.783 |
| FP32 → FP32 | open + margin | 94.83 | 0.017 | 5.16 | 0.013 | 0.320 |
| FP32 → dynamic INT8 | open + margin | 94.83 | 0.017 | 5.16 | 0.013 | 0.323 |
| FP32 → static INT8 | closed | 91.20 | 0.092 | 8.71 | 0.973 | 1.163 |
| FP32 → static INT8 | open + margin | 88.13 | 0.033 | 11.84 | 0.017 | 0.320 |
| INT8 → INT8 (static) | closed | 91.62 | 0.358 | 8.03 | 3.497 | 3.783 |
| INT8 → INT8 (static) | open | 89.33 | 0.158 | 10.52 | 0.173 | 1.410 |
| INT8 → INT8 (static) | open + margin | 85.81 | 0.042 | 14.15 | 0.023 | 0.420 |

**Finding 8: the deployed decision rule absorbs the INT8 false-accept drift, but the cost moves to missed students.**

- With FP32, open search plus margin cuts false marks of other-section students 80×
  (1.06% to 0.013%) and of visitors 3.6× (1.15% to 0.32%). The price is 2 more points of
  missed students.
- With a fully INT8 system (gallery and probe), roster-only search inflates errors:
  - other-section false marks rise 3.3× (3.50% against FP32's 1.06%);
  - wrong-person marks rise 6× (0.36% against 0.058%).
- The deployed open + margin rule brings INT8 false marks almost back to the FP32 level
  (0.023% and 0.42%). However, **14.2% of present students are missed, against 5.2% for FP32**.
- With an FP32 gallery and INT8 probes, the false marks match FP32 and the miss rate is 11.8%,
  consistent with RQ2.
- Dynamic INT8 is identical to FP32.
- In practice: a system-level rule protects against the main risk, wrong attendance, so
  quantization mainly costs usability, in missed students, rather than security. The
  threshold should be re-tuned per precision to recover the misses.

Caveats:
- The wrong-person and false-mark rates are based on few events (about 5–50 out of about
  12,000 genuine probes and 30,000 non-roster probes). Confidence intervals still need to
  be added.
- LFW has 1 template per identity and is not a classroom setting. RFW (RQ3) gives a demographic
  version of the same analysis.

## RQ4 on Kaggle

- **Attempt 1 (2026-12-02) failed after 85 s.** Kaggle now runs Python 3.13, which has no `onnxruntime==1.19.2` wheel. `huggingface-cli` is also gone, so the released model was never downloaded and the verification step could not run. The fix is in `kaggle_rq4.ipynb`:
  - pin `onnxruntime==1.20.1` and `onnx==1.23.0`;
  - download the released model with `hf_hub_download(..., local_dir="work/models")`.
- **Attempt 2 (`e8e613b1eb`):** the verification passed. Checkpoint 23 reproduces the released ONNX model with minimum cosine 0.99999988 over 64 faces, so **the checkpoints are the deployed model**. The sweep then failed at the ONNX export, because Kaggle's torch (2.9 or later) uses the dynamo exporter, which needs `onnxscript`. Fixes:
  - `fqa/iresnet.py` now calls `export_onnx` with `dynamo=False`, the classic exporter, which is how the released model was made;
  - the notebook patches the unzipped copy, so the HF zip does not need re-uploading;
  - the sweep cell now asserts on its exit code, so a failed run no longer reports "Successfully ran".
- **Attempt 3, notebook `e8e613b1eb` (epochs 5–14): completed** in 8,044 s (2.2 h). Its output is `rq4_out_5-14.zip` (503 MB). Epoch 14 on CPLFW:
  - accuracy: FP32 88.38%, INT8 84.30%, FP32 gallery with INT8 probe 85.25%;
  - FAR at 0.40: FP32 0.47%, INT8 1.17%;
  - cosine between FP32 and INT8: mean 0.860, p01 0.230.

  This matches the final model's RQ1 pattern. Notebook `d8f5e73a08` (epochs 14–23) was still to finish at the time of writing.
- **Version difference to report in the paper:** the RQ4 INT8 models are built with ORT 1.20.1 on Kaggle, while RQ1 and RQ2 used 1.19.2 on the laptop. RQ4 is a self-contained trajectory, with all epochs built under the same version, so its conclusions do not depend on this difference.

## Engineering notes

- Every long step now shows a progress bar (percent, elapsed, time left): data
  preparation, calibration, entropy thresholds, extraction, bootstraps, RQ4 epochs,
  RQ5 runs, RQ6 trials (`fqa/progress.py`).
- Percentile and entropy calibration crashed ONNX Runtime 1.19.2 on this laptop
  (Windows access violation `0xc0000005`, memcpy in VCRUNTIME140, inside
  `HistogramCollector.collect_absolute_value`). It was not out of memory: peak was 1.2 GB.
  Fix in `fqa/quant.py`: the ORT histogram `collect_data` is replaced by an identical
  version that copies each layer output into NumPy memory as soon as `run` returns,
  and collects one batch (8 faces) at a time. Verified: 64-face percentile runs completed
  2/2 times (crashed in 3 of 4 runs before); entropy completed too. MinMax is unchanged, so
  `ours_int8_static` remains valid. Mention this in the paper's reproducibility section.
- Smoke timing (64 faces): percentile ~2 min, entropy ~1.2 min. With 512 faces: percentile
  ~15 min, entropy ~7 min.

## Next steps

| # | Step | Command | Estimated time |
|---|---|---|---|
| 7–10 | Calibration ablation, embeddings, RQ1, RQ2 | done in the overnight run (see above) | — |
| 11 | RQ5 latency benchmark (idle laptop) | `python scripts/08_rq5_benchmark.py --models ours_fp32 ours_int8_dyn ours_int8_static ref_mbf_fp32 --threads 1 0 --runs 200` | 15–20 min |
| 12 | LFW identity folders | Kaggle `jessicali9530/lfw-dataset` → `D:\data\lfw-deepfunneled` | ~5 min |
| 13 | Prepare lfw_ids | `python scripts/01_prepare_data.py folder D:/data/lfw-deepfunneled --name lfw_ids --min-images 1` | 15–25 min |
| 14 | Embeddings lfw_ids | `python scripts/03_extract.py --models ours_fp32 ours_int8_dyn ours_int8_static --datasets lfw_ids` | ~60 min |
| 15 | RQ6 | `python scripts/09_rq6_margin_replay.py --dataset lfw_ids --configs ours_fp32:ours_fp32 ours_fp32:ours_int8_dyn ours_fp32:ours_int8_static ours_int8_static:ours_int8_static` | ~5 min |
| 16 | HF upload → Kaggle RQ4 | `huggingface-cli upload zahir9897/fqa-rq4 D:\kaggle_rq4.zip fqa-rq4.zip --repo-type dataset --private` | 10–20 min, then 6–10 h on Kaggle |
| 11–16 | All of the above in one chain | `powershell -ExecutionPolicy Bypass -File D:\FaceRecognition\Research_analysis\run_cpu.ps1` (log: `work\logs\cpu.log`) | ~2 h |
| 17 | RQ4 summary | `07_rq4_checkpoint_sweep.py --summarise-only` | ~5 min |
| 18 | RQ3 (blocked: RFW) | prepare 4 races, extract, `06_rq3_demographic.py` | ~4–5 h |
| — | RFW access | request from the RFW authors (blocks RQ3, RQ6) | days |
