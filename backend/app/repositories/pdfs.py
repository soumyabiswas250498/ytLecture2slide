"""Historical PDF state and PDF Library queries."""

from datetime import UTC, datetime
from math import ceil
from typing import Any, Literal, cast

from sqlalchemy import ColumnElement, func, literal, select, union_all
from sqlalchemy.orm import Session, sessionmaker

from app.domain.pdfs import (
    PdfCompressionMode,
    PdfConfig,
    PdfLibraryItem,
    PdfLibraryPage,
    PdfState,
)
from app.infrastructure.capture_models import CaptureJobRecord
from app.infrastructure.models import ChannelRecord, PdfGenerationRecord, VideoRecord, utc_now


def _ensure_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _parse_compression(raw_config: str | None) -> PdfCompressionMode:
    if not raw_config or raw_config == "{}":
        return "compact"
    try:
        return PdfConfig.model_validate_json(raw_config).compression
    except Exception:
        return "compact"


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


class PdfRepository:
    """SQLAlchemy repository for independent PDF generation state and library listing."""

    def __init__(self, sessions: sessionmaker[Session]) -> None:
        self.sessions = sessions

    @staticmethod
    def _to_state(record: PdfGenerationRecord) -> PdfState:
        from app.domain.pdfs import PdfStatus

        return PdfState(
            video_id=record.video_id,
            source_slide_generation=record.source_slide_generation,
            status=cast(PdfStatus, record.status),
            requested=record.requested,
            progress=record.progress,
            completed_pages=record.completed_pages,
            total_pages=record.total_pages,
            pdf_path=record.pdf_path,
            pdf_filename=record.pdf_filename,
            page_count=record.page_count,
            file_size_bytes=record.file_size_bytes,
            compression=_parse_compression(record.configuration),
            configuration=record.configuration,
            started_at=_ensure_utc(record.started_at) if record.started_at is not None else None,
            completed_at=(
                _ensure_utc(record.completed_at) if record.completed_at is not None else None
            ),
            retry_count=record.retry_count,
            error=record.error,
        )

    def get(self, video_id: int) -> PdfState:
        with self.sessions() as session:
            row = session.get(PdfGenerationRecord, video_id)
            return self._to_state(row) if row else PdfState(video_id=video_id)

    def save(self, video_id: int, **values: Any) -> PdfState:
        now = utc_now()
        with self.sessions() as session:
            row = session.get(PdfGenerationRecord, video_id)
            if row is None:
                row = PdfGenerationRecord(video_id=video_id, created_at=now, updated_at=now)
                session.add(row)
            for key, value in values.items():
                setattr(row, key, value)
            row.updated_at = now
            session.commit()
            session.refresh(row)
            return self._to_state(row)

    def list_library(
        self,
        *,
        search: str | None = None,
        channel_id: int | None = None,
        published_after: datetime | None = None,
        published_before: datetime | None = None,
        sort_by: Literal[
            "generated_at", "published_at", "title", "page_count", "file_size_bytes"
        ] = "generated_at",
        sort_order: Literal["asc", "desc"] = "desc",
        page: int = 1,
        page_size: int = 20,
    ) -> PdfLibraryPage:
        # Read both durable sources as one SQL view; historical rows/files stay untouched.
        historical = (
            select(
                literal(None).label("capture_job_id"),
                PdfGenerationRecord.video_id.label("video_id"),
                VideoRecord.youtube_video_id,
                VideoRecord.title.label("video_title"),
                VideoRecord.channel_id,
                func.coalesce(
                    ChannelRecord.name, VideoRecord.channel_name, "Unknown Channel"
                ).label("channel_name"),
                VideoRecord.published_at,
                func.coalesce(
                    PdfGenerationRecord.completed_at, PdfGenerationRecord.updated_at
                ).label("generated_at"),
                PdfGenerationRecord.page_count,
                PdfGenerationRecord.file_size_bytes,
                PdfGenerationRecord.pdf_filename,
                PdfGenerationRecord.configuration,
                PdfGenerationRecord.source_slide_generation,
                VideoRecord.is_excluded,
                literal(0).label("screenshot_count"),
            )
            .join(VideoRecord, VideoRecord.id == PdfGenerationRecord.video_id)
            .outerjoin(ChannelRecord, ChannelRecord.id == VideoRecord.channel_id)
            .where(PdfGenerationRecord.pdf_path.is_not(None), PdfGenerationRecord.page_count > 0)
        )
        payload = CaptureJobRecord.payload
        captured = func.json_array_length(func.json_extract(payload, "$.captured"))
        captures = (
            select(
                CaptureJobRecord.id.label("capture_job_id"),
                func.coalesce(CaptureJobRecord.video_id, 0).label("video_id"),
                CaptureJobRecord.youtube_video_id,
                func.json_extract(payload, "$.request.title").label("video_title"),
                VideoRecord.channel_id,
                func.coalesce(
                    ChannelRecord.name, VideoRecord.channel_name, "Unknown Channel"
                ).label("channel_name"),
                func.coalesce(
                    VideoRecord.published_at,
                    func.datetime(CaptureJobRecord.created_at, "unixepoch"),
                ).label("published_at"),
                func.datetime(CaptureJobRecord.updated_at, "unixepoch").label("generated_at"),
                captured.label("page_count"),
                func.json_extract(payload, "$.pdf_size").label("file_size_bytes"),
                (literal("capture-") + CaptureJobRecord.id + literal(".pdf")).label("pdf_filename"),
                literal('{"compression":"lossless"}').label("configuration"),
                literal(None).label("source_slide_generation"),
                func.coalesce(VideoRecord.is_excluded, False).label("is_excluded"),
                captured.label("screenshot_count"),
            )
            .outerjoin(VideoRecord, VideoRecord.id == CaptureJobRecord.video_id)
            .outerjoin(ChannelRecord, ChannelRecord.id == VideoRecord.channel_id)
            .where(
                func.json_extract(payload, "$.pdf_size") > 0,
                CaptureJobRecord.processing_mode.in_({"canvas", "stream"}),
            )
        )
        library = union_all(historical, captures).subquery()
        filters: list[ColumnElement[bool]] = []
        if search and search.strip():
            filters.append(
                library.c.video_title.ilike(f"%{_escape_like(search.strip())}%", escape="\\")
            )
        if channel_id is not None:
            filters.append(library.c.channel_id == channel_id)
        if published_after is not None:
            filters.append(library.c.published_at >= published_after)
        if published_before is not None:
            filters.append(library.c.published_at <= published_before)
        sort_column = library.c.video_title if sort_by == "title" else library.c[sort_by]
        order = sort_column.asc() if sort_order == "asc" else sort_column.desc()
        with self.sessions() as session:
            total, total_bytes, pages = session.execute(
                select(
                    func.count(),
                    func.coalesce(func.sum(library.c.file_size_bytes), 0),
                    func.coalesce(func.sum(library.c.page_count), 0),
                ).where(*filters)
            ).one()
            rows = session.execute(
                select(library)
                .where(*filters)
                .order_by(order, library.c.video_id, library.c.capture_job_id)
                .offset((page - 1) * page_size)
                .limit(page_size)
            ).mappings()
            items = []
            for row in rows:
                values = dict(row)
                configuration = values.pop("configuration")
                values["compression"] = _parse_compression(configuration)
                values["published_at"] = _ensure_utc(
                    datetime.fromisoformat(str(values["published_at"]))
                )
                values["generated_at"] = _ensure_utc(
                    datetime.fromisoformat(str(values["generated_at"]))
                )
                items.append(PdfLibraryItem.model_validate(values))
            return PdfLibraryPage(
                items=items,
                total=total,
                page=page,
                page_size=page_size,
                total_pages=max(1, ceil(cast(int, total) / page_size)),
                total_bytes=total_bytes,
                total_pages_sum=pages,
            )

    def get_library_item(self, video_id: int) -> PdfLibraryItem | None:
        with self.sessions() as session:
            row = session.execute(
                select(PdfGenerationRecord, VideoRecord, ChannelRecord.name)
                .join(VideoRecord, VideoRecord.id == PdfGenerationRecord.video_id)
                .outerjoin(ChannelRecord, ChannelRecord.id == VideoRecord.channel_id)
                .where(
                    PdfGenerationRecord.video_id == video_id,
                    PdfGenerationRecord.pdf_path.is_not(None),
                    PdfGenerationRecord.pdf_filename.is_not(None),
                    PdfGenerationRecord.page_count > 0,
                )
            ).one_or_none()
            if row is None:
                return None
            pdf, video, channel_name = row
            return PdfLibraryItem(
                video_id=pdf.video_id,
                youtube_video_id=video.youtube_video_id,
                video_title=video.title,
                channel_id=video.channel_id,
                channel_name=channel_name or video.channel_name or "Unknown Channel",
                published_at=_ensure_utc(video.published_at),
                generated_at=_ensure_utc(pdf.completed_at or pdf.updated_at),
                page_count=pdf.page_count,
                file_size_bytes=pdf.file_size_bytes,
                pdf_filename=pdf.pdf_filename or "",
                compression=_parse_compression(pdf.configuration),
                source_slide_generation=pdf.source_slide_generation,
                is_excluded=video.is_excluded,
            )
