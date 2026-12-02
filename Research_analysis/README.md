# Quantization analysis of the SSMS face-recognition model

Inference-only study of the frozen iResNet50 ArcFace model used by SSMS. Nothing is
retrained. Static INT8 is produced by post-training quantization: a few hundred
calibration images are passed through the frozen model, with no labels and no gradients.

## Research questions and scripts

| RQ | Question | Script | Where it runs |
|---|---|---|---|
| 1 | Does a threshold set on FP32 keep its false-accept rate after quantization? | `04_rq1_threshold_drift.py` | CPU |
| 2 | Can FP32-enrolled templates be matched by INT8 probes (server enrols, edge probes)? | `05_rq2_cross_precision.py` | CPU (saved embeddings) |
| 3 | Is the change equal across demographic groups (RFW)? | `06_rq3_demographic.py` | CPU (saved embeddings) |
| 4 | When during training do quantization sensitivity and the gap appear (19 checkpoints)? | `07_rq4_checkpoint_sweep.py` | Kaggle GPU + CPU |
| 5 | Latency, memory and size on low-end hardware, against a natively small model | `08_rq5_benchmark.py` | The device you report |
| 6 | Does open search + roster + margin reduce wrong attendance marks under drift? | `09_rq6_margin_replay.py` | CPU (saved embeddings) |

Supporting scripts: `00_inspect_models.py` (what "INT8" really means in each file),
`01_prepare_data.py`, `02_quantize.py`, `03_extract.py`, `03b_compare_providers.py`.

## Models

| Name | File | Notes |
|---|---|---|
| `ours_fp32` | `iresnet50_arcface.onnx` | SSMS model, FP32 |
| `ours_int8_dyn` | `iresnet50_arcface_int8.onnx` | **Deployed.** Dynamic quantization of the final FC layer only; all 53 convolutions are FP32 |
| `ours_int8_static` | created by `02_quantize.py` | True static INT8: all 53 convolutions integer, 44 MB |
| `ref_r50_fp32` | InsightFace `w600k_r50.onnx` | Strong public reference (WebFace600K), to test whether findings generalise |
| `ref_mbf_fp32` | InsightFace `w600k_mbf.onnx` (buffalo_s) | Natively small edge baseline for RQ5 |

The two InsightFace models are licensed for non-commercial research only. The SSMS models
load from the Hugging Face cache, so set `HF_TOKEN` once to download them.

## Datasets

| Dataset | Use | Format |
|---|---|---|
| LFW, CFP-FP, AgeDB-30, CPLFW | Evaluation (RQ1, RQ2) | InsightFace verification `.bin` (pre-aligned 112x112) |
| CALFW | **Calibration only**, never evaluated | `.bin` |
| RFW (African, Asian, Caucasian, Indian) | RQ3, RQ6 | Identity folders plus pairs files; request access from the RFW authors |
| LFW identity folders (`lfw-deepfunneled`) | RQ6 | Identity folders |

The `.bin` files ship inside InsightFace's training-dataset archives; check which archive
contains which file. Use only official sources for RFW, not unofficial mirrors.

Calibrating on a dataset that is also evaluated inflates INT8 results. RQ1 warns when
that happens.

## Run order

```powershell
cd Research_analysis
python -m pytest -q tests -p no:cacheprovider          # 12 tests, synthetic data

# 1. data (once)
python scripts/01_prepare_data.py bin D:/data/lfw.bin --name lfw
python scripts/01_prepare_data.py bin D:/data/cfp_fp.bin --name cfp_fp
python scripts/01_prepare_data.py bin D:/data/agedb_30.bin --name agedb_30
python scripts/01_prepare_data.py bin D:/data/cplfw.bin --name cplfw
python scripts/01_prepare_data.py bin D:/data/calfw.bin --name calfw
python scripts/01_prepare_data.py folder D:/data/RFW/test/data/African --name rfw_african --group African --pairs D:/data/RFW/test/txts/African/African_pairs.txt
#    (repeat for Asian, Caucasian, Indian)

# 2. models
python scripts/02_quantize.py static ours_fp32 ours_int8_static --calib calfw --n 512
python scripts/02_quantize.py static ref_r50_fp32 ref_r50_int8_static --calib calfw --n 512
python scripts/00_inspect_models.py

# 3. embeddings (long; resumable, safe to leave overnight)
python scripts/03_extract.py --models ours_fp32 ours_int8_dyn ours_int8_static --datasets lfw cfp_fp agedb_30 cplfw rfw_african rfw_asian rfw_caucasian rfw_indian

# 4. analysis (minutes)
python scripts/04_rq1_threshold_drift.py --models ours_int8_dyn ours_int8_static --datasets lfw cfp_fp agedb_30 cplfw
python scripts/05_rq2_cross_precision.py --probe ours_int8_static --datasets lfw cfp_fp agedb_30 cplfw
python scripts/06_rq3_demographic.py --models ours_int8_dyn ours_int8_static --datasets rfw_african rfw_asian rfw_caucasian rfw_indian
python scripts/09_rq6_margin_replay.py --dataset rfw_african --configs ours_fp32:ours_fp32 ours_fp32:ours_int8_dyn ours_fp32:ours_int8_static ours_int8_static:ours_int8_static

# 5. hardware (nothing else running; on the device you report)
python scripts/08_rq5_benchmark.py --models ours_fp32 ours_int8_dyn ours_int8_static ref_mbf_fp32 --threads 1 0 --runs 200
```

All outputs go to `work/` (git-ignored): `work/results/rq*/` holds CSV tables and PNG figures.

### RQ4 on Kaggle

1. Upload this folder and the prepared `work/data/{lfw,cplfw,calfw}.*` files as a Kaggle dataset.
2. Add `HF_TOKEN` as a Kaggle secret and export it as an environment variable.
3. Run `!pip install onnxruntime==1.19.2 onnx insightface`, then:
   ```
   python scripts/07_rq4_checkpoint_sweep.py --verify --epochs 23       # is epoch 23 the deployed model?
   python scripts/07_rq4_checkpoint_sweep.py --epochs 5-23 --datasets lfw cplfw --calib calfw --delete-checkpoints
   ```
   FP32 runs in PyTorch on the GPU; INT8 runs on the CPU, as deployed. If CPU time is short,
   use `--int8-every 2`. Copy `work/embeddings/ckpt_*` back to the laptop and run
   `--summarise-only` there.

The checkpoint loader matches layers by name and falls back to matching by layer order
and shape. It prints which method it used, so check that line.

## Measured on this laptop (i3-8130U, 4 threads, ONNX Runtime 1.19.2)

Embedding throughput during extraction, all threads:

| Model | Throughput | Time per image |
|---|---|---|
| `ours_fp32` | 7.9 img/s | ~127 ms |
| `ours_int8_dyn` | 8.4 img/s | ~119 ms |
| `ours_int8_static` | 13.1 img/s | ~76 ms |

The full evaluation is about 50k `.bin` images plus about 40k RFW images. That is roughly
3 h for FP32, 3 h for dynamic INT8 and 2 h for static INT8, so it fits in one night.

Preliminary latency (30 runs only, machine not idle): on one thread, static INT8 is
*slower* than FP32 (207 ms against 180 ms); on all threads it is faster (70 ms against 113 ms).
This CPU has AVX2 but no VNNI, so INT8 speed depends on the hardware. Rerun with
`--runs 200` on an idle machine before reporting it.

## Statistical rules built into the code

- FAR targets that cannot be measured are reported as NaN. A target needs at least
  10 / target impostor pairs, so LFW's 3,000 impostors support FAR ≥ 1e-2 only. Use
  `--pairs exhaustive` on identity-labelled data (RFW) for 1e-4 and 1e-5.
- Threshold drift is cross-calibrated. The FP32 threshold is set on folds other than
  the one evaluated, using official folds for `.bin` files and identity-disjoint folds
  otherwise, so FP32 is not favoured in-sample.
- Model differences use a paired cluster bootstrap over identities: the same resample is
  applied to every model. A change counts as significant only if its 95% CI excludes 0.
- Rates carry exact Clopper-Pearson intervals.
- Alignment failures are excluded for every model equally, because alignment does not
  depend on the recognition model.

## Threats to validity to state in the paper

- The SSMS model appears to be trained on CASIA-WebFace (inferred from checkpoint size;
  confirm from your training notes). Its absolute accuracy is therefore below that of
  WebFace600K models, which is why `ref_r50` is included.
- RFW groups are the benchmark's labels, not self-reported identity.
- The RQ6 simulation uses exhaustive search, while production uses a Qdrant top-100
  window. The two agree whenever the runner-up identity falls inside that window.
- The INT8 kernels used depend on the CPU instruction set (AVX2, VNNI, ARM dot
  product) and on the ONNX Runtime version. Report both, and keep the runtime version
  fixed across machines.
