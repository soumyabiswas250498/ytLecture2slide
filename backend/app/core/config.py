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
    trusted_hosts: list[str] = ["localhost", "127.0.0.1", "[::1]", "testserver", "backend"]
    auth_allow_lan_http: bool = False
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
    capture_concurrent_limit: int = Field(default=1, ge=1, le=4)
    stream_readiness_window_seconds: float = Field(default=43200, gt=0, allow_inf_nan=False)
    stream_readiness_base_delay_seconds: float = Field(default=300, gt=0, allow_inf_nan=False)
    stream_readiness_max_delay_seconds: float = Field(default=1800, gt=0, allow_inf_nan=False)
    stream_processing_limit: int = Field(default=1, ge=1, le=4)
    stream_ffmpeg_path: str = "ffmpeg"
    stream_ffprobe_path: str = "ffprobe"
    stream_processing_timeout_seconds: int = Field(default=21600, ge=60)
    stream_progress_persist_seconds: float = Field(default=2.0, ge=0.1, le=60)
    stream_max_upload_bytes: int = Field(default=512 * 1024 * 1024, ge=1)
    stream_storage_max_bytes: int = Field(default=10 * 1024 * 1024 * 1024, ge=1)
    stream_min_free_disk_mb: int = Field(default=500, ge=0)
    stream_upload_idle_seconds: float = Field(default=30, ge=1, le=300)
    capture_max_workers: int = Field(default=4, ge=1, le=4)
    capture_admin_token: SecretStr | None = Field(default=None, min_length=32)
    capture_pairing_ttl_seconds: int = Field(default=300, ge=30, le=900)
    capture_admin_session_ttl_seconds: int = Field(default=604800, ge=300, le=2592000)
    capture_max_upload_bytes: int = Field(default=8 * 1024 * 1024, ge=1024, le=32 * 1024 * 1024)
    capture_max_pixels: int = Field(default=1280 * 720 * 4, ge=1, le=7680 * 4320)
    capture_interval_seconds: int = Field(default=60, ge=1, le=3600)
    capture_timestamp_tolerance_seconds: float = Field(default=0.3, gt=0.0, le=5.0)
    capture_heartbeat_interval_seconds: int = Field(default=10, ge=1, le=300)
    capture_lease_timeout_seconds: int = Field(default=45, ge=5, le=600)
    capture_max_retries: int = Field(default=3, ge=0, le=10)
    capture_retry_base_delay_seconds: float = Field(default=5.0, ge=0.0, le=300.0)
    capture_retry_max_delay_seconds: float = Field(default=120.0, ge=1.0, le=3600.0)
    capture_instruction_batch_size: int = Field(default=10, ge=1, le=200)
    capture_min_free_disk_mb: int = Field(default=500, ge=0)
    capture_pdf_concurrent_limit: int = Field(default=1, ge=1, le=1)

    @model_validator(mode="after")
    def validate_capture(self) -> "Settings":
        from urllib.parse import urlsplit

        if self.stream_readiness_max_delay_seconds < self.stream_readiness_base_delay_seconds:
            raise ValueError("Readiness maximum delay must be at least the initial delay")
        if self.capture_heartbeat_interval_seconds >= self.capture_lease_timeout_seconds:
            raise ValueError("Capture heartbeat interval must be shorter than the lease timeout")
        if self.capture_enabled and self.capture_admin_token is None:
            raise ValueError(
                "CAPTURE_ADMIN_TOKEN (32+ characters) is required when capture is enabled"
            )
        if self.app_env == "production":
            if self.capture_admin_token is None:
                raise ValueError("CAPTURE_ADMIN_TOKEN is required in production")
            for origin in self.cors_origins:
                parsed = urlsplit(origin)
                if (
                    not self.auth_allow_lan_http
                    and parsed.scheme == "http"
                    and parsed.hostname
                    not in {
                        "localhost",
                        "127.0.0.1",
                        "::1",
                    }
                ):
                    raise ValueError("Remote CORS origins must use HTTPS in production")
        return self

    def __repr__(self) -> str:
        """Mask youtube_api_key to prevent accidental log exposure."""
        masked = "***" if self.youtube_api_key else None
        return (
            f"Settings(app_env={self.app_env!r}, "
            f"youtube_api_key={masked!r}, "
            f"database_path={self.database_path!r})"
        )

    @field_validator("capture_admin_token", mode="before")
    @classmethod
    def empty_secret_to_none(cls, value: object) -> object:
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
