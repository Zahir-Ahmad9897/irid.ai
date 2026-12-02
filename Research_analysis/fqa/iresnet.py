"""iResNet50 (InsightFace arcface_torch definition) and robust checkpoint loading.

Only needed for the RQ4 checkpoint sweep (requires PyTorch, e.g. on Kaggle).
The ONNX op census of the released model (53 Conv, 26 BN, 25 PRelu) matches this
definition: 24 IBasicBlocks of layers [3, 4, 14, 3], pre-activation BN, no final ReLU.
"""

from __future__ import annotations

from collections import OrderedDict

import numpy as np
import torch
from torch import nn


def conv3x3(i, o, stride=1):
    return nn.Conv2d(i, o, 3, stride, 1, bias=False)


class IBasicBlock(nn.Module):
    def __init__(self, inplanes, planes, stride=1, downsample=None):
        super().__init__()
        self.bn1 = nn.BatchNorm2d(inplanes, eps=1e-05)
        self.conv1 = conv3x3(inplanes, planes)
        self.bn2 = nn.BatchNorm2d(planes, eps=1e-05)
        self.prelu = nn.PReLU(planes)
        self.conv2 = conv3x3(planes, planes, stride)
        self.bn3 = nn.BatchNorm2d(planes, eps=1e-05)
        self.downsample = downsample

    def forward(self, x):
        out = self.bn3(self.conv2(self.prelu(self.bn2(self.conv1(self.bn1(x))))))
        return out + (self.downsample(x) if self.downsample is not None else x)


class IResNet(nn.Module):
    def __init__(self, layers=(3, 4, 14, 3), num_features=512, fc_bias=True):
        super().__init__()
        self.inplanes = 64
        self.conv1 = nn.Conv2d(3, 64, 3, 1, 1, bias=False)
        self.bn1 = nn.BatchNorm2d(64, eps=1e-05)
        self.prelu = nn.PReLU(64)
        self.layer1 = self._make_layer(64, layers[0])
        self.layer2 = self._make_layer(128, layers[1])
        self.layer3 = self._make_layer(256, layers[2])
        self.layer4 = self._make_layer(512, layers[3])
        self.bn2 = nn.BatchNorm2d(512, eps=1e-05)
        self.dropout = nn.Dropout(p=0.0)
        self.fc = nn.Linear(512 * 7 * 7, num_features, bias=fc_bias)
        self.features = nn.BatchNorm1d(num_features, eps=1e-05)

    def _make_layer(self, planes, blocks, stride=2):
        downsample = nn.Sequential(nn.Conv2d(self.inplanes, planes, 1, stride, bias=False),
                                   nn.BatchNorm2d(planes, eps=1e-05))
        layers = [IBasicBlock(self.inplanes, planes, stride, downsample)]
        self.inplanes = planes
        layers += [IBasicBlock(planes, planes) for _ in range(1, blocks)]
        return nn.Sequential(*layers)

    def forward(self, x):
        x = self.prelu(self.bn1(self.conv1(x)))
        x = self.layer4(self.layer3(self.layer2(self.layer1(x))))
        x = self.dropout(torch.flatten(self.bn2(x), 1))
        return self.features(self.fc(x))


BACKBONE_KEYS = ("state_dict_backbone", "backbone", "model_state_dict", "state_dict", "model", "net")


def _find_state_dict(obj) -> OrderedDict:
    if isinstance(obj, nn.Module):
        return obj.state_dict()
    if isinstance(obj, dict):
        for key in BACKBONE_KEYS:
            if key in obj and isinstance(obj[key], (dict, nn.Module)):
                return _find_state_dict(obj[key])
        if obj and all(torch.is_tensor(v) for v in obj.values()):
            return obj
    raise ValueError(f"No backbone state dict found; top-level keys: {list(obj)[:20] if isinstance(obj, dict) else type(obj)}")


def _clean(sd: dict) -> OrderedDict:
    out = OrderedDict()
    for k, v in sd.items():
        for prefix in ("module.", "backbone.", "model.", "_orig_mod."):
            if k.startswith(prefix):
                k = k[len(prefix):]
        out[k] = v
    return out


def load_backbone(checkpoint_path: str) -> tuple[IResNet, str]:
    """Return (model in eval mode, description of how it was matched)."""
    raw = torch.load(checkpoint_path, map_location="cpu", weights_only=False)
    sd = _clean(_find_state_dict(raw))
    errors = []
    for fc_bias in (True, False):
        model = IResNet(fc_bias=fc_bias)
        target = model.state_dict()
        named = {k: v for k, v in sd.items() if k in target}
        if len(named) == len(target) and all(named[k].shape == target[k].shape for k in target):
            model.load_state_dict(named, strict=True)
            return model.eval(), f"name match (fc_bias={fc_bias})"
        # Positional match: same tensors in the same order with the same shapes,
        # e.g. a custom implementation that named layers bn_out / bn_fc.
        src = [(k, v) for k, v in sd.items() if not k.endswith("num_batches_tracked")
               and not k.startswith(("fc_head", "arcface", "margin", "head", "partial_fc", "softmax"))]
        dst = [k for k in target if not k.endswith("num_batches_tracked")]
        if len(src) >= len(dst) and all(src[i][1].shape == target[dst[i]].shape for i in range(len(dst))):
            mapped = {dst[i]: src[i][1] for i in range(len(dst))}
            model.load_state_dict(mapped, strict=False)
            return model.eval(), f"positional match (fc_bias={fc_bias}); first source keys {[k for k, _ in src[:3]]}"
        missing = [k for k in target if k not in sd][:5]
        errors.append(f"fc_bias={fc_bias}: missing e.g. {missing}")
    raise ValueError("Checkpoint does not match iResNet50: " + "; ".join(errors)
                     + f". Checkpoint keys start with {list(sd)[:8]}")


class TorchEmbedder:
    """FP32 GPU/CPU embedding with the backend preprocessing (127.5 / 128)."""

    def __init__(self, model: IResNet, device: str = "cuda", mean: float = 127.5, std: float = 128.0):
        self.model, self.device, self.mean, self.std = model.to(device).eval(), device, mean, std

    @torch.no_grad()
    def __call__(self, faces_bgr: np.ndarray) -> np.ndarray:
        rgb = np.ascontiguousarray(faces_bgr[..., ::-1].transpose(0, 3, 1, 2)).astype(np.float32)
        x = torch.from_numpy((rgb - self.mean) / self.std).to(self.device)
        return self.model(x).float().cpu().numpy()


def export_onnx(model: IResNet, out_path: str) -> None:
    model = model.cpu().eval()
    dummy = torch.zeros(1, 3, 112, 112)
    kwargs = dict(input_names=["input"], output_names=["embedding"],
                  dynamic_axes={"input": {0: "batch_size"}, "embedding": {0: "batch_size"}},
                  opset_version=13, do_constant_folding=True)
    try:
        # torch >= 2.9 defaults to the dynamo exporter (needs onnxscript, ignores opset 13);
        # the classic TorchScript exporter matches how the released ONNX model was made.
        torch.onnx.export(model, dummy, out_path, dynamo=False, **kwargs)
    except TypeError:  # torch < 2.5 has no `dynamo` argument
        torch.onnx.export(model, dummy, out_path, **kwargs)
