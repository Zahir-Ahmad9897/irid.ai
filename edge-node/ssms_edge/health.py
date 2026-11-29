"""Health: fps counter, SoC temperature, last error, heartbeat loop."""
from __future__ import annotations

import glob
import json
import logging
import os
import threading
import time
from collections import deque
from typing import Callable

from .sender import TransportError

log = logging.getLogger(__name__)


class FpsCounter:
    def __init__(self, window_s: float = 5.0):
        self.window_s = window_s
        self._ticks: deque[float] = deque()
        self._lock = threading.Lock()

    def tick(self, now: float) -> None:
        with self._lock:
            self._ticks.append(now)
            self._trim(now)

    def fps(self, now: float) -> float:
        with self._lock:
            self._trim(now)
            if len(self._ticks) < 2:
                return 0.0
            span = max(now - self._ticks[0], 1e-6)
            return round((len(self._ticks) - 1) / span, 2)

    def _trim(self, now: float) -> None:
        while self._ticks and now - self._ticks[0] > self.window_s:
            self._ticks.popleft()


def read_temperature_c(root: str = "/sys/class/thermal") -> float | None:
    """Hottest thermal zone in degrees C (Jetson/Linux), or None if unavailable."""
    temps = []
    for path in glob.glob(os.path.join(root, "thermal_zone*", "temp")):
        try:
            with open(path, encoding="ascii") as fh:
                value = float(fh.read().strip())
        except (OSError, ValueError):
            continue
        value = value / 1000.0 if abs(value) > 200 else value  # millidegrees on Linux
        if -40.0 < value < 150.0:
            temps.append(value)
    return round(max(temps), 1) if temps else None


class HealthState:
    """Thread-safe error registry keyed by component; last_error = most recent active one."""

    def __init__(self):
        self.fps = FpsCounter()
        self._errors: dict[str, tuple[float, str]] = {}
        self._lock = threading.Lock()

    def reporter(self, key: str) -> Callable[[str | None], None]:
        return lambda msg: self.set_error(key, msg)

    def set_error(self, key: str, message: str | None) -> None:
        with self._lock:
            if message is None:
                self._errors.pop(key, None)
            else:
                self._errors[key] = (time.time(), message[:200])

    @property
    def last_error(self) -> str | None:
        with self._lock:
            if not self._errors:
                return None
            return max(self._errors.values())[1]


class Heartbeat:
    def __init__(self, transport, url: str, auth_header: str, camera_id: str, version: str,
                 state: HealthState, queue_depth: Callable[[], int], interval_s: float = 10.0,
                 temperature: Callable[[], float | None] = read_temperature_c,
                 clock: Callable[[], float] = time.monotonic):
        self.transport = transport
        self.url = url
        self._auth = auth_header
        self.camera_id = camera_id
        self.version = version
        self.state = state
        self.queue_depth = queue_depth
        self.interval_s = interval_s
        self.temperature = temperature
        self.clock = clock

    def __repr__(self) -> str:
        return f"Heartbeat(url={self.url!r})"

    def payload(self) -> dict:
        return {
            "camera_id": self.camera_id,
            "fps": float(self.state.fps.fps(self.clock())),
            "temperature_c": self.temperature(),
            "queue_depth": int(self.queue_depth()),
            "last_error": self.state.last_error,
            "version": self.version,
        }

    def send_once(self) -> bool:
        body = json.dumps(self.payload()).encode("utf-8")
        headers = {"Authorization": self._auth, "Content-Type": "application/json"}
        try:
            resp = self.transport.post(self.url, body, headers)
        except TransportError as exc:
            log.warning("heartbeat failed: %s", exc)
            return False
        if not 200 <= resp.status < 300:
            log.warning("heartbeat rejected: HTTP %s", resp.status)
            return False
        return True

    def run(self, stop: threading.Event) -> None:
        while not stop.is_set():
            try:
                self.send_once()
            except Exception:  # noqa: BLE001
                log.exception("heartbeat loop error")
            stop.wait(self.interval_s)
