"""Camera-purpose policy for the biometric inference pipeline.

The camera record loaded from PostgreSQL is authoritative. Edge clients cannot
choose whether presentation-attack detection is required.
"""

from typing import Literal

CameraPurpose = Literal["entrance", "interior", "exit", "attendance"]

SECURITY_PURPOSES = frozenset({"entrance", "interior", "exit"})


def allows_browser_capture(purpose: str | None, source_type: str | None) -> bool:
    """Return whether a configured camera may be driven by a browser upload."""
    return source_type == "browser" and purpose in SECURITY_PURPOSES


def requires_liveness(purpose: str | None) -> bool:
    """Return whether PAD is mandatory for this configured camera purpose."""
    if purpose is None:
        return False
    if purpose == "attendance":
        return True
    if purpose in SECURITY_PURPOSES:
        return True
    raise ValueError("Unsupported camera purpose.")
