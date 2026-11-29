#!/usr/bin/env bash
# Build/benchmark a TensorRT engine for the SCRFD detector with trtexec (JetPack).
#
#   scripts/build_trt_engine.sh models/det_2.5g.onnx 640 640            # FP16
#   CALIB_CACHE=calib.cache scripts/build_trt_engine.sh models/det_2.5g.onnx 640 640 int8
#
# Notes
# * The node itself uses onnxruntime's TensorRT execution provider with
#   trt_fp16_enable + an engine cache (config `trt_cache_dir`); the first start
#   builds the same FP16 engine automatically. This script is for validating the
#   conversion on the device and measuring latency (`trtexec` prints it).
# * InsightFace SCRFD exports have a dynamic H/W input named `input.1`; the
#   profile below pins it to the configured detector_input_size.
# * INT8 (optional): needs a calibration cache produced from ~500 representative
#   frames of THIS camera (e.g. with TensorRT's Python IInt8EntropyCalibrator2).
#   Validate recall against FP16 before using it; to use INT8 inside the node,
#   set ORT TensorRT options trt_int8_enable=True and
#   trt_int8_calibration_table_name=<cache> (not wired into config by default).
set -euo pipefail

ONNX=${1:?usage: $0 model.onnx [width] [height] [fp16|int8]}
W=${2:-640}
H=${3:-640}
MODE=${4:-fp16}
INPUT=${INPUT_NAME:-input.1}
TRTEXEC=${TRTEXEC:-/usr/src/tensorrt/bin/trtexec}
OUT="${ONNX%.onnx}_${W}x${H}_${MODE}.engine"
SHAPE="${INPUT}:1x3x${H}x${W}"

ARGS=(--onnx="$ONNX" --saveEngine="$OUT" --minShapes="$SHAPE" --optShapes="$SHAPE" --maxShapes="$SHAPE"
      --memPoolSize=workspace:1024)

case "$MODE" in
  fp16) ARGS+=(--fp16) ;;
  int8)
    : "${CALIB_CACHE:?set CALIB_CACHE=<calibration cache> for int8}"
    ARGS+=(--int8 --fp16 --calib="$CALIB_CACHE") ;;
  *) echo "mode must be fp16 or int8" >&2; exit 2 ;;
esac

"$TRTEXEC" "${ARGS[@]}"
echo "engine written to $OUT"
