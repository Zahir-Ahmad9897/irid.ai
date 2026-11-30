"""Bounded execution for blocking model inference and associated database work."""

from __future__ import annotations

import asyncio
import contextvars
import functools
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Callable, TypeVar

T = TypeVar("T")


class CapacityBusy(RuntimeError):
    """This replica has reached its configured in-flight inference limit."""


def validate_stream_affinity(
    mode: str, stream_id: str | None, header: str | None, *, required: bool
) -> None:
    """A video stream must use the same routing key as its temporal PAD key."""
    if mode != "video":
        if header:
            raise ValueError("Stream routing header is only valid for video recognition.")
        return
    if not stream_id:
        raise ValueError("Video recognition requires stream_id.")
    if required and not header:
        raise ValueError("Video recognition requires X-Recognition-Stream.")
    if header is not None and header != stream_id:
        raise ValueError("Stream routing header does not match stream_id.")


class InferenceCapacity:
    def __init__(self, max_in_flight: int | None = None) -> None:
        limit = max_in_flight if max_in_flight is not None else int(os.getenv("INFERENCE_MAX_IN_FLIGHT", "2"))
        if limit < 1 or limit > 32:
            raise ValueError("INFERENCE_MAX_IN_FLIGHT must be between 1 and 32.")
        self._slots = threading.BoundedSemaphore(limit)
        self._executor = ThreadPoolExecutor(max_workers=limit, thread_name_prefix="inference")

    async def run(self, function: Callable[..., T], *args, **kwargs) -> T:
        # Reject promptly instead of building an unbounded queue of sensitive images.
        if not self._slots.acquire(blocking=False):
            raise CapacityBusy("Recognition capacity is busy. Retry shortly.")

        try:
            # Carry the request's tenant (RLS) scope into the worker thread.
            context = contextvars.copy_context()
            future = self._executor.submit(context.run, functools.partial(function, *args, **kwargs))
        except Exception:
            self._slots.release()
            raise
        # A cancelled HTTP await can cancel a queued future, or detach from a
        # running one. In either case the slot belongs to the future until done.
        future.add_done_callback(lambda _: self._slots.release())
        return await asyncio.wrap_future(future)

    def close(self) -> None:
        self._executor.shutdown(wait=True, cancel_futures=False)
