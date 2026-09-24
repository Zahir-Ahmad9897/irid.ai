"""Inference capacity guard and stream-affinity validation."""
import os

from fastapi import HTTPException

from src.capacity import CapacityBusy, validate_stream_affinity


async def execute_inference(capacity, function, *args):
    """Run blocking model work under the capacity limiter; 503 when saturated."""
    try:
        return await capacity.run(function, *args)
    except CapacityBusy as exc:
        raise HTTPException(
            status_code=503, detail=str(exc), headers={"Retry-After": "1"}
        ) from exc


def check_stream_affinity(mode: str, stream_id: str | None, header: str | None) -> None:
    try:
        validate_stream_affinity(
            mode, stream_id, header,
            required=os.getenv("REQUIRE_STREAM_AFFINITY_HEADER", "false").lower() == "true",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
