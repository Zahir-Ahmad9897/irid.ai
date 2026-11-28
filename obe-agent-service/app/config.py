"""Environment-backed configuration for the governed OBE agent."""

from dataclasses import dataclass
import os


@dataclass(frozen=True)
class Settings:
    agent_version: str
    prompt_version: str
    shared_secret: str
    llm_api_key: str
    llm_base_url: str
    llm_model: str
    llm_provider: str
    llm_timeout_seconds: float
    max_output_tokens: int
    max_input_chars: int

    @property
    def model_configured(self) -> bool:
        return bool(self.llm_api_key)


def load_settings() -> Settings:
    """Load configuration once at the application composition root."""
    return Settings(
        agent_version="obe-langgraph-v2",
        prompt_version="obe-prompt-v1",
        shared_secret=os.getenv("OBE_AGENT_SHARED_SECRET", ""),
        llm_api_key=(
            os.getenv("OBE_LLM_API_KEY")
            or os.getenv("GROQ_API_KEY")
            or os.getenv("XAI_API_KEY", "")
        ),
        llm_base_url=os.getenv(
            "OBE_LLM_BASE_URL",
            os.getenv("XAI_BASE_URL", "https://api.groq.com/openai/v1"),
        ).rstrip("/"),
        llm_model=os.getenv("OBE_LLM_MODEL", os.getenv("XAI_MODEL", "openai/gpt-oss-20b")),
        llm_provider=os.getenv("OBE_LLM_PROVIDER", "groq"),
        llm_timeout_seconds=float(
            os.getenv("OBE_LLM_TIMEOUT_SECONDS", os.getenv("XAI_TIMEOUT_SECONDS", "45"))
        ),
        max_output_tokens=int(os.getenv("OBE_AGENT_MAX_OUTPUT_TOKENS", "900")),
        max_input_chars=int(os.getenv("OBE_AGENT_MAX_INPUT_CHARS", "60000")),
    )
