import pytest

from src.runtime_config import assert_production_security_config


SECURE = {
    "ENVIRONMENT": "production",
    "AUTH_DISABLED": "false",
    "QDRANT_API_KEY": "q" * 40,
    "DATABASE_URL": "postgresql://iridai:unique-password@postgres/iridai",
    "CORS_ORIGINS": "https://irid.example.edu.pk",
}


def test_development_configuration_is_unchanged():
    assert_production_security_config({"ENVIRONMENT": "development"})


def test_secure_production_configuration_is_accepted():
    assert_production_security_config(SECURE)


def test_production_rejects_unsafe_biometric_configuration():
    with pytest.raises(RuntimeError) as error:
        assert_production_security_config({
            **SECURE,
            "AUTH_DISABLED": "true",
            "QDRANT_API_KEY": "",
            "DATABASE_URL": "postgresql://iridai:iridai-dev-only@postgres/iridai",
            "CORS_ORIGINS": "http://localhost:3000",
        })
    message = str(error.value)
    assert "AUTH_DISABLED" in message
    assert "QDRANT_API_KEY" in message
    assert "DATABASE_URL" in message
    assert "CORS_ORIGINS" in message
