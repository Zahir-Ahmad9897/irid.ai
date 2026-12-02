"""Post-training quantization (no training, no labels, no gradients)."""

from __future__ import annotations

import collections
import json
import tempfile
from pathlib import Path

import numpy as np

from . import data, models, paths


def op_census(model_path: Path) -> dict:
    """Which operators run in integer arithmetic. Used as evidence of what a model's
    'INT8' label actually means."""
    import onnx

    m = onnx.load(str(model_path), load_external_data=False)
    ops = collections.Counter(n.op_type for n in m.graph.node)
    params = collections.Counter()
    for t in m.graph.initializer:
        params[onnx.TensorProto.DataType.Name(t.data_type)] += int(np.prod(t.dims)) if t.dims else 1
    integer_ops = {"ConvInteger", "MatMulInteger", "QLinearConv", "QLinearMatMul", "QuantizeLinear",
                   "DequantizeLinear", "DynamicQuantizeLinear", "QLinearAdd", "QLinearMul"}
    total = sum(params.values())
    # In QDQ models a Conv whose activation AND weight come from DequantizeLinear is fused
    # by ONNX Runtime into an integer QLinearConv at load time; count it as integer.
    producer = {out: n.op_type for n in m.graph.node for out in n.output}
    convs = [n for n in m.graph.node if n.op_type == "Conv"]
    qdq_conv = sum(1 for n in convs if all(producer.get(i) == "DequantizeLinear" for i in n.input[:2]))
    return {
        "file_mb": round(model_path.stat().st_size / 1e6, 2),
        "ops": dict(ops.most_common()),
        "conv_float": len(convs) - qdq_conv,
        "conv_qdq_integer": qdq_conv,
        "integer_ops": {k: v for k, v in ops.items() if k in integer_ops},
        "param_counts_by_dtype": dict(params),
        "int8_param_fraction": round(
            sum(v for k, v in params.items() if k in ("INT8", "UINT8")) / max(total, 1), 4),
    }


def _ensure_opset(src: Path, tmp: Path, minimum: int = 13) -> Path:
    """Per-channel QDQ needs opset >= 13 (InsightFace models ship as opset 11).
    Version conversion changes operator encoding only, not weights."""
    import onnx
    from onnx import version_converter

    m = onnx.load(str(src))
    current = next((o.version for o in m.opset_import if o.domain in ("", "ai.onnx")), minimum)
    if current >= minimum:
        return src
    out = tmp / "opset13.onnx"
    onnx.save(version_converter.convert_version(m, minimum), str(out))
    print(f"  upgraded opset {current} -> {minimum} for quantization")
    return out


class _CalibReader:
    """Feeds calibration batches. `set_range` (in batches) lets ONNX Runtime collect
    histograms chunk by chunk instead of holding every activation of every image in RAM."""

    def __init__(self, faces: np.ndarray, spec: models.ModelSpec, input_name: str, batch: int,
                 bar=None) -> None:
        self.faces, self.spec, self.input_name, self.batch, self.bar = faces, spec, input_name, batch, bar
        self.n_batches = -(-len(faces) // batch)
        self.pos, self.stop = 0, self.n_batches

    def __len__(self) -> int:
        return self.n_batches

    def set_range(self, start_index: int, end_index: int) -> None:
        self.pos, self.stop = start_index, min(end_index, self.n_batches)

    def get_next(self):
        if self.pos >= self.stop:
            return None
        chunk = np.asarray(self.faces[self.pos * self.batch: (self.pos + 1) * self.batch])
        self.pos += 1
        if self.bar is not None:
            self.bar.update(1)
        return {self.input_name: models.preprocess(chunk, self.spec.mean, self.spec.std)}

    def rewind(self):
        self.pos, self.stop = 0, self.n_batches


def _safe_histogram_collect(self, data_reader) -> None:
    """ONNX Runtime 1.19.2 HistogramCalibrater.collect_data, with one change: every
    intermediate output is copied into NumPy-owned memory as soon as `run` returns.
    The original crashes this laptop with an access violation (0xc0000005, memcpy in
    VCRUNTIME140) inside `np.asarray(...)` of those outputs in collect_absolute_value."""
    from onnxruntime.quantization.calibrate import HistogramCollector

    outputs = []
    while True:
        inputs = data_reader.get_next()
        if not inputs:
            break
        outputs.append([np.array(o, copy=True) for o in self.infer_session.run(None, inputs)])
    if not outputs:
        raise ValueError("No data is collected.")
    names = [o.name for o in self.infer_session.get_outputs()][: len(outputs[0])]
    merged: dict[str, list] = {}
    for row in outputs:
        for name, value in zip(names, row):
            if name in self.tensors_to_calibrate:
                merged.setdefault(name, []).append(value)
    if not self.collector:
        self.collector = HistogramCollector(
            method=self.method, symmetric=self.symmetric, num_bins=self.num_bins,
            num_quantized_bins=self.num_quantized_bins, percentile=self.percentile, scenario=self.scenario)
    self.collector.collect(merged)
    self.clear_collected_data()


def _stride(n_batches: int, limit: int = 4) -> int:
    """Largest divisor of n_batches that is <= limit (ORT requires an exact division)."""
    return max(d for d in range(1, limit + 1) if n_batches % d == 0)


def calibration_faces(dataset: str, n: int, seed: int = 0) -> np.ndarray:
    ds = data.load(dataset)
    idx = np.flatnonzero(ds.valid)
    pick = np.sort(np.random.default_rng(seed).choice(idx, min(n, len(idx)), replace=False))
    return np.asarray(ds.faces[pick])


def quantize_static(parent: str, out_name: str, calib_dataset: str, n_calib: int = 512,
                    method: str = "minmax", per_channel: bool = True, reduce_range: bool = False,
                    activation: str = "uint8", batch: int = 8, seed: int = 0) -> models.ModelSpec:
    import onnxruntime as ort
    from onnxruntime.quantization import CalibrationMethod, QuantFormat, QuantType, quantize_static as qs
    from onnxruntime.quantization import calibrate as ort_calibrate
    from onnxruntime.quantization.shape_inference import quant_pre_process

    from .progress import bar

    spec = models.get(parent)
    src = spec.resolved()
    out_path = paths.MODELS / f"{out_name}.onnx"
    faces = calibration_faces(calib_dataset, n_calib, seed)
    print("[1/3] preparing model (opset check, shape inference) ...", flush=True)
    collector = ort_calibrate.HistogramCollector
    original_entropy = collector.get_entropy_threshold
    original_collect = ort_calibrate.HistogramCalibrater.collect_data
    tensor_bar = None
    with tempfile.TemporaryDirectory() as tmp:
        src = _ensure_opset(src, Path(tmp))
        pre = Path(tmp) / "pre.onnx"
        quant_pre_process(str(src), str(pre))  # shape inference + BN folding before quantization
        input_name = ort.InferenceSession(str(pre), providers=["CPUExecutionProvider"]).get_inputs()[0].name
        calib_bar = bar(total=-(-len(faces) // batch), unit="batch",
                        desc=f"[2/3] calibrating ({method}, {len(faces)} faces)")
        reader = _CalibReader(faces, spec, input_name, batch, bar=calib_bar)
        extra = {"ActivationSymmetric": activation == "int8"}
        if method != "minmax":
            # Histogram calibrators keep every activation until collect_data returns
            # (~45 MB per face for iResNet50): collect a few batches at a time instead.
            extra["CalibStridedMinMax"] = _stride(len(reader), limit=1)

            def entropy_with_bar(self, histogram, num_quantized_bins):
                nonlocal tensor_bar
                if tensor_bar is None:
                    calib_bar.close()
                    tensor_bar = bar(total=len(self.histogram_dict), desc="[3/3] entropy thresholds",
                                     unit="tensor")
                result = original_entropy(self, histogram, num_quantized_bins)
                tensor_bar.update(1)
                return result

            collector.get_entropy_threshold = entropy_with_bar
            ort_calibrate.HistogramCalibrater.collect_data = _safe_histogram_collect
        try:
            qs(
                str(pre), str(out_path), reader,
                quant_format=QuantFormat.QDQ,
                per_channel=per_channel,
                reduce_range=reduce_range,
                activation_type=QuantType.QUInt8 if activation == "uint8" else QuantType.QInt8,
                weight_type=QuantType.QInt8,
                calibrate_method={"minmax": CalibrationMethod.MinMax, "entropy": CalibrationMethod.Entropy,
                                  "percentile": CalibrationMethod.Percentile}[method],
                extra_options=extra,
            )
        finally:
            collector.get_entropy_threshold = original_entropy
            ort_calibrate.HistogramCalibrater.collect_data = original_collect
            calib_bar.close()
            if tensor_bar is not None:
                tensor_bar.close()
    print("[3/3] quantized model written", flush=True)
    new = models.ModelSpec(
        out_name, out_path.name, spec.mean, spec.std, "int8_static", parent,
        notes=json.dumps({"calib_dataset": calib_dataset, "n_calib": len(faces), "method": method,
                          "per_channel": per_channel, "reduce_range": reduce_range,
                          "activation": activation, "seed": seed}),
    )
    models.register(new)
    return new


def quantize_dynamic(parent: str, out_name: str, include_conv: bool = True) -> models.ModelSpec:
    from onnxruntime.quantization import QuantType, quantize_dynamic as qd
    from onnxruntime.quantization.shape_inference import quant_pre_process

    spec = models.get(parent)
    out_path = paths.MODELS / f"{out_name}.onnx"
    with tempfile.TemporaryDirectory() as tmp:
        pre = Path(tmp) / "pre.onnx"
        quant_pre_process(str(spec.resolved()), str(pre))
        qd(str(pre), str(out_path), weight_type=QuantType.QInt8,
           op_types_to_quantize=["Conv", "MatMul", "Gemm"] if include_conv else ["MatMul", "Gemm"])
    new = models.ModelSpec(out_name, out_path.name, spec.mean, spec.std, "int8_dynamic", parent,
                           notes=json.dumps({"include_conv": include_conv}))
    models.register(new)
    return new


def calibration_dataset_of(spec: models.ModelSpec) -> str | None:
    try:
        return json.loads(spec.notes).get("calib_dataset")
    except (ValueError, AttributeError):
        return None
