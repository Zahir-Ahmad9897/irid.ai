from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi.responses import JSONResponse

from api.routers.health import health_check, liveness_check


def recognizer(vector_ready=True):
    value = MagicMock()
    value.onnx_model_path = Path("arcface.onnx")
    value.liveness_detector = SimpleNamespace(model_id="pad-v1")
    value.health_check.return_value = {
        "vector_store": "qdrant", "vector_store_ready": vector_ready,
        "liveness_state": "ready",
    }
    return value


def test_readiness_is_503_when_database_is_unavailable():
    with patch("api.routers.health.database_ready", return_value=False):
        response = health_check(recognizer())
    assert isinstance(response, JSONResponse)
    assert response.status_code == 503
    assert response.headers["retry-after"] == "5"


def test_readiness_requires_database_and_vector_store():
    with patch("api.routers.health.database_ready", return_value=True):
        response = health_check(recognizer(vector_ready=True))
    assert response["status"] == "healthy"
    assert response["database_ready"] is True


def test_process_liveness_stays_independent_of_dependencies():
    assert liveness_check() == {"status": "alive"}
