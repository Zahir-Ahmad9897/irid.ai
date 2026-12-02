"""
schemas.py
----------
Pydantic schemas for request validation and API response formatting.
"""

from typing import List, Literal, Optional
from pydantic import BaseModel, Field, model_validator

from src.config import MAX_SIMILARITY_THRESHOLD, MIN_SIMILARITY_THRESHOLD


class EnrollmentResponse(BaseModel):
    """Response schema for face enrollment endpoint."""

    status: str = Field(..., description="Status of enrollment ('success' or 'error')")
    message: str = Field(..., description="Detailed result message")
    enrolled_name: Optional[str] = Field(None, description="Name of enrolled person if successful")
    samples_count: Optional[int] = Field(None, description="Total enrolled samples for this person")
    person_id: Optional[str] = Field(None, description="Linked tenant-directory person identifier")


class LivenessInfo(BaseModel):
    """Explainable PAD decision metadata without unsupported attack claims."""

    status: Literal["live", "spoof", "uncertain"]
    score: Optional[float] = Field(None, ge=0.0, le=1.0)
    threshold: float = Field(..., ge=0.0, le=1.0)
    spoof_threshold: float = Field(..., ge=0.0, le=1.0)
    model: str
    frames_evaluated: int = Field(..., ge=0)
    reason: Optional[str] = None


class DetectionPrediction(BaseModel):
    """Schema for individual face recognition prediction."""

    bbox: List[int] = Field(..., description="Bounding box coordinates [x1, y1, x2, y2]")
    name: str = Field(..., description="Identified person name or 'Unknown'")
    similarity: Optional[float] = Field(
        None, description="Cosine similarity; absent when liveness blocks recognition"
    )
    matched: bool = Field(..., description="True if similarity score >= threshold")
    person_id: Optional[str] = Field(
        None, description="Matched identity id (never set without a match); lets clients tell apart people who share a name"
    )
    liveness: Optional[LivenessInfo] = Field(
        None, description="PAD result for live-video mode; not evaluated for uploaded images"
    )
    roster_status: Optional[Literal["on_roster", "not_in_class"]] = Field(
        None,
        description="Class attendance only: on_roster for an accepted roster match; not_in_class for a "
                    "confidently recognized registered person who is not on this class roster (never named)",
    )

    @model_validator(mode="after")
    def liveness_must_gate_identity(self):
        if self.roster_status == "not_in_class" and (self.matched or self.person_id is not None or self.name != "Unknown"):
            raise ValueError("A person outside the class roster is never named or matched.")
        if self.roster_status == "on_roster" and not self.matched:
            raise ValueError("on_roster is reported only for a match.")
        if self.liveness is not None and self.liveness.status != "live" and (
            self.matched or self.similarity is not None
        ):
            raise ValueError("Identity output is forbidden unless liveness is live.")
        if self.person_id is not None and not self.matched:
            raise ValueError("person_id is returned only for a match.")
        return self


class RecognitionResponse(BaseModel):
    """Response schema for face recognition endpoint."""

    status: str = Field(..., description="Status of the recognition process")
    detected_faces: int = Field(..., description="Total number of faces detected in the image")
    predictions: List[DetectionPrediction] = Field(
        ..., description="List of recognition results for each detected face"
    )
    camera_purpose: Optional[Literal["entrance", "interior", "exit", "attendance"]] = None
    attendance_session_id: Optional[str] = None
    attendance_updated: int = Field(default=0, ge=0)


class IdentitySummary(BaseModel):
    """Non-biometric identity metadata safe to return to authenticated clients."""

    id: str
    name: str
    samples: int = Field(..., ge=1)


class IdentityDeletionResponse(BaseModel):
    """Result of removing all biometric samples for one identity."""

    status: str
    message: str
    deleted_name: str
    removed_samples: int = Field(..., ge=0)


class Base64Image(BaseModel):
    """Transient image payload. The encoded image is never persisted."""

    image_base64: str = Field(..., min_length=16, max_length=4_000_000)
    media_type: str = Field(default="image/jpeg", pattern=r"^image/(jpeg|png|webp)$")


class Base64EnrollmentRequest(Base64Image):
    name: str = Field(..., min_length=1, max_length=160)
    registration_number: Optional[str] = Field(None, min_length=1, max_length=80)
    department_id: Optional[str] = Field(None, min_length=36, max_length=36)
    person_type: Literal["student", "faculty"] = "student"
    semester_id: Optional[str] = Field(None, min_length=36, max_length=36)
    batch_number: Optional[str] = Field(None, min_length=1, max_length=80)
    enrollment_year: Optional[int] = Field(None, ge=2000, le=2100)
    intake_term: Literal["fall", "spring"] = "fall"
    course_offering_ids: List[str] = Field(default_factory=list, max_length=30)
    consent_purpose: Optional[str] = Field(None, min_length=1, max_length=160)
    consent_legal_basis: Optional[Literal["consent", "legitimate_interest", "legal_obligation", "contract"]] = None
    consent_policy_version: Optional[str] = Field(None, min_length=1, max_length=80)
    consent_evidence_reference: Optional[str] = Field(None, max_length=240)


class Base64RecognitionRequest(Base64Image):
    # Retained for wire compatibility. The server currently applies its
    # calibrated policy value, but unsafe client values still fail validation.
    threshold: float = Field(
        default=0.4,
        ge=MIN_SIMILARITY_THRESHOLD,
        le=MAX_SIMILARITY_THRESHOLD,
        description="Cosine-similarity threshold compatibility field; server policy is authoritative.",
    )
    mode: Literal["image", "video"] = "image"
    stream_id: Optional[str] = Field(None, min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    camera_id: Optional[str] = Field(None, min_length=36, max_length=36)
