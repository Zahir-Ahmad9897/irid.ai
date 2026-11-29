"""Edge -> central crop message contract `crop.v1` (SRS section 6.1).

The edge node sends one message per selected face crop. Video and full frames
never cross the network: only the aligned 112x112 crop and, for attendance
cameras, a small context crop that the liveness model needs.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SCHEMA_VERSION = "crop.v1"
ALIGN_VERSION = "arcface-5pt-112-v1"
# Base64 inflates ~4/3; these bound decoded bytes before any image decode.
MAX_ALIGNED_B64 = 96 * 1024
MAX_CONTEXT_B64 = 192 * 1024
MAX_CLOCK_SKEW = timedelta(minutes=5)
MAX_MESSAGE_AGE = timedelta(minutes=15)  # edge buffers up to 10 min (FR-EDGE-008)

CropKind = Literal["early", "best", "final"]


class CropQuality(BaseModel):
    model_config = ConfigDict(extra="forbid")

    det_score: float = Field(ge=0.0, le=1.0)
    face_px: int = Field(ge=1, le=4096)
    yaw: float = Field(ge=-90.0, le=90.0)
    pitch: float = Field(ge=-90.0, le=90.0)
    blur: float = Field(ge=0.0, le=1e7)


class CropMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message_id: str = Field(min_length=36, max_length=36)
    schema_version: Literal["crop.v1"] = Field(alias="schema")
    camera_id: str = Field(min_length=36, max_length=36)
    track_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.:-]+$")
    kind: CropKind
    captured_at: datetime
    crop_jpeg_b64: str = Field(min_length=16, max_length=MAX_ALIGNED_B64)
    context_jpeg_b64: str | None = Field(default=None, min_length=16, max_length=MAX_CONTEXT_B64)
    context_bbox: list[int] | None = Field(default=None, min_length=4, max_length=4)
    quality: CropQuality
    night_mode: bool = False
    align_version: str = Field(min_length=1, max_length=64)

    @field_validator("captured_at")
    @classmethod
    def _aware(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError("captured_at must include a timezone.")
        return value.astimezone(timezone.utc)

    @model_validator(mode="after")
    def _context_pair(self) -> "CropMessage":
        if (self.context_jpeg_b64 is None) != (self.context_bbox is None):
            raise ValueError("context_jpeg_b64 and context_bbox must be sent together.")
        if self.context_bbox is not None:
            x1, y1, x2, y2 = self.context_bbox
            if not (0 <= x1 < x2 and 0 <= y1 < y2):
                raise ValueError("context_bbox must be a positive [x1, y1, x2, y2] box.")
        return self


def check_freshness(captured_at: datetime, now: datetime) -> None:
    """Reject replays of old crops and edge clocks that are badly out of sync."""
    if captured_at - now > MAX_CLOCK_SKEW:
        raise ValueError("captured_at is in the future; check NTP on the edge node.")
    if now - captured_at > MAX_MESSAGE_AGE:
        raise ValueError("Crop is older than the buffering window.")
