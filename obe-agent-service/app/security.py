"""Internal service authentication dependency."""

import secrets
from collections.abc import Callable

from fastapi import Header, HTTPException


def internal_secret_guard(expected_secret: str) -> Callable[[str], None]:
    def require_internal_secret(x_iridai_agent_secret: str = Header(default="")) -> None:
        if not expected_secret or not secrets.compare_digest(x_iridai_agent_secret, expected_secret):
            raise HTTPException(status_code=403, detail="Agent service authorization failed.")

    return require_internal_secret
