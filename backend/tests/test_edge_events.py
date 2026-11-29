"""Live event fan-out: SSE broker scoping and the LISTEN/NOTIFY bridge."""
import asyncio
import threading
import time

import pytest

from src.edge.broker import EventBroker
from src.edge.notify_listener import EventListener, dispatch, encode


def test_broker_scopes_by_tenant_and_department():
    async def scenario():
        broker = EventBroker()
        whole = broker.subscribe("org-a", None)
        dept = broker.subscribe("org-a", ["d1"])
        other = broker.subscribe("org-b", None)
        # Publish from a worker thread, as ingest does.
        thread = threading.Thread(target=lambda: (
            broker.publish("org-a", {"event_id": "1", "department_id": "d1"}),
            broker.publish("org-a", {"event_id": "2", "department_id": "d2"}),
        ))
        thread.start()
        thread.join()
        await asyncio.sleep(0.05)
        assert [whole.queue.get_nowait()["event_id"] for _ in range(2)] == ["1", "2"]
        assert dept.queue.get_nowait()["event_id"] == "1" and dept.queue.empty()
        assert other.queue.empty()
        broker.unsubscribe(whole)
        assert broker.subscriber_count() == 2

    asyncio.run(scenario())


def test_slow_subscriber_drops_oldest_instead_of_blocking(monkeypatch):
    monkeypatch.setattr("src.edge.broker.SUBSCRIBER_QUEUE_SIZE", 2)

    async def scenario():
        broker = EventBroker()
        sub = broker.subscribe("org", None)
        for index in range(5):
            broker.publish("org", {"event_id": str(index)})
        await asyncio.sleep(0.05)
        assert [sub.queue.get_nowait()["event_id"] for _ in range(2)] == ["3", "4"]

    asyncio.run(scenario())


def test_notification_round_trip_and_size_limit():
    received = []

    class Broker:
        def publish(self, org, event):
            received.append((org, event))

    assert dispatch(Broker(), encode("org-a", {"event_id": "e1"}))
    assert received == [("org-a", {"event_id": "e1"})]
    assert not dispatch(Broker(), "{not json")
    with pytest.raises(ValueError):
        encode("org-a", {"display_name": "x" * 8000})


def test_listener_reconnects_after_database_restart():
    attempts = []
    delivered = threading.Event()

    class Notify:
        payload = encode("org", {"event_id": "e"})

    class Conn:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, sql):
            assert sql == "LISTEN ssms_edge_events"

        def notifies(self, timeout):
            yield Notify()
            time.sleep(0.01)

    def connect(*args, **kwargs):
        attempts.append(1)
        if len(attempts) == 1:
            raise OSError("database restarting")
        return Conn()

    class Broker:
        def publish(self, org, event):
            delivered.set()

    listener = EventListener("postgresql://x", Broker(), connect=connect)
    listener.start()
    assert delivered.wait(5)
    listener.stop()
    assert len(attempts) >= 2
