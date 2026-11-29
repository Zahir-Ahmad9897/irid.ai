"""Cross-process fan-out of recognition events through PostgreSQL LISTEN/NOTIFY.

Edge crops are ingested on the central recognition box, while operators'
browsers stream from the SSMS server (or another replica). Every backend
process listens on one channel and republishes to its local SSE broker, so
an event reaches every connected operator wherever it was ingested.
"""
from __future__ import annotations

import json
import logging
import threading

import psycopg

from src.edge.broker import EventBroker

logger = logging.getLogger(__name__)

CHANNEL = "ssms_edge_events"
MAX_PAYLOAD_BYTES = 7000  # PostgreSQL's NOTIFY limit is 8000 bytes


def encode(organization_id: str, public_event: dict) -> str:
    payload = json.dumps({"organization_id": organization_id, "event": public_event}, default=str)
    if len(payload.encode("utf-8")) > MAX_PAYLOAD_BYTES:
        raise ValueError("Event payload is too large for NOTIFY.")
    return payload


def dispatch(broker: EventBroker, raw: str) -> bool:
    try:
        message = json.loads(raw)
        organization_id, event = str(message["organization_id"]), dict(message["event"])
    except (ValueError, KeyError, TypeError):
        logger.warning("edge_notify_malformed")
        return False
    broker.publish(organization_id, event)
    return True


class EventListener:
    """Daemon thread: LISTEN, republish, reconnect with backoff."""

    def __init__(self, conninfo: str, broker: EventBroker, connect=psycopg.connect) -> None:
        self._conninfo = conninfo
        self._broker = broker
        self._connect = connect
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name="edge-event-listener", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._thread.join(timeout=10)

    def _run(self) -> None:
        backoff = 1.0
        while not self._stop.is_set():
            try:
                with self._connect(self._conninfo, autocommit=True, connect_timeout=5) as conn:
                    conn.execute(f"LISTEN {CHANNEL}")
                    backoff = 1.0
                    while not self._stop.is_set():
                        for notify in conn.notifies(timeout=2.0):
                            dispatch(self._broker, notify.payload)
            except Exception as exc:  # keep running 24/7: reconnect after DB restarts
                logger.warning("edge_event_listener_reconnect error_type=%s", type(exc).__name__)
                self._stop.wait(backoff)
                backoff = min(backoff * 2, 30.0)
