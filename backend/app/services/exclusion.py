"""Application service for configurable video exclusion keywords and eligibility."""

from __future__ import annotations

import threading
from collections.abc import Sequence
from dataclasses import dataclass

from app.domain.exclusion import (
    ExclusionMatchResult,
    KeywordSettings,
    VideoExcludedError,
    classify_title,
    deduplicate_keywords,
    format_exclusion_reason,
)
from app.repositories.settings import SettingsRepository
from app.repositories.videos import VideoRepository


@dataclass(frozen=True)
class ExclusionUpdateResult:
    settings: KeywordSettings
    reevaluated_count: int
    excluded_video_count: int
    eligible_video_count: int


class VideoExclusionService:
    """Centralized service for exclusion keyword management, matching, and video reevaluation."""

    def __init__(
        self,
        *,
        settings_repo: SettingsRepository,
        video_repo: VideoRepository,
        lock: threading.RLock | None = None,
    ) -> None:
        self._settings_repo = settings_repo
        self._video_repo = video_repo
        self._lock = lock or threading.RLock()

    def get_settings(self) -> KeywordSettings:
        return self._settings_repo.get_exclusion_keywords()

    def get_inclusion_settings(self) -> KeywordSettings:
        return self._settings_repo.get_inclusion_keywords()

    def update_keywords(
        self, keywords: Sequence[str], *, reject_duplicates: bool = True, inclusion: bool = False
    ) -> ExclusionUpdateResult:
        cleaned = deduplicate_keywords(keywords, reject_duplicates=reject_duplicates)
        with self._lock:
            saved = (
                self._settings_repo.save_inclusion_keywords(cleaned)
                if inclusion
                else self._settings_repo.save_exclusion_keywords(cleaned)
            )
            reevaluated = self.reevaluate_all_videos()
            summary = self._video_repo.get_summary()
            return ExclusionUpdateResult(
                settings=saved,
                reevaluated_count=reevaluated,
                excluded_video_count=summary.excluded,
                eligible_video_count=summary.eligible,
            )

    def classify_title(self, title: str) -> ExclusionMatchResult:
        return classify_title(
            title,
            include_keywords=self.get_inclusion_settings().keywords,
            exclude_keywords=self.get_settings().keywords,
        )

    def assert_video_eligible(self, video_id: int) -> None:
        video = self._video_repo.get_by_id(video_id)
        if video is not None and video.is_excluded:
            raise VideoExcludedError(
                format_exclusion_reason(video.excluded_keywords),
                video.excluded_keywords,
            )

    def reevaluate_all_videos(self) -> int:
        with self._lock:
            settings = self._settings_repo.get_exclusion_keywords()
            includes = self._settings_repo.get_inclusion_keywords()
            return self._video_repo.reevaluate_exclusions(
                lambda title: classify_title(
                    title, include_keywords=includes.keywords, exclude_keywords=settings.keywords
                )
            )
