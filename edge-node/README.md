# SSMS edge node

The SSMS edge node runs once per camera, on a Jetson Orin Nano in production. A normal Linux or Windows PC with CPU onnxruntime also works, for testing.

```
camera (RTSP/USB) -> latest-frame reader -> motion gate -> SCRFD (onnxruntime)
  -> IoU tracker -> quality gate (size, det score, yaw/pitch, blur) -> ArcFace 5-pt align 112x112
  -> per-track selector (early / best / final) -> SQLite spool -> HTTPS POST /edge/v1/crops
```

**Video and full frames never leave the node.** For each person pass it sends 1 to 3 aligned 112x112 JPEG crops. When `send_context=true` (attendance cameras only), each crop also carries a 256x256 context crop that the central liveness model needs. A heartbeat goes to `/edge/v1/heartbeat` every 10 s.

The wire format is `crop.v1`, defined by `backend/src/edge/contract.py`. Alignment must stay pixel-identical to `backend/src/align.py`, and both properties are covered by tests.

## Layout

| Module | Responsibility |
|---|---|
| `ssms_edge/config.py` | Loads the JSON config, applies `SSMS_EDGE_<FIELD>` env overrides and validates. The secret comes only from `SSMS_DEVICE_SECRET`. |
| `camera.py` | Threaded reader that always serves the newest frame and reconnects with backoff (1 s, doubling to 30 s). |
| `motion.py` | Frame-difference gate on a downscaled grayscale ROI. It forces a detection at least every 2 s. |
| `night.py` | Auto night/IR mode based on low mean saturation, re-checked every 5 s. |
| `detector.py` | SCRFD decode on plain onnxruntime (strides 8/16/32, 2 anchors, NMS). |
| `tracker.py` | Greedy IoU tracker (IoU ≥ 0.3). Track IDs are `<boot_epoch>-<n>`; a track ends after `lost_seconds`. |
| `quality.py` | Pose estimate from the 5 landmarks, Laplacian blur, the gate and a ranking score. |
| `align.py` | Copy of the backend alignment (`arcface-5pt-112-v1`). |
| `selector.py` | Crop policy: `early`, `best` after 1 s then every 3 s, `final` when the track ends. |
| `context.py` | Square context region of 3.2 × the face box, resized to 256x256, plus the face box in that image's coordinates. |
| `message.py` | Builds the `crop.v1` JSON (JPEG quality 95, base64). |
| `sender.py` | SQLite spool and ordered delivery with retry and drop rules. |
| `health.py` | fps, thermal-zone temperature, last error and the heartbeat loop. |
| `pipeline.py`, `__main__.py` | Wiring; `python -m ssms_edge --config path.json`; clean shutdown on SIGTERM. |

### Delivery rules

| Response | Action |
|---|---|
| 200 / 202 (any 2xx, including `"duplicate": true`) | Delivered, removed from the spool. |
| 400 / 401 / 403 / 404 / 409 / 413 / 422, other 3xx/4xx | Permanent: dropped and logged, never retried. |
| 408 / 429 / 5xx / network or TLS error | Retried with exponential backoff (1 s doubling to 60 s, ±20 % jitter). `Retry-After` (seconds or HTTP date, capped at 300 s) takes precedence. |

- Messages go out oldest first. A message being retried holds back the ones after it.
- Messages older than `spool_max_age_s` (600 s, measured from capture time) are dropped. The central node rejects anything older than 15 minutes.
- The spool is limited by `spool_max_messages` and `spool_max_mb`. When it is full, the oldest messages are evicted.
- The spool survives restarts. On SIGTERM the node queues `final` crops for any open tracks, then gives the sender up to 5 s to drain.

### Pose approximation

`quality.estimate_pose` first rotates the landmarks so the eye line is level, then estimates:

- **Yaw:** `atan((nose_x - face_mid_x) / half_eye_distance)`.
- **Pitch:** `atan((t - t0) / 0.5)`, where `t` is the nose's vertical position between the eye line and the mouth line, and `t0` is the same value for the ArcFace template.

Both are rough, about ±10°. They are good enough for a gate but not for measuring head pose.

## Jetson Orin Nano setup (JetPack 6.x)

1. Flash JetPack 6 and keep NTP on. The central node rejects crops whose clock is more than 5 minutes off.
2. Create a user and directories:
   ```bash
   sudo useradd --system --home /opt/ssms-edge --shell /usr/sbin/nologin ssms-edge
   sudo usermod -aG video,render ssms-edge
   sudo mkdir -p /opt/ssms-edge/models /etc/ssms-edge
   sudo cp -r ssms_edge requirements.txt /opt/ssms-edge/
   ```
3. Create a Python env that can see the system TensorRT:
   ```bash
   sudo python3 -m venv --system-site-packages /opt/ssms-edge/venv
   sudo /opt/ssms-edge/venv/bin/pip install numpy==1.26.4 opencv-python-headless==4.10.0.84 requests==2.32.3
   # GPU onnxruntime: install the wheel built for your JetPack/CUDA/Python, e.g. from
   # https://elinux.org/Jetson_Zoo#ONNX_Runtime or NVIDIA's jetson-ai-lab pypi index.
   # Do NOT also install the CPU `onnxruntime` package.
   sudo /opt/ssms-edge/venv/bin/pip install onnxruntime_gpu-<version>-cp310-cp310-linux_aarch64.whl
   /opt/ssms-edge/venv/bin/python -c "import onnxruntime as o; print(o.get_available_providers())"
   ```
4. Model files are not downloaded or committed by this repo. Take `det_2.5g.onnx` from the InsightFace `buffalo_s` model pack (`det_500m.onnx` and `det_10g.onnx` also work), copy it to `/opt/ssms-edge/models/`, and check its checksum against your release record.
5. Configure: copy `config.example.json` to `/etc/ssms-edge/config.json` and set `central_url`, `device_id` (UUID issued by central), `camera_id` and `camera_source`. On the device, use absolute paths:
   ```json
   "detector_model": "/opt/ssms-edge/models/det_2.5g.onnx",
   "spool_path": "/var/lib/ssms-edge/spool.sqlite3",
   "trt_cache_dir": "/var/lib/ssms-edge/trt_cache"
   ```
   Relative paths resolve against the config file's directory, and `/etc` is read-only for the service.
6. Store the secret:
   ```bash
   echo 'SSMS_DEVICE_SECRET=<issued by central>' | sudo tee /etc/ssms-edge/ssms-edge.env
   sudo chown root:ssms-edge /etc/ssms-edge/ssms-edge.env && sudo chmod 0640 /etc/ssms-edge/ssms-edge.env
   ```
7. Install the service:
   ```bash
   sudo cp deploy/ssms-edge.service /etc/systemd/system/
   sudo systemctl daemon-reload && sudo systemctl enable --now ssms-edge
   journalctl -u ssms-edge -f
   ```
   The first start with the TensorRT provider builds an FP16 engine and caches it in `trt_cache_dir`, which can take minutes. `scripts/build_trt_engine.sh` runs `trtexec` to validate and benchmark the conversion. It also documents an optional INT8 build with a calibration cache.

Performance knobs:

- `detector_input_size`: `[640, 640]` by default. `[480, 480]` is faster but finds fewer small faces.
- `detect_fps`: 10 by default.
- `roi`: detection runs only inside this region.
- `providers`: tried in order, skipping any that are unavailable.
- `camera_source`: a GStreamer pipeline (a string containing `!`) uses the Jetson hardware decoder, provided OpenCV was built with GStreamer. The pip wheel was not.

## Configuration

Every field in `config.example.json` can be overridden with `SSMS_EDGE_<FIELD_NAME>`, for example `SSMS_EDGE_DETECT_FPS=8` or `SSMS_EDGE_ROI=[0,100,1280,600]`. Lists and objects are given as JSON.

- `device_secret` is never read from the file. A config file that contains it is rejected.
- `central_url` must use `https://`. `allow_insecure_http` exists for lab tests only.
- `night_mode` accepts `true`, `false` or `"auto"`.

## Security notes

- **TLS:** requests verifies the server certificate by default. Set `ca_bundle` to pin a private CA. Redirects are not followed.
- **Device secret:** sent as `Authorization: Device <device_id>.<device_secret>`. It lives only in the root-owned EnvironmentFile and is never logged; config and sender `repr`s hide it. Rotate it on the central node if a device is lost.
- **mTLS (optional):** set `client_cert` and `client_key` (PEM, readable only by `ssms-edge`) when the central reverse proxy requires client certificates.
- **Data at rest:** the spool holds biometric crops until they are delivered or reach 600 s, with file mode 0600 inside a 0700 `StateDirectory`. Frames are only ever in memory.
- **Logs:** contain message IDs, kinds, track IDs and HTTP status. They never contain images, base64, the Authorization header or secrets. Camera URLs are not logged because RTSP URLs often embed credentials.
- **systemd hardening:** non-root user, `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, no capabilities, `UMask=0077`, and write access to `/var/lib/ssms-edge` only.

## Testing

No models, camera or network are needed:

```bash
pip install -r requirements-dev.txt
cd edge-node && python -m pytest -q -p no:cacheprovider --basetemp=../.pytest_tmp tests
```

`tests/test_align_parity.py` and `tests/test_contract.py` import `backend/src/align.py` and `backend/src/edge/contract.py` from the sibling `backend/` directory. The contract test is skipped cleanly if pydantic is not installed.

`tests/test_pipeline.py` runs the whole pipeline with a fake detector and a fake sender.
