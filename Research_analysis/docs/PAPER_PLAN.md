# Paper plan

**Working title:** Threshold drift and demographic differential under post-training
quantization in an edge face-attendance system

Status as of 2026-12-02. Detailed numbers are in `RESULTS.md`; the method is in `../README.md`.

## 1. Problem

Face-recognition systems decide "same person or not" by comparing a similarity score
with a fixed threshold. That threshold is tuned once, on the full-precision (FP32) model.
To run on cheap edge hardware, the model is then compressed to 8-bit integers (INT8).

Quantization papers usually report only accuracy and show that it drops "by about 1%".
A deployed system does not use accuracy, though. It uses a **fixed threshold**. If
quantization shifts the score distribution, the same threshold silently gives a
different false-accept rate (wrong person accepted) and false-reject rate (right person
refused). Nobody re-tunes the threshold after compressing the model, and nobody checks
whether the shift affects some demographic groups more than others.

## 2. Motivation

- **Real system.** SSMS is a working face-attendance product. Its deployed "INT8" model
  turns out to quantize only the final layer: all 53 convolutions still run in FP32. The
  label "INT8" is misleading, and that is a finding in itself.
- **Edge hardware.** Low-end CPUs (an i3 laptop here, a Raspberry Pi in practice) need
  smaller and faster models, so real INT8 is tempting.
- **Consequences.** In attendance, a false accept marks the wrong student present, and a
  false reject marks a present student absent. If the errors fall unevenly across groups,
  that is a fairness problem.
- **Gap in the literature.** Studies of quantization and fairness exist, but they report
  accuracy or the gap between groups at a re-tuned threshold. They do not measure the
  **drift at the deployed, fixed threshold** or test a real attendance decision rule.

## 3. Aim

Measure what post-training INT8 quantization does to the operating point of a deployed
face-verification system: threshold drift, error-rate changes, demographic differential,
and the effect on attendance decisions. Do this without retraining, and weigh the
result against the speed gained on low-end hardware.

## 4. Objectives (research questions)

| RQ | Objective | Status |
|---|---|---|
| 1 | Measure FAR/FRR drift when the FP32 threshold is reused on the INT8 model | **Done** |
| 1b | Test whether a better calibration method (percentile, entropy) removes the drift | **Done** |
| 2 | Cross-precision: gallery enrolled in FP32 on the server, probes in INT8 on the edge | **Done** |
| 3 | Check whether the drift is equal across demographic groups (RFW) | Waiting for RFW access |
| 4 | Find when during training the INT8 sensitivity appears (checkpoints 5–23) | Running on Kaggle |
| 5 | Measure latency, size and memory on low-end hardware, against a small native model | Done on the laptop; Pi recommended |
| 6 | Test whether open-set search, roster check and margin prevent wrong attendance marks | Running (lfw_ids) |

## 5. Key findings so far

1. The deployed "INT8" model is equivalent to FP32 (cosine 0.99998), but it is not
   real INT8.
2. Real static INT8 (44 MB, all convolutions integer) at the FP32 threshold gives
   **1.8–2.7× the intended false-accept rate**. It also rejects **4–15 points more**
   genuine users at the deployed threshold of 0.40.
3. Better calibration does **not** fix it: minmax, percentile and entropy give the same
   results within 0.4 accuracy points. The drift is a property of INT8 for this model,
   not a calibration mistake.
4. INT8 raises impostor scores about 3× when both sides are INT8. Keeping the gallery in
   FP32 brings FAR back to its target, but raises false rejections further. Either way,
   the threshold must be re-tuned for each precision setup.
5. INT8 speeds up the embedding by 1.56× on 4 threads. Face detection dominates the frame,
   though, so the whole pipeline gets only **1.12× faster with one face** (1.47× with 20
   faces). A small FP32 model (MobileFaceNet) is 4× faster than INT8 iResNet50.
6. Even FP32 at the deployed 0.40 rejects 37–46% of genuine pairs on pose and age sets,
   so the deployed threshold is too strict for this model.

## 6. Current stage

About **60% of the experiments** are done. Writing has not started.

| Stage | Status |
|---|---|
| Method, code, tests | Done |
| Data (5 verification sets, LFW identities) | Done |
| RQ1, the calibration ablation, RQ2, RQ5 (laptop) | Done |
| RQ4 (Kaggle), RQ6 | Running today |
| Generalisation to other models (`ref_r50`, `ref_mbf`) | **Mandatory, not started**, ~3–4 h overnight |
| Mitigation (per-precision threshold, partial INT8) | **Mandatory, not started**, ~3 h |
| Low-FAR (≤1e-3) results using all pairs | Not started, ~10 min |
| RQ3 demographic (RFW) | Blocked on access |
| Raspberry Pi benchmark | Optional, recommended |
| Paper writing | Not started |

## 7. Why a journal would accept it, and what could get it rejected

**Strengths:**
- **A new angle.** It looks at the operating point and threshold drift of a real deployed
  system, not just accuracy.
- **A real system.** The study audits a production attendance pipeline, including its
  decision rule (roster, margin). This is applied and reproducible.
- **Careful statistics.** It uses cross-calibrated thresholds, Clopper-Pearson intervals
  and a paired cluster bootstrap. It also says honestly where a FAR cannot be resolved
  with the available pairs.
- **A negative result that holds up.** The calibration ablation shows the drift is not
  an artefact of poor calibration.
- **A practical cost-benefit.** Little speed is gained (detection dominates) for a real
  loss in accuracy and calibration. That is a clear message for practitioners.
- **No retraining needed.** The study is cheap and easy for others to reproduce.

**Risks reviewers will raise, and the fix for each:**

| Risk | Fix |
|---|---|
| "Only one model" | Run the same pipeline on `ref_r50` and `ref_mbf` (mandatory) |
| "Demographic is in the title, but where is the data?" | RFW (RQ3). Without it, remove "demographic" from the title. |
| "Problem shown, no solution" | Per-precision threshold re-tuning and partial INT8 (mandatory) |
| "One x86 laptop is not edge" | Raspberry Pi benchmark (recommended) |
| "Training data unknown" | Confirm and state the training set (CASIA-WebFace assumed) |
| Small impostor sets | Exhaustive pairs on lfw_ids and RFW for FAR ≤ 1e-3 |

No journal acceptance is guaranteed. With the mandatory items done, this fits applied
biometrics or edge-AI venues. Candidates (check scope and fees first): IET Biometrics,
IEEE Access, Sensors (MDPI), Journal of Real-Time Image Processing, Pattern Recognition
Letters. Without RFW, target edge-AI or applied venues and drop "demographic" from the
title.

### Expected reviewer question: "Why not just use MobileFaceNet?"

Answer it in the paper, in the introduction and the discussion:

1. **Switching models means re-enrolling everyone.** Embeddings from different models
   are not comparable, so a new model needs a new gallery. SSMS does not keep face
   images (privacy by design), so every student would have to enrol again in person.
   Quantizing the existing model keeps the same embedding space, and RQ2 tests exactly
   that: an FP32 gallery with INT8 probes. This is the main reason the study looks at
   quantization.
2. **Detection dominates the frame.** MobileFaceNet's embedding is 6× faster, but the
   whole pipeline is only 1.35× faster with one face (1.48 vs 1.10 frames/s), because
   SCRFD detection takes about 624 ms.
3. **Accuracy.** Small models lose accuracy on pose and age sets. *This must be measured:*
   run MobileFaceNet FP32 and INT8 through RQ1 on the same 4 sets.
4. **We include it, not ignore it.** MobileFaceNet is the natively small baseline in
   RQ5. Its INT8 drift also tests whether the finding generalises.

Caveat to state: the reference MobileFaceNet was trained on different data
(WebFace600K), so the accuracy comparison mixes the effect of model size with the
effect of training data.

**Action:** add `ref_mbf_fp32` and `ref_mbf_int8_static` to the overnight
generalisation run (extraction about 15 min, since it is small).

### Expected reviewer question: "Why iResNet50, not a plain ResNet or MobileFaceNet?"

1. **It is the deployed model.** This is an audit of a real system. The model was given,
   not chosen for the study, and the question is what happens when *this* deployed model
   is quantized.
2. **iResNet50 is the standard ArcFace backbone.** The "improved ResNet" (iResNet)
   variants are what ArcFace and InsightFace use, and the most common backbone in
   face-recognition benchmarks. A plain ImageNet-style ResNet is not used for state-of-the-art face
   recognition, so it would be a less representative choice.
3. **We test beyond one model.** The generalisation run covers:
   - the same architecture with different training data (`ref_r50`, iResNet50 trained
     on WebFace600K);
   - a different, mobile architecture (`ref_mbf`, MobileFaceNet).
   If the drift appears in all three, the finding is about INT8 for face recognition, not
   about our model.
4. Optional, to strengthen it further: a larger model (InsightFace `antelopev2`
   ResNet100) as a third architecture, to show the trend from small to large.

## 7b. Making it strong for low-end, real-time hardware (no training needed)

Rule: **no training and no fine-tuning.** Being inference-only is a selling point: any
deployed system can repeat the study. Quantization-aware training would need GPUs and
would change the paper.

### Priority 1: training-free fixes for iResNet50 (cheap, high value)

| Fix | What it does | Cost |
|---|---|---|
| **Per-precision threshold** | Re-tune the threshold on INT8 scores using calibration data. Report how much FAR/FRR it recovers. | Minutes (saved embeddings) |
| **Embedding mean-centering** | Finding 6 shows INT8 adds a shared bias that inflates impostor scores. Subtract the mean embedding (computed from CALFW, not the test sets), then L2-normalise. If FAR drift disappears, that is a new, simple, training-free fix. | Minutes |
| **Partial INT8** | Measure the error of each layer, then keep the most sensitive layers (first convolution, last layers) in FP32 and quantize the rest. Report the accuracy-versus-speed curve. | ~3 h of CPU |
| **Calibration size and source** | Use 128, 512 or 2048 images, from CALFW or from in-domain faces. Shows how much calibration data a practitioner needs. | ~1 h per variant |

### Priority 2: a multi-model comparison (no training, pretrained public models)

Each model goes through FP32, dynamic INT8 and static INT8, measuring accuracy, threshold
drift, latency and size. The result is an **accuracy-versus-latency trade-off curve
(Pareto front)** for low-end CPUs, which is the figure reviewers of edge papers look for.

| Model | Size | Source | Extraction time (4 sets) |
|---|---|---|---|
| MobileFaceNet | 13.6 MB | InsightFace buffalo_s | ~30 min |
| iResNet50 (ours) | 174 MB | SSMS | done |
| iResNet50 (WebFace600K) | 174 MB | InsightFace buffalo_l | ~3 h |
| ResNet100 (optional) | ~250 MB | InsightFace antelopev2 | ~6 h, or ~3 h with LFW and CPLFW only |
| EdgeFace (optional) | ~7 MB | public PyTorch weights, export to ONNX | ~30 min plus export |

### Priority 3: real-time, system level (the real bottleneck)

Detection takes 624 ms of the roughly 900 ms frame, so speeding up only the embedding
cannot make the pipeline real-time.

| Item | Why |
|---|---|
| **Smaller detector** (SCRFD 500M from buffalo_s, input 320 instead of 640) | Probably the biggest frames/s gain. Measure the extra alignment failures it causes. |
| **INT8 detector** | Same study, applied to the detector |
| **Recognise once per tracked face** instead of every frame | Attendance needs only one decision per person, so effective frames/s rises a lot |
| **Measured end-to-end frames/s** (a real loop on video, not a sum of parts) | Removes the "component sum" caveat |
| **Raspberry Pi 5** | Real edge hardware with INT8 dot-product instructions |

### Recommended order with limited compute

1. Per-precision threshold and mean-centering: minutes, possibly the headline fix.
2. Overnight: MobileFaceNet and iResNet50 (WebFace600K), FP32 and INT8, giving generalisation and the trade-off curve.
3. Smaller detector and end-to-end benchmark: ~1 h.
4. Partial INT8: one overnight run.
5. Raspberry Pi 5 benchmark.
6. Optional: ResNet100 and EdgeFace.

## 8. Hardware: Arduino or Raspberry Pi?

| Device | Use it? | Reason |
|---|---|---|
| **Arduino** | **No** | It has kilobytes of RAM. The INT8 model alone is 44 MB, and face detection needs far more. It cannot run this pipeline at all. Microcontroller face recognition needs tiny, purpose-built models, which is a different paper. |
| **Raspberry Pi 5** (4 or 8 GB) | **Yes, recommended** | It is a real edge device that reviewers accept. Its Cortex-A76 CPU has ARM dot-product instructions, which INT8 uses for speed, while this laptop has no VNNI. So it tests whether INT8 pays off on hardware built for it. That could change finding 5, and either result is publishable. |
| Raspberry Pi 4 | Acceptable | No dot-product instructions; useful as a "weak edge" point. |

**What to run on the Pi:** only RQ5, using the same `08_rq5_benchmark.py` and the same
models, plus a cosine agreement check of INT8 against the laptop's INT8 embeddings, to
show that results match across hardware. Accuracy results do not need to be repeated.
Expect about 1–2 h including setup.

## 9. Next steps (in order)

1. Collect the RQ6 and RQ4 results (today).
2. Overnight: `ref_r50` and `ref_mbf` through quantization, extraction, RQ1 and RQ2 (generalisation).
3. Mitigation: per-precision threshold and partial INT8.
4. Low-FAR analysis using all pairs on lfw_ids.
5. Raspberry Pi 5 benchmark (if available).
6. RQ3 once RFW arrives.
7. Write the paper: introduction, related work, method, results per RQ, limitations.
