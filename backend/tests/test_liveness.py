import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

import numpy as np

from src.liveness import (
    LivenessDetector,
    LivenessInferenceError,
    LivenessResult,
    TemporalLivenessAggregator,
    classify_score,
)


class TestLivenessDetector(unittest.TestCase):
    def test_threshold_boundaries_and_uncertain_band(self) -> None:
        self.assertEqual(classify_score(0.8, 0.2, 0.8), "live")
        self.assertEqual(classify_score(0.2, 0.2, 0.8), "spoof")
        self.assertEqual(classify_score(0.5, 0.2, 0.8), "uncertain")
        with self.assertRaises(ValueError):
            classify_score(0.5, 0.8, 0.8)

    def test_preprocessing_preserves_bgr_raw_range_and_shape(self) -> None:
        image = np.zeros((100, 100, 3), dtype=np.uint8)
        image[:, :] = [10, 20, 250]

        tensor = LivenessDetector.preprocess(image, [25, 25, 74, 74])

        self.assertEqual(tensor.shape, (1, 3, 80, 80))
        self.assertEqual(tensor.dtype, np.float32)
        np.testing.assert_array_equal(tensor[0, :, 40, 40], [10, 20, 250])

    def test_invalid_crop_fails_closed(self) -> None:
        with self.assertRaises(LivenessInferenceError):
            LivenessDetector.preprocess(np.zeros((10, 10, 3), dtype=np.uint8), [1, 1, 1, 1])

    def test_model_checksum_failure_blocks_loading(self) -> None:
        with TemporaryDirectory() as temp_dir:
            model = Path(temp_dir) / "model.onnx"
            model.write_bytes(b"not-the-pinned-model")
            with self.assertRaisesRegex(Exception, "checksum"):
                LivenessDetector(model_path=model)

    def test_evaluate_softmax_live_spoof_and_uncertain(self) -> None:
        detector = object.__new__(LivenessDetector)
        detector.live_threshold = 0.8
        detector.spoof_threshold = 0.2
        detector.model_id = "test-pad"
        detector.input_name = "input"
        detector._inference_lock = __import__("threading").Lock()
        detector.session = MagicMock()
        image = np.zeros((100, 100, 3), dtype=np.uint8)

        for logits, expected in [([0, 5, 0], "live"), ([5, 0, 0], "spoof"), ([0, 1, 0], "uncertain")]:
            detector.session.run.return_value = [np.array([logits], dtype=np.float32)]
            self.assertEqual(detector.evaluate(image, [25, 25, 74, 74]).status, expected)


class TestTemporalLivenessAggregator(unittest.TestCase):
    def setUp(self) -> None:
        self.now = 100.0
        self.aggregator = TemporalLivenessAggregator(
            min_frames=3, window_size=5, track_ttl=3.0, iou_threshold=0.5,
            clock=lambda: self.now,
        )

    @staticmethod
    def observation(score: float) -> LivenessResult:
        return LivenessResult(
            status=classify_score(score, 0.2, 0.8), score=score,
            threshold=0.8, spoof_threshold=0.2, model="test-pad", frames_evaluated=1,
        )

    def feed(self, scores, stream="user:stream"):
        result = None
        for score in scores:
            result = self.aggregator.update(stream, [([10, 10, 100, 100], self.observation(score))])[0]
            self.now += 0.5
        return result

    def test_requires_minimum_frames_then_accepts_live_quorum(self) -> None:
        self.assertEqual(self.feed([0.95, 0.9]).status, "uncertain")
        result = self.feed([0.92])
        self.assertEqual(result.status, "live")
        self.assertEqual(result.frames_evaluated, 3)

    def test_spoof_quorum(self) -> None:
        self.assertEqual(self.feed([0.05, 0.1, 0.15]).status, "spoof")

    def test_inconsistent_scores_are_uncertain_not_averaged(self) -> None:
        self.assertEqual(self.feed([0.95, 0.1, 0.5]).status, "uncertain")

    def test_streams_are_isolated_and_expire(self) -> None:
        self.assertEqual(self.feed([0.95, 0.95, 0.95], "a").status, "live")
        self.assertEqual(self.feed([0.1], "b").frames_evaluated, 1)
        self.now += 4
        self.assertEqual(self.feed([0.95], "a").frames_evaluated, 1)


if __name__ == "__main__":
    unittest.main()
