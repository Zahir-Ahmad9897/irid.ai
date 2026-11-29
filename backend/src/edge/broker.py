"""In-process, tenant-scoped event fan-out for the live SSE stream (SRS FR-UI-001).

Ingest runs in worker threads; subscribers are asyncio queues. Publishing is
thread-safe and never blocks ingest: a slow subscriber drops its oldest events.
Single-process by design (one central box); multi-worker needs a shared bus.
"""
from __future__ import annotations

import asyncio
import threading
from dataclasses import dataclass

SUBSCRIBER_QUEUE_SIZE = 200


@dataclass(eq=False)
class Subscription:
    organization_id: str
    department_ids: frozenset[str] | None  # None = whole organization
    queue: asyncio.Queue
    loop: asyncio.AbstractEventLoop

    def wants(self, event: dict) -> bool:
        if self.department_ids is None:
            return True
        return str(event.get("department_id")) in self.department_ids


class EventBroker:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subs: set[Subscription] = set()

    def subscribe(self, organization_id: str, department_ids: list[str] | None) -> Subscription:
        sub = Subscription(
            organization_id,
            frozenset(department_ids) if department_ids is not None else None,
            asyncio.Queue(maxsize=SUBSCRIBER_QUEUE_SIZE),
            asyncio.get_running_loop(),
        )
        with self._lock:
            self._subs.add(sub)
        return sub

    def unsubscribe(self, sub: Subscription) -> None:
        with self._lock:
            self._subs.discard(sub)

    @staticmethod
    def _offer(queue: asyncio.Queue, event: dict) -> None:
        if queue.full():
            queue.get_nowait()
        queue.put_nowait(event)

    def publish(self, organization_id: str, event: dict) -> int:
        with self._lock:
            targets = [s for s in self._subs if s.organization_id == organization_id and s.wants(event)]
        for sub in targets:
            try:
                sub.loop.call_soon_threadsafe(self._offer, sub.queue, event)
            except RuntimeError:  # loop closed: the client went away
                self.unsubscribe(sub)
        return len(targets)

    def subscriber_count(self) -> int:
        with self._lock:
            return len(self._subs)
