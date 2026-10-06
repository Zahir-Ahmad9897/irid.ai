"""Validated HTTP contracts for OBE agent workflows."""

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class WorkflowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workflowType: str
    document: dict[str, Any]
    roster: list[dict[str, Any]] = Field(max_length=1000)
    file: dict[str, Any]
    policy: dict[str, Any] | None = None
