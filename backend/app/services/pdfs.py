"""Historical PDF Library access and safe file/ZIP lifecycle."""

import logging
import shutil
import threading
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Literal
from uuid import uuid4

from app.core.config import Settings
from app.domain.pdfs import (
    PdfError,
    PdfLibraryItem,
    PdfLibraryPage,
    PdfNotFoundError,
    PdfState,
)
from app.domain.videos import VideoNotFoundError
from app.repositories.pdfs import PdfRepository
from app.repositories.videos import VideoRepository

logger = logging.getLogger(__name__)


class PdfService:
    """Application service for historical PDF metadata and downloads."""

    def __init__(
        self,
        *,
        videos: VideoRepository,
        repository: PdfRepository,
        settings: Settings,
        media_lock: threading.RLock,
    ) -> None:
        self.videos = videos
        self.repository = repository
        self.settings = settings
        self.lock = media_lock
        assert settings.pdf_dir is not None
        self.root = settings.pdf_dir

    def state(self, video_id: int) -> PdfState:
        if self.videos.get_by_id(video_id) is None:
            raise VideoNotFoundError("Video not found.")
        return self.repository.get(video_id)

    def delete(self, video_id: int) -> PdfState:
        with self.lock:
            state = self.state(video_id)
            if state.pdf_path:
                target = self._validate_pdf_path(Path(state.pdf_path))
                if target.exists():
                    target.unlink()
            return self.repository.save(
                video_id,
                source_slide_generation=None,
                status="pending",
                requested=False,
                progress=0.0,
                completed_pages=0,
                total_pages=0,
                pdf_path=None,
                pdf_filename=None,
                page_count=0,
                file_size_bytes=0,
                started_at=None,
                completed_at=None,
                retry_count=0,
                error=None,
            )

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
        return self.repository.list_library(
            search=search,
            channel_id=channel_id,
            published_after=published_after,
            published_before=published_before,
            sort_by=sort_by,
            sort_order=sort_order,
            page=page,
            page_size=page_size,
        )

    def get_library_item(self, video_id: int) -> PdfLibraryItem:
        item = self.repository.get_library_item(video_id)
        if item is None:
            raise PdfNotFoundError("Generated PDF not found.")
        return item

    def resolve_pdf_file(self, video_id: int) -> tuple[Path, PdfLibraryItem]:
        state = self.state(video_id)
        item = self.repository.get_library_item(video_id)
        if not state.pdf_path or item is None:
            raise PdfNotFoundError("Generated PDF not found.")
        target = self._validate_pdf_path(Path(state.pdf_path))
        if not target.is_file():
            raise PdfNotFoundError("Generated PDF file is missing from storage.")
        return target, item

    def build_zip_archive(
        self, video_ids: list[int], *, capture_entries: list[tuple[Path, str, int]] | None = None
    ) -> tuple[Path, list[dict[str, object]]]:
        """Stream selected PDFs into a temporary ZIP file on disk."""
        unique_ids = list(dict.fromkeys(video_ids))
        if not unique_ids and not capture_entries:
            raise PdfError("Select at least one PDF to download.")
        if len(unique_ids) + len(capture_entries or []) > self.settings.pdf_zip_max_files:
            raise PdfError(
                f"Cannot bundle more than {self.settings.pdf_zip_max_files} PDFs in a single ZIP."
            )

        valid_entries: list[tuple[Path, str, int]] = []
        unavailable: list[dict[str, object]] = []
        used_names: set[str] = set()
        total_bytes = 0

        for vid in unique_ids:
            try:
                path, item = self.resolve_pdf_file(vid)
                size = path.stat().st_size
            except (VideoNotFoundError, PdfNotFoundError, PdfError) as exc:
                unavailable.append({"video_id": vid, "reason": str(exc)})
                continue

            archive_name = item.pdf_filename or path.name
            if archive_name in used_names:
                stem = Path(archive_name).stem
                suffix = Path(archive_name).suffix or ".pdf"
                candidate = f"{stem}_{vid}{suffix}"
                counter = 2
                while candidate in used_names:
                    candidate = f"{stem}_{vid}_{counter}{suffix}"
                    counter += 1
                archive_name = candidate
            used_names.add(archive_name)
            total_bytes += size
            valid_entries.append((path, archive_name, size))

        valid_entries.extend(capture_entries or [])
        total_bytes += sum(entry[2] for entry in capture_entries or [])
        if not valid_entries:
            raise PdfNotFoundError("None of the selected PDFs are available for download.")
        if total_bytes > self.settings.pdf_zip_max_total_bytes:
            raise PdfError("Selected PDFs exceed the maximum ZIP archive size limit.")

        self.root.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(self.root).free < total_bytes + (
            self.settings.pdf_min_free_disk_mb * 1024 * 1024
        ):
            raise PdfError("Insufficient disk space to build ZIP archive.")

        zip_path = self.root / f".bundle_{uuid4().hex}.tmp.zip"
        try:
            with zipfile.ZipFile(zip_path, mode="w", compression=zipfile.ZIP_STORED) as zf:
                for file_path, archive_name, _ in valid_entries:
                    zf.write(file_path, arcname=archive_name)
        except Exception:
            zip_path.unlink(missing_ok=True)
            raise

        return zip_path, unavailable

    def _validate_pdf_path(self, path: Path) -> Path:
        if self.root.is_symlink() or path.is_symlink():
            raise PdfError("Unsafe PDF path.")
        resolved_root = self.root.resolve()
        resolved_path = path.resolve()
        if not resolved_path.is_relative_to(resolved_root) or resolved_path == resolved_root:
            raise PdfError("PDF path escapes configured PDF directory.")
        return path
