import pytest

from src.runtime_config import assert_production_security_config


SECURE = {
    "ENVIRONMENT": "production",
    "QDRANT_API_KEY": "q" * 40,
    "DATABASE_URL": "postgresql://iridai:unique-password@postgres/iridai",
    "CORS_ORIGINS": "https://irid.example.edu.pk",
    "RATE_LIMIT_HASH_PEPPER": "r" * 40,
    "BETTER_AUTH_SECRET": "a" * 40,
    "CAMERA_CREDENTIAL_KEY": "c" * 40,
}


def test_development_configuration_is_unchanged():
    assert_production_security_config({"ENVIRONMENT": "development"})


@pytest.mark.parametrize("environment", ["development", "test", "staging", "production"])
def test_auth_disabled_is_fatal_in_every_environment(environment):
    with pytest.raises(RuntimeError, match="AUTH_DISABLED is not supported"):
        assert_production_security_config({"ENVIRONMENT": environment, "AUTH_DISABLED": "true"})


def test_secure_production_configuration_is_accepted():
    assert_production_security_config(SECURE)


def test_production_rejects_unsafe_biometric_configuration():
    with pytest.raises(RuntimeError) as error:
        assert_production_security_config({
            **SECURE,
            "QDRANT_API_KEY": "",
            "DATABASE_URL": "postgresql://iridai:iridai-dev-only@postgres/iridai",
            "CORS_ORIGINS": "http://localhost:3000",
            "RATE_LIMIT_HASH_PEPPER": "change-me",
        })
    message = str(error.value)
    assert "QDRANT_API_KEY" in message
    assert "DATABASE_URL" in message
    assert "CORS_ORIGINS" in message
    assert "RATE_LIMIT_HASH_PEPPER" in message
