"""SQLite repository for pipeline runs, per-video state, and execution logs."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from math import ceil
from typing import cast

from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.domain.pipeline import (
    PipelineNotFoundError,
    PipelineRunLogEntry,
    PipelineRunPage,
    PipelineRunState,
    PipelineRunStatus,
    PipelineRunVideoState,
    PipelineStage,
    PipelineTriggerType,
    PipelineVideoStatus,
)
from app.infrastructure.models import PipelineRunRecord, PipelineRunVideoRecord, utc_now


def _ensure_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _parse_int_list(raw: str) -> list[int]:
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if not isinstance(parsed, list):
        return []
    result: list[int] = []
    for item in parsed:
        try:
            result.append(int(item))
        except (TypeError, ValueError):
            continue
    return result


def _parse_logs(raw: str) -> list[PipelineRunLogEntry]:
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if not isinstance(parsed, list):
        return []
    entries: list[PipelineRunLogEntry] = []
    for item in parsed:
        if isinstance(item, dict):
            try:
                entries.append(PipelineRunLogEntry.model_validate(item))
            except Exception:
                continue
    return entries


def _video_to_domain(record: PipelineRunVideoRecord) -> PipelineRunVideoState:
    return PipelineRunVideoState(
        id=record.id,
        run_id=record.run_id,
        video_id=record.video_id,
        video_title=record.video_title,
        youtube_video_id=record.youtube_video_id,
        status=cast(PipelineVideoStatus, record.status),
        current_stage=cast(PipelineStage, record.current_stage),
        stage_progress=record.stage_progress,
        retry_count=record.retry_count,
        is_retryable=record.is_retryable,
        error=record.error,
        cleaned=record.cleaned,
        started_at=_ensure_utc(record.started_at),
        completed_at=_ensure_utc(record.completed_at),
    )


def _run_to_domain(
    record: PipelineRunRecord, videos: list[PipelineRunVideoState] | None = None
) -> PipelineRunState:
    video_list = videos if videos is not None else []
    return PipelineRunState(
        id=record.id,
        trigger_type=cast(PipelineTriggerType, record.trigger_type),
        status=cast(PipelineRunStatus, record.status),
        current_stage=cast(PipelineStage, record.current_stage),
        current_video_id=record.current_video_id,
        current_video_title=record.current_video_title,
        current_stage_progress=record.current_stage_progress,
        total_videos=record.total_videos,
        completed_videos=record.completed_videos,
        excluded_videos=record.excluded_videos,
        skipped_videos=record.skipped_videos,
        failed_videos=record.failed_videos,
        cancelled_videos=record.cancelled_videos,
        last_error=record.last_error,
        reprocess_existing=record.reprocess_existing,
        target_video_ids=_parse_int_list(record.target_video_ids_json),
        started_at=_ensure_utc(record.started_at),
        completed_at=_ensure_utc(record.completed_at),
        created_at=_ensure_utc(record.created_at) or utc_now(),
        updated_at=_ensure_utc(record.updated_at) or utc_now(),
        estimated_remaining_seconds=None,
        videos=video_list,
        logs=_parse_logs(record.logs_json),
    )


class PipelineRepository:
    """SQLAlchemy repository for durable pipeline runs and per-video execution state."""

    def __init__(self, sessions: sessionmaker[Session]) -> None:
        self._sessions = sessions

    def get_run(self, run_id: int, *, include_videos: bool = True) -> PipelineRunState:
        with self._sessions() as session:
            record = session.get(PipelineRunRecord, run_id)
            if record is None:
                raise PipelineNotFoundError(f"Pipeline run #{run_id} not found.")
            videos: list[PipelineRunVideoState] = []
            if include_videos:
                rows = session.scalars(
                    select(PipelineRunVideoRecord)
                    .where(PipelineRunVideoRecord.run_id == run_id)
                    .order_by(PipelineRunVideoRecord.id.asc())
                ).all()
                videos = [_video_to_domain(row) for row in rows]
            return _run_to_domain(record, videos)

    def list_runs(self, *, page: int = 1, page_size: int = 20) -> PipelineRunPage:
        with self._sessions() as session:
            total = session.scalar(select(func.count()).select_from(PipelineRunRecord)) or 0
            offset = (page - 1) * page_size
            records = session.scalars(
                select(PipelineRunRecord)
                .order_by(PipelineRunRecord.id.desc())
                .offset(offset)
                .limit(page_size)
            ).all()
            items: list[PipelineRunState] = []
            for record in records:
                rows = session.scalars(
                    select(PipelineRunVideoRecord)
                    .where(PipelineRunVideoRecord.run_id == record.id)
                    .order_by(PipelineRunVideoRecord.id.asc())
                ).all()
                items.append(_run_to_domain(record, [_video_to_domain(r) for r in rows]))
            total_pages = max(1, ceil(total / page_size)) if total > 0 else 1
            return PipelineRunPage(
                items=items,
                total=total,
                page=page,
                page_size=page_size,
                total_pages=total_pages,
            )
