from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse

from api.deps import get_recognizer
from src.db import database_ready

router = APIRouter(tags=["health"])


@router.get("/health", status_code=status.HTTP_200_OK, response_model=None)
def health_check(recognizer=Depends(get_recognizer)) -> dict | JSONResponse:
    """Readiness check for traffic-bearing database and vector dependencies."""
    model_health = recognizer.health_check()
    db_ready = database_ready()
    ready = db_ready and model_health["vector_store_ready"]
    body = {
        "status": "healthy" if ready else "degraded",
        "database_ready": db_ready,
        "recognition_model": recognizer.onnx_model_path.name,
        "liveness_model": recognizer.liveness_detector.model_id if recognizer.liveness_detector else None,
        **model_health,
    }
    return body if ready else JSONResponse(status_code=503, content=body, headers={"Retry-After": "5"})


@router.get("/health/live", status_code=status.HTTP_200_OK)
def liveness_check() -> dict:
    """Process liveness does not imply that dependencies are ready for traffic."""
    return {"status": "alive"}
