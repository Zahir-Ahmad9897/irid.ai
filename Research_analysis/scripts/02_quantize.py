"""Post-training quantization of a frozen FP32 model (no retraining).

True static INT8 (all convolutions), calibrated on a dataset NOT used for evaluation:
    python scripts/02_quantize.py static ours_fp32 ours_int8_static --calib calfw --n 512

Calibration ablations (optional):
    python scripts/02_quantize.py static ours_fp32 ours_int8_static_entropy --calib calfw --method entropy
    python scripts/02_quantize.py static ours_fp32 ours_int8_static_pt --calib calfw --no-per-channel
    python scripts/02_quantize.py static ours_fp32 ours_int8_static_rr --calib calfw --reduce-range

Full dynamic quantization (Conv + MatMul) for comparison with the deployed FC-only model:
    python scripts/02_quantize.py dynamic ours_fp32 ours_int8_dyn_full
"""
import argparse

import _common  # noqa: F401

from fqa import quant

parser = argparse.ArgumentParser()
parser.add_argument("mode", choices=["static", "dynamic"])
parser.add_argument("parent")
parser.add_argument("name")
parser.add_argument("--calib", help="prepared dataset used only for calibration")
parser.add_argument("--n", type=int, default=512)
parser.add_argument("--method", choices=["minmax", "entropy", "percentile"], default="minmax")
parser.add_argument("--no-per-channel", action="store_true")
parser.add_argument("--reduce-range", action="store_true")
parser.add_argument("--activation", choices=["uint8", "int8"], default="uint8")
parser.add_argument("--seed", type=int, default=0)
args = parser.parse_args()

if args.mode == "static":
    if not args.calib:
        parser.error("static quantization needs --calib")
    spec = quant.quantize_static(args.parent, args.name, args.calib, args.n, args.method,
                                 not args.no_per_channel, args.reduce_range, args.activation, seed=args.seed)
else:
    spec = quant.quantize_dynamic(args.parent, args.name, include_conv=True)
print(f"registered {spec.name} -> {spec.resolved()}")
c = quant.op_census(spec.resolved())
print(f"  {c['file_mb']} MB, float Conv left: {c['conv_float']}, integer ops: {c['integer_ops']}")
