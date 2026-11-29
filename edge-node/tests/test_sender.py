import json
import logging

import pytest

from ssms_edge.sender import CropSender, Response, Spool, TransportError, classify, retry_after_seconds

URL = "https://central.example/edge/v1/crops"
AUTH = "Device dev-1.s3cret-value"


class FakeTransport:
    def __init__(self, script):
        self.script = list(script)  # items: int status, (status, headers) or Exception
        self.calls = []

    def post(self, url, body, headers):
        self.calls.append((url, json.loads(body), dict(headers)))
        item = self.script.pop(0) if self.script else 200
        if isinstance(item, Exception):
            raise item
        status, hdrs = item if isinstance(item, tuple) else (item, {})
        return Response(status, hdrs)


class Clock:
    def __init__(self, t=1_000_000.0):
        self.t = t

    def __call__(self):
        return self.t


def _msg(i, kind="early"):
    return {"message_id": f"00000000-0000-4000-8000-{i:012d}", "kind": kind, "crop_jpeg_b64": "QUJD" * 8}


def _sender(tmp_path, script, clock=None, **kw):
    clock = clock or Clock()
    spool = Spool(str(tmp_path / "spool.sqlite3"), **kw)
    return CropSender(spool, FakeTransport(script), URL, AUTH, max_age_s=600, clock=clock, jitter=0.0), clock


def test_classification():
    assert classify(200) == classify(202) == "delivered"
    for s in (400, 401, 403, 404, 409, 413, 422):
        assert classify(s) == "permanent"
    for s in (408, 429, 500, 502, 503, 504):
        assert classify(s) == "retry"


def test_delivers_in_order_with_auth(tmp_path):
    sender, clock = _sender(tmp_path, [200, (202, {}), 200])
    for i in range(3):
        sender.enqueue(_msg(i), clock())
    assert [sender.deliver_once()[0] for _ in range(4)] == ["delivered"] * 3 + ["idle"]
    calls = sender.transport.calls
    assert [c[1]["message_id"][-1] for c in calls] == ["0", "1", "2"]
    assert all(c[0] == URL and c[2]["Authorization"] == AUTH for c in calls)
    assert calls[0][2]["Content-Type"] == "application/json"


def test_permanent_errors_drop_without_retry(tmp_path, caplog):
    sender, clock = _sender(tmp_path, [422, 401, 200])
    for i in range(3):
        sender.enqueue(_msg(i), clock())
    with caplog.at_level(logging.DEBUG):
        outcomes = [sender.deliver_once()[0] for _ in range(3)]
    assert outcomes == ["permanent", "permanent", "delivered"]
    assert len(sender.spool) == 0 and len(sender.transport.calls) == 3
    assert "s3cret" not in caplog.text and "QUJD" not in caplog.text


def test_retry_with_backoff_blocks_head_of_line(tmp_path):
    sender, clock = _sender(tmp_path, [503, TransportError("ConnectionError"), 200, 200])
    sender.enqueue(_msg(0), clock())
    sender.enqueue(_msg(1), clock())
    outcome, wait = sender.deliver_once()
    assert outcome == "retry" and wait == pytest.approx(1.0)
    assert sender.deliver_once()[0] == "waiting"        # not due yet, nothing sent
    assert len(sender.transport.calls) == 1
    clock.t += 1.0
    outcome, wait = sender.deliver_once()
    assert outcome == "retry" and wait == pytest.approx(2.0)  # exponential
    clock.t += 2.0
    assert sender.deliver_once()[0] == "delivered"
    assert sender.deliver_once()[0] == "delivered"
    ids = [c[1]["message_id"][-1] for c in sender.transport.calls]
    assert ids == ["0", "0", "0", "1"]                  # order preserved


def test_retry_after_honoured(tmp_path):
    sender, clock = _sender(tmp_path, [(429, {"Retry-After": "7"}), 200])
    sender.enqueue(_msg(0), clock())
    outcome, wait = sender.deliver_once()
    assert outcome == "retry" and wait == pytest.approx(7.0)
    clock.t += 6.9
    assert sender.deliver_once()[0] == "waiting"
    clock.t += 0.2
    assert sender.deliver_once()[0] == "delivered"


def test_retry_after_parsing():
    assert retry_after_seconds("5", 0) == 5
    assert retry_after_seconds("100000", 0) == 300  # capped
    assert retry_after_seconds("Wed, 21 Oct 2015 07:28:10 GMT", 1445412480.0) == pytest.approx(10.0)
    assert retry_after_seconds("garbage", 0) is None and retry_after_seconds(None, 0) is None


def test_408_and_5xx_retry(tmp_path):
    sender, clock = _sender(tmp_path, [408, 500, 200])
    sender.enqueue(_msg(0), clock())
    assert sender.deliver_once()[0] == "retry"
    clock.t += 10
    assert sender.deliver_once()[0] == "retry"
    clock.t += 10
    assert sender.deliver_once()[0] == "delivered"


def test_expired_messages_dropped(tmp_path):
    sender, clock = _sender(tmp_path, [200])
    sender.enqueue(_msg(0), clock() - 601)
    sender.enqueue(_msg(1), clock() - 10)
    assert sender.deliver_once()[0] == "delivered"
    assert [c[1]["message_id"][-1] for c in sender.transport.calls] == ["1"]
    assert len(sender.spool) == 0


def test_spool_survives_restart(tmp_path):
    sender, clock = _sender(tmp_path, [503])
    sender.enqueue(_msg(0, "best"), clock())
    sender.enqueue(_msg(1, "final"), clock())
    sender.deliver_once()
    sender.spool.close()
    clock.t += 60
    reopened, _ = _sender(tmp_path, [200, 200], clock=clock)
    assert len(reopened.spool) == 2
    assert [reopened.deliver_once()[0] for _ in range(2)] == ["delivered", "delivered"]
    assert [c[1]["kind"] for c in reopened.transport.calls] == ["best", "final"]


def test_spool_bounded_by_count_and_bytes(tmp_path):
    sender, clock = _sender(tmp_path, [], max_messages=3)
    for i in range(5):
        sender.enqueue(_msg(i), clock())
    assert len(sender.spool) == 3
    assert sender.spool.head()[1].endswith("2")          # oldest two evicted
    small = Spool(str(tmp_path / "small.sqlite3"), max_messages=100, max_bytes=250)
    for i in range(5):
        small.put(f"id-{i}", "early", 0.0, "x" * 100)
    assert len(small) == 2


def test_duplicate_enqueue_ignored(tmp_path):
    sender, clock = _sender(tmp_path, [])
    sender.enqueue(_msg(0), clock())
    sender.enqueue(_msg(0), clock())
    assert len(sender.spool) == 1


def test_repr_hides_secret(tmp_path):
    sender, _ = _sender(tmp_path, [])
    assert "s3cret" not in repr(sender)
