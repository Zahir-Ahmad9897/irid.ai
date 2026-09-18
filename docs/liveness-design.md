# Face presentation-attack detection (PAD)

## Scope and provenance

This design adds a presentation-attack gate before ArcFace/FAISS for live-camera
recognition. Uploaded-image verification and enrollment intentionally do not
run PAD because a static upload is not a live-capture claim. They run SCRFD,
ArcFace, and FAISS only. It uses the
Apache-2.0 Minivision `2.7_80x80_MiniFASNetV2` weights, converted directly to
ONNX opset 11 and pinned by repository revision and SHA-256. The ONNX file is a
runtime artifact and is not committed.

Selected artifact: `garciafido/minifasnet-v2-anti-spoofing-onnx`, revision
`d29c87568ca9b5662da803b10f217c4db20b142b`, file `minifasnet_v2.onnx`, SHA-256
`d7b3cd9ba8a7ceb13baa8c4720902e27ca3112eff52f926c08804af6b6eecc7b`.

The executable upstream inference path is the preprocessing source of truth:

- SCRFD supplies `[x1, y1, x2, y2]`; PAD converts it to `[x, y, width, height]`.
- Expand the box 2.7 times about its center with the upstream boundary-shift rule.
- Resize once to 80 x 80 with OpenCV bilinear interpolation.
- Preserve OpenCV BGR channel order.
- Convert to contiguous NCHW `float32` in the 0-255 range; do not normalize.
- Apply softmax to the three output logits. Class 1 is the live score; classes
  0 and 2 are presentation-attack classes. The API does not expose unsupported
  attack-cause explanations.

References:

- https://github.com/minivision-ai/Silent-Face-Anti-Spoofing
- https://github.com/minivision-ai/Silent-Face-Anti-Spoofing/blob/master/src/generate_patches.py
- https://github.com/minivision-ai/Silent-Face-Anti-Spoofing/blob/master/src/data_io/functional.py
- https://github.com/QingHeYang/Silent-Face-Anti-Spoofing-onnx

The upstream project warns that RGB PAD performance varies by camera and scene,
expects camera-captured images, a complete face, and limited pose. No upstream
dataset metric is claimed as irid.ai accuracy. Deployment thresholds require
calibration on representative cameras, lighting, demographics, and attack media.

## Requirements

### FR-LIVE-001 - Fail-closed live-camera recognition gate

- Goal: never perform identity recognition for a face that has not passed PAD.
- Preconditions: authenticated request, valid decoded image, SCRFD face box.
- Expected in video mode: LIVE permits ArcFace/FAISS; SPOOF and UNCERTAIN return no identity or
  similarity and `matched=false`.
- Failure: missing/corrupt model, invalid crop, or inference failure must not
  continue to ArcFace.
- Authorization: same authenticated-user requirement as recognition.
- Acceptance: tests assert ArcFace is called only for LIVE.

### FR-LIVE-002 - Three-state evidence

- Goal: expose uncertainty instead of forcing a binary result.
- Expected: score >= configured live threshold is LIVE; score <= configured
  spoof threshold is SPOOF; the band between them is UNCERTAIN.
- Forbidden configuration: spoof threshold >= live threshold.
- Acceptance: exact boundary tests and schema validation.

### FR-LIVE-003 - Temporal camera evidence

- Goal: reduce single-frame noise without processing every displayed frame.
- Expected: sample sequentially at a bounded interval; associate observations by
  box IoU; retain a short bounded window; require at least three samples.
- Aggregation: LIVE requires both median >= live threshold and at least 2/3 of
  samples at/above it. SPOOF uses the symmetric rule at/below the spoof threshold.
  Otherwise the result is UNCERTAIN. This avoids a mean being dominated by one
  extreme observation.
- Failure: a changed/lost face, expired stream, or insufficient evidence resets
  or remains UNCERTAIN.
- Acceptance: deterministic aggregation, replacement, expiry, and isolation tests.

### FR-LIVE-004 - Auditable, privacy-preserving output

- Goal: return and log decision metadata without biometric media or embeddings.
- Expected: status, live score, thresholds, model identifier, and frames evaluated.
- Privacy: do not persist crops, frames, class vectors, or embeddings.
- Acceptance: API compatibility and log-call tests.

## State contract

Per face states are `uncertain`, `live`, and `spoof`.

1. SCRFD detection creates an observation candidate.
2. PAD crop/preprocessing/inference creates a score or a fail-closed uncertain result.
3. Uploaded-image mode skips PAD and proceeds directly to alignment and identity matching.
4. Video mode associates the box with a short-lived track and aggregates its window.
5. In video mode, only `live` transitions to alignment, embedding extraction, and FAISS search.

Forbidden state: `matched=true` when liveness status is not `live`.

## Operational defaults

Defaults are conservative starting points, not universal accuracy claims:

- `LIVENESS_LIVE_THRESHOLD=0.80`
- `LIVENESS_SPOOF_THRESHOLD=0.20`
- `LIVENESS_TEMPORAL_MIN_FRAMES=3`
- `LIVENESS_TEMPORAL_WINDOW=5`
- `LIVENESS_TRACK_TTL_SECONDS=3`
- `LIVENESS_TRACK_IOU_THRESHOLD=0.50`

Operators should calibrate thresholds and measure APCER/BPCER on their actual
deployment domain before consequential use.
