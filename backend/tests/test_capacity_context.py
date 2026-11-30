import asyncio
import contextvars

from src.capacity import InferenceCapacity

probe = contextvars.ContextVar("probe", default=None)


def test_worker_thread_keeps_request_tenant_scope():
    capacity = InferenceCapacity(1)
    probe.set("org-1")
    try:
        assert asyncio.run(capacity.run(probe.get)) == "org-1"
    finally:
        capacity.close()
