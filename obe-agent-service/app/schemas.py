"""Validated HTTP contracts for OBE agent workflows."""

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class WorkflowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workflowType: str
    calculationVersion: str = Field(min_length=1, max_length=100)
    document: dict[str, Any]
    rosterSize: int = Field(ge=0, le=1000)
    file: dict[str, Any]
    policy: dict[str, Any] | None = None
    accreditationReferences: list[dict[str, Any]] = Field(default_factory=list, max_length=25)
