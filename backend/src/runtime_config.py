"""Production startup validation for the biometric API."""

from collections.abc import Mapping


def _strong_secret(value: object) -> bool:
    text = str(value or "")
    lowered = text.lower()
    return len(text) >= 32 and not any(
        marker in lowered for marker in ("development", "change-me", "dev-only", "replace-with")
    )


def assert_production_security_config(environment: Mapping[str, str]) -> None:
    if environment.get("ENVIRONMENT") != "production":
        return

    problems: list[str] = []
    if environment.get("AUTH_DISABLED", "false").lower() == "true":
        problems.append("AUTH_DISABLED cannot be true")
    if not _strong_secret(environment.get("QDRANT_API_KEY")):
        problems.append("QDRANT_API_KEY must be a unique secret of at least 32 characters")
    if "iridai-dev-only" in environment.get("DATABASE_URL", ""):
        problems.append("DATABASE_URL cannot contain the development database password")

    origins = [item.strip() for item in environment.get("CORS_ORIGINS", "").split(",") if item.strip()]
    if not origins or any(
        not item.startswith("https://") or "localhost" in item or "127.0.0.1" in item
        for item in origins
    ):
        problems.append("CORS_ORIGINS must contain only explicit HTTPS production origins")

    if problems:
        raise RuntimeError("Unsafe production configuration: " + "; ".join(problems) + ".")
