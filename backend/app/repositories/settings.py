"""SQLite repository for persistent application settings."""

from __future__ import annotations

import json
from datetime import UTC, datetime

from sqlalchemy.orm import Session, sessionmaker

from app.domain.discovery_settings import DiscoveryPreferences
from app.domain.exclusion import KeywordSettings
from app.domain.pdfs import PdfCompressionMode, PdfConfig
from app.infrastructure.models import AppSettingRecord, utc_now

EXCLUSION_KEYWORDS_KEY = "video_exclusion_keywords"
INCLUSION_KEYWORDS_KEY = "video_inclusion_keywords"
DISCOVERY_SETTINGS_KEY = "video_discovery_settings"
PDF_GENERATION_SETTINGS_KEY = "pdf_generation_settings"


def _ensure_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


class SettingsRepository:
    """SQLAlchemy repository for typed persistent settings."""

    def __init__(self, sessions: sessionmaker[Session]) -> None:
        self._sessions = sessions

    def get_exclusion_keywords(self) -> KeywordSettings:
        return self._get_keywords(EXCLUSION_KEYWORDS_KEY)

    def get_inclusion_keywords(self) -> KeywordSettings:
        return self._get_keywords(INCLUSION_KEYWORDS_KEY)

    def _get_keywords(self, key: str) -> KeywordSettings:
        with self._sessions() as session:
            record = session.get(AppSettingRecord, key)
            if record is None:
                return KeywordSettings(keywords=[], updated_at=None)
            try:
                parsed = json.loads(record.value_json)
            except json.JSONDecodeError:
                parsed = []
            keywords = [str(item) for item in parsed] if isinstance(parsed, list) else []
            return KeywordSettings(
                keywords=keywords,
                updated_at=_ensure_utc(record.updated_at),
            )

    def save_exclusion_keywords(self, keywords: list[str]) -> KeywordSettings:
        return self._save_keywords(EXCLUSION_KEYWORDS_KEY, keywords)

    def save_inclusion_keywords(self, keywords: list[str]) -> KeywordSettings:
        return self._save_keywords(INCLUSION_KEYWORDS_KEY, keywords)

    def _save_keywords(self, key: str, keywords: list[str]) -> KeywordSettings:
        now = utc_now()
        payload = json.dumps(keywords, ensure_ascii=False)
        with self._sessions() as session:
            record = session.get(AppSettingRecord, key)
            if record is None:
                record = AppSettingRecord(
                    key=key,
                    value_json=payload,
                    updated_at=now,
                )
                session.add(record)
            else:
                record.value_json = payload
                record.updated_at = now
            session.commit()
            session.refresh(record)
            return KeywordSettings(
                keywords=list(keywords),
                updated_at=_ensure_utc(record.updated_at),
            )

    def get_discovery_settings(self, default_days: int) -> DiscoveryPreferences:
        with self._sessions() as session:
            record = session.get(AppSettingRecord, DISCOVERY_SETTINGS_KEY)
            if record is None:
                return DiscoveryPreferences(lookback_days=default_days)
            return DiscoveryPreferences.model_validate_json(record.value_json)

    def save_discovery_settings(self, preferences: DiscoveryPreferences) -> DiscoveryPreferences:
        with self._sessions() as session:
            record = session.get(AppSettingRecord, DISCOVERY_SETTINGS_KEY)
            if record is None:
                session.add(
                    AppSettingRecord(
                        key=DISCOVERY_SETTINGS_KEY,
                        value_json=preferences.model_dump_json(),
                        updated_at=utc_now(),
                    )
                )
            else:
                record.value_json = preferences.model_dump_json()
                record.updated_at = utc_now()
            session.commit()
        return preferences

    def get_pdf_settings(
        self, default_config: PdfConfig | None = None
    ) -> tuple[PdfConfig, datetime | None]:
        base = default_config if default_config is not None else PdfConfig()
        with self._sessions() as session:
            record = session.get(AppSettingRecord, PDF_GENERATION_SETTINGS_KEY)
            if record is None:
                return base, None
            try:
                parsed = json.loads(record.value_json)
            except json.JSONDecodeError:
                return base, _ensure_utc(record.updated_at)
            if not isinstance(parsed, dict):
                return base, _ensure_utc(record.updated_at)
            merged = base.model_dump()
            merged.update(parsed)
            try:
                return PdfConfig.model_validate(merged), _ensure_utc(record.updated_at)
            except Exception:
                return base, _ensure_utc(record.updated_at)

    def save_pdf_settings(
        self, compression: PdfCompressionMode, default_config: PdfConfig | None = None
    ) -> tuple[PdfConfig, datetime]:
        now = utc_now()
        base = default_config if default_config is not None else PdfConfig()
        config = base.model_copy(update={"compression": compression})
        payload = json.dumps({"compression": config.compression}, ensure_ascii=False)
        with self._sessions() as session:
            record = session.get(AppSettingRecord, PDF_GENERATION_SETTINGS_KEY)
            if record is None:
                record = AppSettingRecord(
                    key=PDF_GENERATION_SETTINGS_KEY,
                    value_json=payload,
                    updated_at=now,
                )
                session.add(record)
            else:
                record.value_json = payload
                record.updated_at = now
            session.commit()
            session.refresh(record)
            updated = _ensure_utc(record.updated_at) or now
            return config, updated
