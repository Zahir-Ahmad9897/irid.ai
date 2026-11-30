"""Per-frame pipeline: motion gate -> SCRFD -> tracker -> quality -> align -> selector -> spool.

Only aligned crops (and optional context crops) are queued; frames are never
stored or sent. `process_frame` is clock-injected so it is testable without a
camera or model.
"""
from __future__ import annotations

import logging
import threading
import time

from .align import align_face
from .config import EdgeConfig
from .context import context_crop
from .message import CropCandidate, build_crop_message
from .motion import MotionGate, crop_roi
from .night import NightModeDetector
from .quality import FaceQuality, QualityGate, blur_score, estimate_pose
from .selector import CropSelector
from .tracker import IoUTracker

log = logging.getLogger(__name__)


class Pipeline:
    def __init__(self, cfg: EdgeConfig, detector, sender, camera=None, health=None, boot_epoch: int | None = None,
                 preview: bool = False):
        self.cfg = cfg
        self.preview = preview  # local-only window; frames never leave the node
        self.last_dets = []
        self.detector = detector
        self.sender = sender
        self.camera = camera
        self.health = health
        self.tracker = IoUTracker(0.3, cfg.lost_seconds, boot_epoch)
        self.selector = CropSelector(cfg.best_after_s, cfg.best_every_s)
        q = cfg.quality
        self.gate = QualityGate(q.min_face_px, q.min_det_score, q.max_abs_yaw, q.max_abs_pitch, q.min_blur)
        self.motion = MotionGate(roi=cfg.roi, max_interval_s=cfg.motion_max_interval_s)
        self.night = NightModeDetector(cfg.night_mode)
        self.sent = 0

    def _detect(self, frame):
        sub, x0, y0 = crop_roi(frame, self.cfg.roi)
        dets = self.detector.detect(sub)
        return [d.offset(x0, y0) for d in dets] if (x0 or y0) else dets

    def _candidate(self, frame, det, wall: float, night: bool) -> CropCandidate | None:
        face_px = int(round(float(det.box[2] - det.box[0])))
        if not self.gate.prefilter(det.score, face_px):
            return None
        aligned = align_face(frame, det.kps)
        if aligned is None:
            return None
        yaw, pitch = estimate_pose(det.kps)
        q = FaceQuality(float(det.score), face_px, yaw, pitch, blur_score(aligned))
        if self.gate.reject_reason(q):
            return None
        context = context_crop(frame, det.box) if self.cfg.send_context else None
        return CropCandidate(self.gate.score(q), wall, aligned, q, night, context)

    def _emit(self, track_id: str, emissions) -> None:
        for kind, cand in emissions:
            msg = build_crop_message(self.cfg.camera_id, track_id, kind, cand)
            self.sender.enqueue(msg, cand.captured_at)
            self.sent += 1
            log.info("queued %s crop track=%s message=%s", kind, track_id, msg["message_id"])

    def process_frame(self, frame, now: float, wall: float) -> None:
        night = self.night.update(frame, now)
        moving = self.motion.should_detect(frame, now)
        dets = self._detect(frame) if (moving or self.tracker.active) else []
        self.last_dets = dets
        matched, ended = self.tracker.update(dets, now)
        for track in ended:
            self._emit(track.track_id, self.selector.end(track.track_id))
        for track, det in matched:
            cand = self._candidate(frame, det, wall, night)
            self._emit(track.track_id, self.selector.update(track.track_id, track.first_seen, now, cand))

    def end_tracks(self, now: float) -> None:
        for track in self.tracker.update([], now)[1]:
            self._emit(track.track_id, self.selector.end(track.track_id))

    def shutdown(self) -> None:
        for track in self.tracker.flush():
            self._emit(track.track_id, self.selector.end(track.track_id))

    def _show_preview(self, frame) -> bool:
        """Draw a small on-screen preview. Returns True when the user presses q."""
        import cv2

        view = frame.copy()
        for det in self.last_dets:
            x1, y1, x2, y2 = (int(v) for v in det.box)
            cv2.rectangle(view, (x1, y1), (x2, y2), (0, 200, 0), 2)
            cv2.putText(view, f"face {det.score:.2f}", (x1, max(y1 - 6, 12)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 200, 0), 1)
        cv2.putText(view, f"sent {self.sent} | q to quit", (8, 20),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 2)
        height, width = view.shape[:2]
        small = cv2.resize(view, (360, int(height * 360 / max(width, 1))))
        if not hasattr(self, "_window"):
            self._window = _PreviewWindow()
        return self._window.show(cv2.cvtColor(small, cv2.COLOR_BGR2RGB))

    def run(self, stop: threading.Event) -> None:
        period = 1.0 / self.cfg.detect_fps
        next_t = time.monotonic()
        while not stop.is_set():
            wait = next_t - time.monotonic()
            if wait > 0 and stop.wait(wait):
                break
            next_t = max(next_t + period, time.monotonic())
            frame = self.camera.read(timeout=1.0)
            if frame is None:
                self.end_tracks(time.monotonic())
                continue
            try:
                self.process_frame(frame.image, frame.t_mono, frame.t_wall)
                if self.preview:
                    try:
                        if self._show_preview(frame.image):
                            stop.set()
                    except Exception:  # noqa: BLE001 - preview is optional; never stop recognition
                        log.exception("preview unavailable; continuing without it")
                        self.preview = False
                if self.health:
                    self.health.fps.tick(time.monotonic())
                    self.health.set_error("pipeline", None)
            except Exception as exc:  # noqa: BLE001 - one bad frame must not kill the node
                log.exception("frame processing failed")
                if self.health:
                    self.health.set_error("pipeline", f"pipeline: {type(exc).__name__}")


class _PreviewWindow:
    """Tkinter window (works with headless OpenCV). Local display only."""

    def __init__(self):
        import tkinter as tk

        self.closed = False
        self.root = tk.Tk()
        self.root.title("SSMS edge preview")
        self.root.attributes("-topmost", True)
        self.label = tk.Label(self.root)
        self.label.pack()
        self.root.protocol("WM_DELETE_WINDOW", self._close)
        self.root.bind("q", lambda _e: self._close())

    def _close(self):
        self.closed = True

    def show(self, rgb) -> bool:
        from PIL import Image, ImageTk

        if self.closed:
            self.root.destroy()
            return True
        self.photo = ImageTk.PhotoImage(Image.fromarray(rgb))
        self.label.configure(image=self.photo)
        self.root.update()
        return False
