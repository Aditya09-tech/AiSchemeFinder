"""Application configuration loaded from environment and .env."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Set

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


@dataclass
class Settings:
    """Runtime settings for YojanaAI backend."""

    gemini_api_key: str = field(
        default_factory=lambda: os.getenv("GEMINI_API_KEY", "").strip()
    )
    gemini_model: str = field(
        default_factory=lambda: os.getenv("GEMINI_MODEL", "gemini-4-hydrogen").strip()
        or "gemini-4-hydrogen"
    )
    port: int = field(
        default_factory=lambda: int(os.getenv("PORT", "8000").strip() or "8000")
    )
    supported_languages: Set[str] = field(
        default_factory=lambda: {"en", "hi", "mr", "ta", "te", "bn", "gu", "kn"}
    )
    parallel_agents: int = field(
        default_factory=lambda: int(os.getenv("PARALLEL_AGENTS", "4").strip() or "4")
    )
    request_timeout_ms: int = field(
        default_factory=lambda: int(os.getenv("GEMINI_TIMEOUT_MS", "90000").strip() or "90000")
    )
    static_dir: Path = field(default_factory=lambda: BASE_DIR / "static")

    def reload(self) -> None:
        """Reload configuration values from environment variables."""
        load_dotenv(BASE_DIR / ".env", override=False)
        self.gemini_api_key = os.getenv("GEMINI_API_KEY", "").strip()
        self.gemini_model = (
            os.getenv("GEMINI_MODEL", "gemini-4-hydrogen").strip()
            or "gemini-4-hydrogen"
        )
        self.port = int(os.getenv("PORT", "8000"))


settings = Settings()
