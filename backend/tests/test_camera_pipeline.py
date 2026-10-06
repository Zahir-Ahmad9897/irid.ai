import pytest

from src.camera_pipeline import allows_browser_capture, requires_liveness


@pytest.mark.parametrize("purpose", ["entrance", "interior", "exit"])
def test_security_camera_requires_liveness(purpose):
    assert requires_liveness(purpose) is True


def test_attendance_camera_requires_liveness():
    assert requires_liveness("attendance") is True


def test_unconfigured_uploaded_image_does_not_require_liveness():
    assert requires_liveness(None) is False


def test_unknown_camera_purpose_fails_closed():
    with pytest.raises(ValueError, match="Unsupported"):
        requires_liveness("custom")


@pytest.mark.parametrize("source_type", ["rtsp", "http", "sdk", None])
def test_managed_camera_cannot_be_impersonated_by_browser_upload(source_type):
    assert allows_browser_capture("interior", source_type) is False


def test_enabled_browser_security_purpose_allows_browser_capture():
    assert allows_browser_capture("interior", "browser") is True
    assert allows_browser_capture("attendance", "browser") is False
