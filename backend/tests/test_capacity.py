import asyncio
import threading
import unittest

from src.capacity import CapacityBusy, InferenceCapacity, validate_stream_affinity


class TestStreamAffinity(unittest.TestCase):
    def test_video_requires_matching_routing_key_when_scaled(self):
        validate_stream_affinity("video", "stream-12345678", "stream-12345678", required=True)
        for header in (None, "another-stream"):
            with self.assertRaises(ValueError):
                validate_stream_affinity("video", "stream-12345678", header, required=True)

    def test_image_requests_cannot_pin_an_upstream(self):
        with self.assertRaises(ValueError):
            validate_stream_affinity("image", None, "stream-12345678", required=True)
        validate_stream_affinity("image", None, None, required=True)


class TestInferenceCapacity(unittest.IsolatedAsyncioTestCase):
    async def test_busy_request_is_rejected_and_slot_recovers(self):
        capacity = InferenceCapacity(1)
        entered = threading.Event()
        release = threading.Event()
        try:
            task = asyncio.create_task(capacity.run(lambda: (entered.set(), release.wait(2))))
            await asyncio.wait_for(asyncio.to_thread(entered.wait), 2)
            with self.assertRaises(CapacityBusy):
                await capacity.run(lambda: None)
            release.set()
            await task
            self.assertEqual(await capacity.run(lambda: 42), 42)
        finally:
            release.set()
            capacity.close()

    async def test_cancelling_a_waiter_does_not_release_a_running_slot(self):
        capacity = InferenceCapacity(1)
        entered = threading.Event()
        release = threading.Event()
        try:
            task = asyncio.create_task(capacity.run(lambda: (entered.set(), release.wait(2))))
            await asyncio.wait_for(asyncio.to_thread(entered.wait), 2)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
            with self.assertRaises(CapacityBusy):
                await capacity.run(lambda: None)
            release.set()
            for _ in range(20):
                await asyncio.sleep(0.01)
                try:
                    self.assertEqual(await capacity.run(lambda: 42), 42)
                    break
                except CapacityBusy:
                    continue
            else:
                self.fail("Capacity did not recover after the worker finished")
        finally:
            release.set()
            capacity.close()
