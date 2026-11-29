"""Threaded camera reader that always serves the latest frame.

A background thread drains the capture continuously, so stale buffered frames
are dropped and the pipeline always sees the newest image. On failure the
capture is reopened with exponential backoff (first retry after 1 s, max 30 s).
"""
from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from typing import Callable

import numpy as np

log = logging.getLogger(__name__)


@dataclass
class Frame:
    image: np.ndarray
    t_mono: float  # time.monotonic() at capture
    t_wall: float  # time.time() at capture (UTC epoch seconds)
    seq: int


def open_capture(source):
    import cv2

    if isinstance(source, str) and "!" in source:
        cap = cv2.VideoCapture(source, cv2.CAP_GSTREAMER)
    elif isinstance(source, str):
        cap = cv2.VideoCapture(source, cv2.CAP_FFMPEG)
    else:
        cap = cv2.VideoCapture(source)
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    return cap


class CameraReader:
    def __init__(self, source, opener: Callable = open_capture, first_retry_s: float = 1.0,
                 max_retry_s: float = 30.0, on_status: Callable[[str | None], None] | None = None):
        self._source = source
        self._opener = opener
        self._first_retry = min(first_retry_s, 5.0)
        self._max_retry = max_retry_s
        self._on_status = on_status or (lambda _msg: None)
        self._cond = threading.Condition()
        self._latest: Frame | None = None
        self._served_seq = 0
        self._seq = 0
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> "CameraReader":
        self._thread = threading.Thread(target=self._run, name="camera", daemon=True)
        self._thread.start()
        return self

    def stop(self, timeout: float = 3.0) -> None:
        self._stop.set()
        with self._cond:
            self._cond.notify_all()
        if self._thread:
            self._thread.join(timeout)

    def read(self, timeout: float = 1.0) -> Frame | None:
        """Return the newest frame not yet served, waiting up to `timeout` seconds."""
        deadline = time.monotonic() + timeout
        with self._cond:
            while self._latest is None or self._latest.seq <= self._served_seq:
                remaining = deadline - time.monotonic()
                if remaining <= 0 or self._stop.is_set():
                    return None
                self._cond.wait(remaining)
            self._served_seq = self._latest.seq
            return self._latest

    def _run(self) -> None:
        backoff = self._first_retry
        while not self._stop.is_set():
            cap = None
            try:
                cap = self._opener(self._source)
                if cap is None or not cap.isOpened():
                    raise OSError("camera open failed")
                self._on_status(None)
                log.info("camera connected")
                backoff = self._first_retry
                while not self._stop.is_set():
                    ok, image = cap.read()
                    if not ok or image is None:
                        raise OSError("camera read failed")
                    with self._cond:
                        self._seq += 1
                        self._latest = Frame(image, time.monotonic(), time.time(), self._seq)
                        self._cond.notify_all()
            except Exception as exc:  # noqa: BLE001 - any capture failure means reconnect
                self._on_status(f"camera: {exc}")
                log.warning("camera error (%s); retrying in %.1fs", exc, backoff)
            finally:
                if cap is not None:
                    try:
                        cap.release()
                    except Exception:  # noqa: BLE001
                        pass
            if self._stop.wait(backoff):
                break
            backoff = min(backoff * 2, self._max_retry)
