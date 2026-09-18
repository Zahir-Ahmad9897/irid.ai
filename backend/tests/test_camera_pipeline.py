import pytest

from src.camera_pipeline import requires_liveness


@pytest.mark.parametrize("purpose", ["entrance", "interior", "exit"])
def test_security_camera_never_requires_liveness(purpose):
    assert requires_liveness(purpose) is False


def test_attendance_camera_requires_liveness():
    assert requires_liveness("attendance") is True


def test_unconfigured_uploaded_image_does_not_require_liveness():
    assert requires_liveness(None) is False


def test_unknown_camera_purpose_fails_closed():
    with pytest.raises(ValueError, match="Unsupported"):
        requires_liveness("custom")

