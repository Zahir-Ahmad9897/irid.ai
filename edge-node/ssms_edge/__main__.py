"""Entry point: `python -m ssms_edge --config /etc/ssms-edge/config.json`."""
from __future__ import annotations

import argparse
import logging
import signal
import sys
import threading
import time

from . import __version__
from .config import ConfigError, load_config

log = logging.getLogger("ssms_edge")


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="ssms_edge", description="SSMS camera edge node")
    parser.add_argument("--config", required=True, help="path to config JSON (no secrets)")
    parser.add_argument("--log-level", default="INFO")
    parser.add_argument("--preview", action="store_true",
                        help="show a small local camera window (testing only; nothing is sent or stored)")
    args = parser.parse_args(argv)
    logging.basicConfig(level=args.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    try:
        cfg = load_config(args.config)
    except (ConfigError, OSError, ValueError) as exc:
        log.error("invalid configuration: %s", exc)
        return 2

    from .camera import CameraReader
    from .detector import SCRFDDetector
    from .health import HealthState, Heartbeat
    from .pipeline import Pipeline
    from .sender import CropSender, RequestsTransport, Spool

    health = HealthState()
    detector = SCRFDDetector(cfg.detector_model, cfg.detector_input_size, cfg.providers,
                             cfg.det_threshold, cfg.nms_threshold, cfg.trt_cache_dir)
    detector.warmup()
    transport = RequestsTransport(cfg.request_timeout_s, cfg.ca_bundle, cfg.client_cert, cfg.client_key)
    spool = Spool(cfg.spool_path, cfg.spool_max_messages, int(cfg.spool_max_mb * 1024 * 1024))
    sender = CropSender(spool, transport, cfg.crops_url, cfg.auth_header(), cfg.spool_max_age_s,
                        on_error=health.reporter("sender"))
    heartbeat = Heartbeat(transport, cfg.heartbeat_url, cfg.auth_header(), cfg.camera_id, __version__,
                          health, lambda: len(spool), cfg.heartbeat_interval_s)
    camera = CameraReader(cfg.camera_source, on_status=health.reporter("camera")).start()
    pipeline = Pipeline(cfg, detector, sender, camera, health, preview=args.preview)

    stop, service_stop = threading.Event(), threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    workers = [threading.Thread(target=sender.run, args=(service_stop,), name="sender", daemon=True),
               threading.Thread(target=heartbeat.run, args=(service_stop,), name="heartbeat", daemon=True)]
    for w in workers:
        w.start()
    log.info("edge node %s started for camera %s", __version__, cfg.camera_id)
    try:
        pipeline.run(stop)
    finally:
        log.info("shutting down")
        camera.stop()
        pipeline.shutdown()  # queue `final` crops for open tracks
        deadline = time.monotonic() + 5.0
        while len(spool) and time.monotonic() < deadline:
            time.sleep(0.1)  # let the sender drain; leftovers stay spooled for next boot
        service_stop.set()
        for w in workers:
            w.join(timeout=cfg.request_timeout_s + 1)
        spool.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
