import unittest

from pydantic import ValidationError

from api.schemas import Base64RecognitionRequest, DetectionPrediction, RecognitionResponse


class TestRecognitionContract(unittest.TestCase):
    @staticmethod
    def liveness(status="live"):
        return {
            "status": status,
            "score": 0.9 if status == "live" else 0.1,
            "threshold": 0.8,
            "spoof_threshold": 0.2,
            "model": "MiniFASNetV2-2.7x-80x80-onnx",
            "frames_evaluated": 1,
            "reason": None,
        }

    def test_existing_prediction_fields_remain_compatible(self) -> None:
        response = RecognitionResponse(
            status="success",
            detected_faces=1,
            predictions=[{
                "bbox": [1, 2, 3, 4], "name": "Alice", "similarity": 0.9,
                "matched": True, "liveness": self.liveness(),
            }],
        ).model_dump()

        self.assertEqual(set(response), {
            "status", "detected_faces", "predictions", "camera_purpose",
            "attendance_session_id", "attendance_updated",
        })
        self.assertIsNone(response["camera_purpose"])
        self.assertIsNone(response["attendance_session_id"])
        self.assertEqual(response["attendance_updated"], 0)
        self.assertTrue({"bbox", "name", "similarity", "matched"}.issubset(response["predictions"][0]))
        self.assertEqual(response["predictions"][0]["liveness"]["status"], "live")

    def test_schema_rejects_identity_leak_for_spoof(self) -> None:
        with self.assertRaises(ValidationError):
            DetectionPrediction(
                bbox=[1, 2, 3, 4], name="Alice", similarity=0.9, matched=True,
                liveness=self.liveness("spoof"),
            )

    def test_schema_accepts_blocked_uncertain_result(self) -> None:
        prediction = DetectionPrediction(
            bbox=[1, 2, 3, 4], name="Unknown", similarity=None, matched=False,
            liveness=self.liveness("uncertain"),
        )
        self.assertIsNone(prediction.similarity)

    def test_schema_accepts_image_match_without_pad(self) -> None:
        prediction = DetectionPrediction(
            bbox=[1, 2, 3, 4], name="Alice", similarity=0.9,
            matched=True, liveness=None,
        )
        self.assertTrue(prediction.matched)

    def test_attendance_metadata_is_explicit_and_bounded(self) -> None:
        response = RecognitionResponse(
            status="success", detected_faces=0, predictions=[],
            camera_purpose="attendance", attendance_session_id="session-1",
            attendance_updated=1,
        )
        self.assertEqual(response.camera_purpose, "attendance")
        with self.assertRaises(ValidationError):
            RecognitionResponse(
                status="success", detected_faces=0, predictions=[],
                camera_purpose="attendance", attendance_updated=-1,
            )

    def test_recognition_request_rejects_unsafe_similarity_thresholds(self) -> None:
        base = {"image_base64": "a" * 16, "media_type": "image/jpeg"}
        for threshold in (-1.0, 0.2999, 0.8001, 1.0, float("nan"), float("inf")):
            with self.subTest(threshold=threshold), self.assertRaises(ValidationError):
                Base64RecognitionRequest(**base, threshold=threshold)

        self.assertEqual(Base64RecognitionRequest(**base, threshold=0.3).threshold, 0.3)
        self.assertEqual(Base64RecognitionRequest(**base, threshold=0.8).threshold, 0.8)


if __name__ == "__main__":
    unittest.main()


def test_prediction_person_id_only_with_a_match():
    """SQA D14: clients key accepted faces by person_id; it never leaks without a match."""
    import pytest
    from api.schemas import DetectionPrediction
    ok = DetectionPrediction(bbox=[0, 0, 1, 1], name="A", similarity=0.7, matched=True, person_id="p1")
    assert ok.person_id == "p1"
    with pytest.raises(ValueError):
        DetectionPrediction(bbox=[0, 0, 1, 1], name="Unknown", similarity=0.2, matched=False, person_id="p1")
