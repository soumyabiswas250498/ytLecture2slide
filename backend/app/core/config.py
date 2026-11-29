from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.domain.pdfs import PdfConfig

PROJECT_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=PROJECT_ROOT / ".env", extra="ignore")

    app_env: Literal["development", "test", "production"] = "development"
    backend_host: str = Field(default="127.0.0.1", min_length=1)
    backend_port: int = Field(default=8000, ge=1, le=65535)
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    storage_dir: Path = PROJECT_ROOT / "storage"
    database_path: Path | None = None
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    timezone: str = "Asia/Kolkata"
    default_search_keyword: str = Field(default="IDO", min_length=1, max_length=120)
    youtube_api_key: str | None = Field(default=None)
    discovery_lookback_days: int = Field(default=7, ge=1, le=30)
    discovery_min_duration_seconds: int = Field(default=1200, ge=1)  # strictly > 1200s (20 min)
    discovery_max_results_per_channel: int = Field(default=50, ge=1, le=200)
    discovery_quota_limit: int = Field(default=10000, ge=1)
    discovery_search_quota_limit: int = Field(default=100, ge=1)

    pdf_dir: Path | None = None
    pdf_min_free_disk_mb: int = Field(default=500, ge=0)
    pdf_zip_max_files: int = Field(default=100, ge=1, le=1000)
    pdf_zip_max_total_bytes: int = Field(default=2 * 1024 * 1024 * 1024, ge=1024 * 1024)
    pdf_generation: PdfConfig = Field(default_factory=PdfConfig)

    capture_enabled: bool = False
    capture_concurrent_limit: int = Field(default=1, ge=1, le=3)
    capture_pairing_key: SecretStr | None = Field(default=None, min_length=32)
    capture_max_upload_bytes: int = Field(default=8 * 1024 * 1024, ge=1024, le=32 * 1024 * 1024)
    capture_max_pixels: int = Field(default=1280 * 720 * 4, ge=1, le=7680 * 4320)

    @model_validator(mode="after")
    def validate_capture(self) -> "Settings":
        if self.capture_enabled and self.capture_pairing_key is None:
            raise ValueError(
                "CAPTURE_PAIRING_KEY (32+ characters) is required when capture is enabled"
            )
        return self

    def __repr__(self) -> str:
        """Mask youtube_api_key to prevent accidental log exposure."""
        masked = "***" if self.youtube_api_key else None
        return (
            f"Settings(app_env={self.app_env!r}, "
            f"youtube_api_key={masked!r}, "
            f"database_path={self.database_path!r})"
        )

    @field_validator("capture_pairing_key", mode="before")
    @classmethod
    def empty_pairing_key_to_none(cls, value: object) -> object:
        return None if value == "" else value

    @field_validator("default_search_keyword")
    @classmethod
    def valid_default_keyword(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("default_search_keyword must not be empty")
        return cleaned

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("timezone must be a valid IANA timezone") from exc
        return value

    @field_validator("cors_origins")
    @classmethod
    def valid_origins(cls, origins: list[str]) -> list[str]:
        from urllib.parse import urlsplit

        for origin in origins:
            parsed = urlsplit(origin)
            if (
                parsed.scheme not in {"http", "https"}
                or not parsed.netloc
                or parsed.path
                or parsed.query
                or parsed.fragment
                or parsed.username
            ):
                raise ValueError("CORS origins must be explicit HTTP(S) origins without paths")
        return origins

    @model_validator(mode="after")
    def resolve_paths(self) -> "Settings":
        self.storage_dir = self.absolute(self.storage_dir)
        self.database_path = self.absolute(
            self.database_path or self.storage_dir / "database" / "app.db"
        )
        self.pdf_dir = self.absolute(self.pdf_dir or self.storage_dir / "pdfs")
        return self

    @staticmethod
    def absolute(path: Path) -> Path:
        return (PROJECT_ROOT / path).resolve() if not path.is_absolute() else path.resolve()
