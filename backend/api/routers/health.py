from fastapi import APIRouter, Depends, status

from api.deps import get_recognizer

router = APIRouter(tags=["health"])


@router.get("/health", status_code=status.HTTP_200_OK)
def health_check(recognizer=Depends(get_recognizer)) -> dict:
    """Health check endpoint to verify service status."""
    model_health = recognizer.health_check()
    return {
        "status": "healthy" if model_health["vector_store_ready"] else "degraded",
        "recognition_model": recognizer.onnx_model_path.name,
        "liveness_model": recognizer.liveness_detector.model_id if recognizer.liveness_detector else None,
        **model_health,
    }
