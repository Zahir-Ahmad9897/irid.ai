"""Crop delivery: SQLite spool + ordered HTTP delivery with retry rules.

Messages are spooled to disk first (survives restarts), then delivered oldest
first. Head-of-line: a message being retried holds back later ones, so the
central node sees crops in capture order.

Response handling (crop.v1 contract):
  200/202 (any 2xx)                         -> delivered (`"duplicate": true` is success too)
  400/401/403/404/409/413/422 (other 3xx/4xx) -> permanent: drop + log, never retry
  408/429/5xx/network error                  -> retry with exponential backoff, honouring Retry-After
Messages older than `max_age_s` (by capture time) are dropped. The spool is
bounded by message count and total bytes (oldest dropped first).

Never logged: message bodies, base64 crops, the Authorization header.
"""
from __future__ import annotations

import email.utils
import json
import logging
import os
import random
import sqlite3
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Protocol

log = logging.getLogger(__name__)

RETRYABLE = {408, 429}
MAX_RETRY_AFTER_S = 300.0


class TransportError(Exception):
    """Network-level failure (connection, TLS, timeout)."""


@dataclass
class Response:
    status: int
    headers: dict = field(default_factory=dict)


class Transport(Protocol):
    def post(self, url: str, body: bytes, headers: dict) -> Response: ...


class RequestsTransport:
    def __init__(self, timeout: float = 10.0, ca_bundle: str | None = None,
                 client_cert: str | None = None, client_key: str | None = None):
        import requests

        self._requests = requests
        self.timeout = timeout
        self.session = requests.Session()
        self.session.verify = ca_bundle or True
        if client_cert:
            self.session.cert = (client_cert, client_key) if client_key else client_cert

    def post(self, url: str, body: bytes, headers: dict) -> Response:
        try:
            r = self.session.post(url, data=body, headers=headers, timeout=self.timeout, allow_redirects=False)
        except self._requests.RequestException as exc:
            raise TransportError(type(exc).__name__) from None
        r.close()
        return Response(r.status_code, dict(r.headers))


def classify(status: int) -> str:
    if 200 <= status < 300:
        return "delivered"
    if status in RETRYABLE or status >= 500:
        return "retry"
    return "permanent"


def retry_after_seconds(value: str | None, now: float) -> float | None:
    if not value:
        return None
    try:
        seconds = float(value)
    except ValueError:
        try:
            dt = email.utils.parsedate_to_datetime(value)
        except (TypeError, ValueError):
            return None
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        seconds = dt.timestamp() - now
    return min(max(seconds, 0.0), MAX_RETRY_AFTER_S)


class Spool:
    def __init__(self, path: str, max_messages: int = 2000, max_bytes: int = 200 * 1024 * 1024):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.max_messages = max_messages
        self.max_bytes = max_bytes
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.execute(
            "CREATE TABLE IF NOT EXISTS spool (id INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT UNIQUE,"
            " kind TEXT, created_at REAL, body TEXT, attempts INTEGER DEFAULT 0, next_attempt REAL DEFAULT 0)")
        if os.name == "posix":
            os.chmod(path, 0o600)  # spool holds biometric crops

    def put(self, message_id: str, kind: str, created_at: float, body: str) -> int:
        """Insert; returns how many oldest messages were evicted to respect the bounds."""
        with self._lock:
            self._db.execute("INSERT OR IGNORE INTO spool (message_id, kind, created_at, body) VALUES (?,?,?,?)",
                             (message_id, kind, created_at, body))
            evicted = 0
            while True:
                count, size = self._db.execute("SELECT COUNT(*), COALESCE(SUM(LENGTH(body)),0) FROM spool").fetchone()
                if count <= 1 or (count <= self.max_messages and size <= self.max_bytes):
                    return evicted
                self._db.execute("DELETE FROM spool WHERE id = (SELECT MIN(id) FROM spool)")
                evicted += 1

    def head(self):
        with self._lock:
            return self._db.execute(
                "SELECT id, message_id, kind, created_at, body, attempts, next_attempt FROM spool ORDER BY id LIMIT 1"
            ).fetchone()

    def delete(self, row_id: int) -> None:
        with self._lock:
            self._db.execute("DELETE FROM spool WHERE id = ?", (row_id,))

    def reschedule(self, row_id: int, attempts: int, next_attempt: float) -> None:
        with self._lock:
            self._db.execute("UPDATE spool SET attempts = ?, next_attempt = ? WHERE id = ?",
                             (attempts, next_attempt, row_id))

    def purge_older_than(self, cutoff: float) -> int:
        with self._lock:
            return self._db.execute("DELETE FROM spool WHERE created_at < ?", (cutoff,)).rowcount

    def __len__(self) -> int:
        with self._lock:
            return self._db.execute("SELECT COUNT(*) FROM spool").fetchone()[0]

    def close(self) -> None:
        with self._lock:
            self._db.close()


class CropSender:
    def __init__(self, spool: Spool, transport: Transport, url: str, auth_header: str,
                 max_age_s: float = 600.0, clock: Callable[[], float] = time.time,
                 backoff_base_s: float = 1.0, backoff_max_s: float = 60.0, jitter: float = 0.2,
                 on_error: Callable[[str | None], None] | None = None):
        self.spool = spool
        self.transport = transport
        self.url = url
        self._auth = auth_header
        self.max_age_s = max_age_s
        self.clock = clock
        self.backoff_base_s = backoff_base_s
        self.backoff_max_s = backoff_max_s
        self.jitter = jitter
        self._on_error = on_error or (lambda _msg: None)
        self._wake = threading.Event()
        self._deliver_lock = threading.Lock()

    def __repr__(self) -> str:  # never expose the auth header
        return f"CropSender(url={self.url!r}, queued={len(self.spool)})"

    def enqueue(self, message: dict, captured_at: float) -> None:
        body = json.dumps(message, separators=(",", ":"))
        evicted = self.spool.put(message["message_id"], message["kind"], captured_at, body)
        if evicted:
            log.warning("spool full: evicted %d oldest message(s)", evicted)
        self._wake.set()

    def _backoff(self, attempts: int) -> float:
        delay = min(self.backoff_base_s * (2 ** (attempts - 1)), self.backoff_max_s)
        return delay * (1 + random.uniform(-self.jitter, self.jitter))

    def deliver_once(self) -> tuple[str, float]:
        """Process the head message. Returns (outcome, seconds until worth calling again)."""
        with self._deliver_lock:
            now = self.clock()
            expired = self.spool.purge_older_than(now - self.max_age_s)
            if expired:
                log.warning("dropped %d spooled message(s) older than %.0fs", expired, self.max_age_s)
            row = self.spool.head()
            if row is None:
                return "idle", 1.0
            row_id, message_id, kind, _created, body, attempts, next_attempt = row
            if next_attempt > now:
                return "waiting", next_attempt - now
            headers = {"Authorization": self._auth, "Content-Type": "application/json"}
            try:
                resp = self.transport.post(self.url, body.encode("utf-8"), headers)
                outcome = classify(resp.status)
                status = str(resp.status)
            except TransportError as exc:
                resp, outcome, status = None, "retry", f"network:{exc}"
            if outcome == "delivered":
                self.spool.delete(row_id)
                self._on_error(None)
                log.info("delivered %s crop %s (%s)", kind, message_id, status)
                return outcome, 0.0
            if outcome == "permanent":
                self.spool.delete(row_id)
                log.error("central rejected %s crop %s with %s; dropped", kind, message_id, status)
                self._on_error(f"crop rejected: HTTP {status}")
                return outcome, 0.0
            attempts += 1
            hinted = None
            if resp is not None:
                hinted = retry_after_seconds(resp.headers.get("Retry-After") or resp.headers.get("retry-after"), now)
            delay = max(hinted, 0.5) if hinted is not None else self._backoff(attempts)
            self.spool.reschedule(row_id, attempts, now + delay)
            log.warning("delivery of %s crop %s failed (%s); retry %d in %.1fs", kind, message_id, status, attempts, delay)
            self._on_error(f"crop delivery: {status}")
            return outcome, delay

    def run(self, stop: threading.Event) -> None:
        while not stop.is_set():
            try:
                _, wait = self.deliver_once()
            except Exception:  # noqa: BLE001 - keep the sender alive
                log.exception("sender loop error")
                wait = 1.0
            if wait > 0:
                self._wake.wait(min(wait, 1.0))
                self._wake.clear()
