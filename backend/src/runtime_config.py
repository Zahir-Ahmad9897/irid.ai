"""Production startup validation for the biometric API."""

from collections.abc import Mapping
import re


def _strong_secret(value: object) -> bool:
    text = str(value or "")
    lowered = text.lower()
    return len(text) >= 32 and not any(
        marker in lowered for marker in ("development", "change-me", "dev-only", "replace-with")
    )


def assert_production_security_config(environment: Mapping[str, str]) -> None:
    # This legacy switch must never alter authentication semantics. Reject it
    # in every runtime, including development, so misconfiguration is loud.
    if environment.get("AUTH_DISABLED", "false").strip().lower() == "true":
        raise RuntimeError("Unsafe runtime configuration: AUTH_DISABLED is not supported.")

    if environment.get("ENVIRONMENT") != "production":
        return

    problems: list[str] = []
    if not _strong_secret(environment.get("BETTER_AUTH_SECRET")):
        problems.append("BETTER_AUTH_SECRET must be a unique secret of at least 32 characters")
    if not _strong_secret(environment.get("CAMERA_CREDENTIAL_KEY")):
        problems.append("CAMERA_CREDENTIAL_KEY must be a unique secret of at least 32 characters")
    database_url = str(environment.get("DATABASE_URL", ""))
    if not database_url or re.search(r"(?:change-me|dev-only|replace-with)@", database_url, re.IGNORECASE):
        problems.append("DATABASE_URL must contain a non-default production credential")
    if not _strong_secret(environment.get("QDRANT_API_KEY")):
        problems.append("QDRANT_API_KEY must be a unique secret of at least 32 characters")
    if "iridai-dev-only" in environment.get("DATABASE_URL", ""):
        problems.append("DATABASE_URL cannot contain the development database password")
    if not _strong_secret(environment.get("RATE_LIMIT_HASH_PEPPER")):
        problems.append("RATE_LIMIT_HASH_PEPPER must be a unique secret of at least 32 characters")

    origins = [item.strip() for item in environment.get("CORS_ORIGINS", "").split(",") if item.strip()]
    if not origins or any(
        not item.startswith("https://") or "localhost" in item or "127.0.0.1" in item
        for item in origins
    ):
        problems.append("CORS_ORIGINS must contain only explicit HTTPS production origins")

    if problems:
        raise RuntimeError("Unsafe production configuration: " + "; ".join(problems) + ".")
