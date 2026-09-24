"""Typed request bodies for identity-admin endpoints.

Fields are intentionally lenient (Optional) so validation messages/status codes
stay identical to the old `payload: dict` behaviour. Tighten later if the
frontend is updated to expect 422s.
"""
from pydantic import BaseModel


class DeletionRequestPayload(BaseModel):
    reason: str | None = None


class DeletionReviewPayload(BaseModel):
    decision: str | None = None
    reason: str | None = None


class DeleteAllPayload(BaseModel):
    confirmation: str | None = None
    reason: str | None = None
