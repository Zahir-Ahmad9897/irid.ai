import json
import uuid
from pathlib import Path

import pytest

from ssms_edge.config import ConfigError, load_config
from ssms_edge.health import FpsCounter, HealthState, Heartbeat, read_temperature_c
from ssms_edge.sender import Response, TransportError

CAM = str(uuid.uuid4())
DEV = str(uuid.uuid4())
EXAMPLE = Path(__file__).resolve().parents[1] / "config.example.json"


def _write(tmp_path, **over):
    data = {"central_url": "https://central.example", "device_id": DEV, "camera_id": CAM,
            "camera_source": "rtsp://cam.local/stream"}
    data.update(over)
    p = tmp_path / "config.json"
    p.write_text(json.dumps(data))
    return p


def test_load_with_env_secret_and_overrides(tmp_path):
    env = {"SSMS_DEVICE_SECRET": "abc", "SSMS_EDGE_DETECT_FPS": "7.5", "SSMS_EDGE_SEND_CONTEXT": "true",
           "SSMS_EDGE_DETECTOR_INPUT_SIZE": "[480, 480]", "SSMS_EDGE_CAMERA_SOURCE": "0"}
    cfg = load_config(_write(tmp_path, quality={"min_face_px": 64}), env=env)
    assert cfg.detect_fps == 7.5 and cfg.send_context is True and cfg.detector_input_size == [480, 480]
    assert cfg.camera_source == 0 and cfg.quality.min_face_px == 64 and cfg.quality.min_blur == 60.0
    assert cfg.auth_header() == f"Device {DEV}.abc"
    assert cfg.crops_url == "https://central.example/edge/v1/crops"
    assert Path(cfg.spool_path).is_absolute() and Path(cfg.spool_path).parent.parent == tmp_path
    assert "abc" not in repr(cfg)


def test_secret_in_file_rejected(tmp_path):
    with pytest.raises(ConfigError, match="SSMS_DEVICE_SECRET"):
        load_config(_write(tmp_path, device_secret="x"), env={"SSMS_DEVICE_SECRET": "abc"})


def test_missing_secret_rejected(tmp_path):
    with pytest.raises(ConfigError):
        load_config(_write(tmp_path), env={})


@pytest.mark.parametrize("over", [
    {"central_url": "http://central.example"},
    {"camera_id": "not-a-uuid"},
    {"device_id": "edge-gate-a-01"},
    {"detector_input_size": [500, 500]},
    {"night_mode": "sometimes"},
    {"typo_key": 1},
])
def test_invalid_config(tmp_path, over):
    with pytest.raises(ConfigError):
        load_config(_write(tmp_path, **over), env={"SSMS_DEVICE_SECRET": "abc"})


def test_example_config_loads_without_secret_inside():
    data = json.loads(EXAMPLE.read_text())
    assert "device_secret" not in data
    cfg = load_config(EXAMPLE, env={"SSMS_DEVICE_SECRET": "abc"})
    assert cfg.spool_max_age_s == 600


def test_fps_counter():
    f = FpsCounter(window_s=5)
    for i in range(11):
        f.tick(i * 0.1)
    assert f.fps(1.0) == pytest.approx(10.0)
    assert f.fps(100.0) == 0.0


def test_temperature(tmp_path):
    assert read_temperature_c(str(tmp_path)) is None
    for i, v in enumerate(("45500", "51250", "garbage")):
        (tmp_path / f"thermal_zone{i}").mkdir()
        (tmp_path / f"thermal_zone{i}" / "temp").write_text(v)
    assert read_temperature_c(str(tmp_path)) == 51.2


class _T:
    def __init__(self, result):
        self.result, self.calls = result, []

    def post(self, url, body, headers):
        self.calls.append((url, json.loads(body), headers))
        if isinstance(self.result, Exception):
            raise self.result
        return Response(self.result)


def test_heartbeat_payload_and_errors():
    state = HealthState()
    state.set_error("camera", "camera: read failed")
    t = _T(200)
    hb = Heartbeat(t, "https://c/edge/v1/heartbeat", "Device d.s", CAM, "0.1.0", state, lambda: 4,
                   temperature=lambda: 48.0, clock=lambda: 0.0)
    assert hb.send_once()
    _, body, headers = t.calls[0]
    assert body == {"camera_id": CAM, "fps": 0.0, "temperature_c": 48.0, "queue_depth": 4,
                    "last_error": "camera: read failed", "version": "0.1.0"}
    assert headers["Authorization"] == "Device d.s"
    state.set_error("camera", None)
    assert hb.payload()["last_error"] is None
    assert not Heartbeat(_T(TransportError("Timeout")), "u", "a", CAM, "v", state, lambda: 0).send_once()
    assert not Heartbeat(_T(503), "u", "a", CAM, "v", state, lambda: 0).send_once()
