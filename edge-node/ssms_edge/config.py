"""Edge node configuration: JSON file + `SSMS_EDGE_<FIELD>` env overrides.

The device secret is read ONLY from the `SSMS_DEVICE_SECRET` environment
variable (systemd EnvironmentFile); a config file containing it is rejected.
"""
from __future__ import annotations

import json
import os
import uuid
from dataclasses import dataclass, field, fields
from pathlib import Path

ENV_PREFIX = "SSMS_EDGE_"
SECRET_ENV = "SSMS_DEVICE_SECRET"


class ConfigError(ValueError):
    pass


@dataclass
class QualityConfig:
    min_face_px: int = 80
    min_det_score: float = 0.6
    max_abs_yaw: float = 30.0
    max_abs_pitch: float = 25.0
    min_blur: float = 60.0


@dataclass
class EdgeConfig:
    central_url: str = ""
    device_id: str = ""
    camera_id: str = ""
    camera_source: str | int = 0  # RTSP URL, GStreamer pipeline (contains "!") or USB index
    detector_model: str = "models/det_2.5g.onnx"
    detector_input_size: list[int] = field(default_factory=lambda: [640, 640])  # [width, height]
    providers: list[str] = field(default_factory=lambda: [
        "TensorrtExecutionProvider", "CUDAExecutionProvider", "CPUExecutionProvider"])
    trt_cache_dir: str = "trt_cache"
    det_threshold: float = 0.5
    nms_threshold: float = 0.4
    detect_fps: float = 10.0
    roi: list[int] | None = None  # [x, y, w, h] in frame pixels; None = full frame
    quality: QualityConfig = field(default_factory=QualityConfig)
    lost_seconds: float = 1.0
    best_after_s: float = 1.0
    best_every_s: float = 3.0
    motion_max_interval_s: float = 2.0
    send_context: bool = False
    night_mode: bool | str = "auto"  # true | false | "auto"
    ca_bundle: str | None = None
    client_cert: str | None = None
    client_key: str | None = None
    allow_insecure_http: bool = False  # lab/testing only
    request_timeout_s: float = 10.0
    spool_path: str = "spool/ssms-edge-spool.sqlite3"
    spool_max_age_s: float = 600.0
    spool_max_messages: int = 2000
    spool_max_mb: float = 200.0
    heartbeat_interval_s: float = 10.0
    device_secret: str = field(default="", repr=False)

    @property
    def crops_url(self) -> str:
        return self.central_url.rstrip("/") + "/edge/v1/crops"

    @property
    def heartbeat_url(self) -> str:
        return self.central_url.rstrip("/") + "/edge/v1/heartbeat"

    def auth_header(self) -> str:
        return f"Device {self.device_id}.{self.device_secret}"

    def validate(self, require_secret: bool = True) -> None:
        url = self.central_url.lower()
        if not (url.startswith("https://") or (self.allow_insecure_http and url.startswith("http://"))):
            raise ConfigError("central_url must be https:// (set allow_insecure_http only for lab tests).")
        for name in ("device_id", "camera_id"):  # central parses both as UUIDs
            value = getattr(self, name)
            try:
                canonical = str(uuid.UUID(value))
            except (ValueError, AttributeError, TypeError):
                canonical = None
            if canonical is None or canonical != str(value).lower():
                raise ConfigError(f"{name} must be a canonical UUID string (as issued by central).")
            setattr(self, name, canonical)
        if require_secret and not self.device_secret:
            raise ConfigError(f"{SECRET_ENV} environment variable is not set.")
        if len(self.detector_input_size) != 2 or any(v <= 0 or v % 32 for v in self.detector_input_size):
            raise ConfigError("detector_input_size must be [width, height], multiples of 32 (e.g. 640x640, 480x480).")
        if self.detect_fps <= 0:
            raise ConfigError("detect_fps must be > 0.")
        if self.roi is not None and (len(self.roi) != 4 or self.roi[2] <= 0 or self.roi[3] <= 0 or min(self.roi[:2]) < 0):
            raise ConfigError("roi must be [x, y, w, h] with positive w/h.")
        if self.night_mode not in (True, False, "auto"):
            raise ConfigError('night_mode must be true, false or "auto".')
        if self.client_key and not self.client_cert:
            raise ConfigError("client_key requires client_cert.")


def _parse_env(raw: str, current):
    if isinstance(current, bool):
        if raw.lower() in ("1", "true", "yes", "on"):
            return True
        if raw.lower() in ("0", "false", "no", "off"):
            return False
        return raw  # e.g. night_mode="auto"
    if isinstance(current, int):
        return int(raw)
    if isinstance(current, float):
        return float(raw)
    if isinstance(current, (list, dict, QualityConfig)) or current is None:
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            return raw
    return raw


def load_config(path: str | os.PathLike | None, env: dict[str, str] | None = None,
                require_secret: bool = True) -> EdgeConfig:
    env = dict(os.environ if env is None else env)
    data: dict = {}
    base = Path.cwd()
    if path:
        p = Path(path)
        data = json.loads(p.read_text(encoding="utf-8"))
        base = p.resolve().parent
    if "device_secret" in data:
        raise ConfigError(f"device_secret must not be in the config file; use {SECRET_ENV}.")
    names = {f.name for f in fields(EdgeConfig)} - {"device_secret"}
    unknown = set(data) - names
    if unknown:
        raise ConfigError(f"Unknown config keys: {sorted(unknown)}")

    cfg = EdgeConfig()
    for name in names:
        if name in data:
            setattr(cfg, name, data[name])
        raw = env.get(ENV_PREFIX + name.upper())
        if raw is not None:
            setattr(cfg, name, _parse_env(raw, getattr(cfg, name)))
    if isinstance(cfg.quality, dict):
        cfg.quality = QualityConfig(**cfg.quality)
    if isinstance(cfg.camera_source, str) and cfg.camera_source.isdigit():
        cfg.camera_source = int(cfg.camera_source)
    cfg.device_secret = env.get(SECRET_ENV, "")
    for name in ("detector_model", "spool_path", "trt_cache_dir", "ca_bundle", "client_cert", "client_key"):
        value = getattr(cfg, name)
        if value and not Path(value).is_absolute():
            setattr(cfg, name, str(base / value))
    cfg.validate(require_secret=require_secret)
    return cfg
