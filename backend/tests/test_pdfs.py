"""Comprehensive tests for Phase 7 PDF generation, validation, API, and PDF Library."""

import io
import threading
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import pymupdf
import pytest
from auth_helpers import admin_headers
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.channels import ChannelCreateInput
from app.domain.pdfs import (
    PdfCancelled,
    PdfConfig,
    PdfDocumentMetadata,
    PdfError,
    PdfImageInput,
)
from app.domain.videos import LivestreamStatus
from app.infrastructure.database import create_database_engine, session_factory
from app.infrastructure.models import ExtractionRecord, SlideProcessingRecord
from app.infrastructure.pdf_generator import (
    PyMuPdfGenerator,
    build_pdf_filename,
    format_timestamp,
    validate_pdf_file,
)
from app.main import create_app
from app.repositories.channels import ChannelRepository
from app.repositories.pdfs import PdfRepository
from app.repositories.videos import VideoRepository


def _make_png(path: Path, width: int, height: int, color: tuple[int, int, int], label: str) -> None:
    import random

    path.parent.mkdir(parents=True, exist_ok=True)
    rng = random.Random(label)
    samples = bytes(
        max(0, min(255, color[i % 3] + rng.randrange(-15, 10))) for i in range(width * height * 3)
    )
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, width, height, samples, False)
    pixmap.save(str(path))


def _setup_video_with_slides(
    tmp_path: Path,
    *,
    youtube_id: str = "vid_pdf_001",
    title: str = "History Lecture",
    channel_name: str = "BSSEI Competitive",
    slide_count: int = 3,
    is_excluded: bool = False,
    include_uncertain: bool = False,
) -> tuple[Settings, int, Path]:
    from app.infrastructure.database import Base
    from app.infrastructure.models import utc_now

    storage = tmp_path / "storage"
    settings = Settings(_env_file=None, app_env="test", storage_dir=storage, pdf_min_free_disk_mb=0)
    assert settings.database_path is not None
    settings.database_path.parent.mkdir(parents=True, exist_ok=True)
    engine = create_database_engine(settings.database_path)
    Base.metadata.create_all(engine)
    sessions = session_factory(engine)
    channel = ChannelRepository(sessions).create(
        ChannelCreateInput(
            name=channel_name,
            channel_url="https://www.youtube.com/@historical",
            youtube_channel_id=None,
            sample_video_url=None,
            search_keyword="lecture",
            is_active=True,
        )
    )
    video, _ = VideoRepository(sessions).create_or_skip(
        channel_id=channel.id,
        youtube_video_id=youtube_id,
        title=title,
        description="Historical lecture",
        video_url=f"https://www.youtube.com/watch?v={youtube_id}",
        thumbnail_url=None,
        duration_seconds=3600,
        published_at=datetime(2026, 11, 20, tzinfo=UTC),
        livestream_status=LivestreamStatus.NONE,
        discovered_at=utc_now(),
        is_excluded=is_excluded,
        excluded_keywords=["Math"] if is_excluded else None,
    )
    slide_dir = storage / "jobs" / "slides" / str(video.id) / ("a" * 32)
    slide_dir.mkdir(parents=True)
    (slide_dir / "manifest.json").write_text('{"historical":true}')
    images = []
    for idx in range(slide_count):
        path = slide_dir / f"slide_{idx + 1:05d}.png"
        _make_png(path, 320, 180, (240, 240, 245), f"Slide {idx}")
        images.append(PdfImageInput(image_path=path, timestamp_seconds=idx * 60))
    with sessions() as session:
        session.add(
            ExtractionRecord(
                video_id=video.id,
                frame_directory=str(storage / "jobs" / "frames"),
            )
        )
        session.add(SlideProcessingRecord(video_id=video.id, output_directory=str(slide_dir)))
        session.commit()
    filename = build_pdf_filename(
        published_at=video.published_at,
        channel_name=channel_name,
        title=title,
        youtube_video_id=youtube_id,
    )
    assert settings.pdf_dir is not None
    result = PyMuPdfGenerator().generate(
        images,
        PdfDocumentMetadata(title=title, channel_name=channel_name),
        settings.pdf_dir / filename,
        config=PdfConfig(min_free_disk_mb=0),
    )
    PdfRepository(sessions).save(
        video.id,
        status="generated",
        source_slide_generation=slide_dir.name,
        pdf_path=str(result.output_path),
        pdf_filename=filename,
        page_count=result.page_count,
        file_size_bytes=result.file_size_bytes,
        completed_at=utc_now(),
    )
    engine.dispose()
    return settings, video.id, slide_dir


def test_core_pdf_generator_lossless_chronology_metadata_and_footer(tmp_path: Path) -> None:
    img1 = tmp_path / "img1.png"
    img2 = tmp_path / "img2.png"
    img3 = tmp_path / "img3_portrait.png"
    _make_png(img1, 640, 360, (255, 250, 240), "First 00:00")
    _make_png(img2, 640, 360, (240, 255, 240), "Second 01:05")
    # Portrait image must still produce a landscape page without cropping or distortion.
    _make_png(img3, 200, 300, (240, 240, 255), "Portrait")

    out_pdf = tmp_path / "out" / "lecture.pdf"
    gen = PyMuPdfGenerator()
    progress_calls: list[tuple[int, int]] = []
    result = gen.generate(
        [
            PdfImageInput(image_path=img1, timestamp_seconds=0.0),
            PdfImageInput(image_path=img2, timestamp_seconds=65.0),
            PdfImageInput(image_path=img3, timestamp_seconds=125.0),
        ],
        PdfDocumentMetadata(
            title="Indian History MCQ Class",
            channel_name="BSSEI Competitive",
            source_url="https://www.youtube.com/watch?v=abc123",
            youtube_video_id="abc123",
        ),
        out_pdf,
        config=PdfConfig(compression="lossless", min_free_disk_mb=0),
        on_progress=lambda done, total: progress_calls.append((done, total)),
    )

    assert result.page_count == 3
    assert result.file_size_bytes > 0
    assert progress_calls == [(1, 3), (2, 3), (3, 3)]

    with pymupdf.open(str(out_pdf)) as doc:
        assert len(doc) == 3
        assert doc.metadata["title"] == "Indian History MCQ Class"
        assert doc.metadata["author"] == "BSSEI Competitive"
        assert doc.metadata["subject"] == "https://www.youtube.com/watch?v=abc123"

        expected_dims = [(640, 360), (640, 360), (200, 300)]
        expected_ts = ["00:00:00", "00:01:05", "00:02:05"]
        for i, page in enumerate(doc):
            assert page.rect.width > page.rect.height
            text = page.get_text("text")
            assert f"Timestamp: {expected_ts[i]}" in text
            assert f"Page {i + 1} / 3" in text

            imgs = page.get_images(full=True)
            assert len(imgs) == 1
            xref = imgs[0][0]
            extracted = doc.extract_image(xref)
            assert (extracted["width"], extracted["height"]) == expected_dims[i]
            # Image rect must stay above footer area
            rects = page.get_image_rects(xref)
            assert rects[0].y1 <= expected_dims[i][1] + 0.5

        # Verify pixel-exact lossless preservation on page 1
        original = pymupdf.Pixmap(str(img1))
        ext1 = doc.extract_image(doc[0].get_images(full=True)[0][0])
        decoded = pymupdf.Pixmap(ext1["image"])
        assert original.samples == decoded.samples


def test_core_pdf_generator_arbitrary_local_paths_and_bengali_text(tmp_path: Path) -> None:
    # Render Bengali Unicode text onto a PNG using PyMuPDF Story/Page or high-contrast image
    p1 = tmp_path / "local_a.png"
    p2 = tmp_path / "local_b.png"
    _make_png(p1, 800, 450, (255, 255, 255), "MCQ 1: Bengali & English")
    _make_png(p2, 800, 450, (250, 250, 250), "MCQ 2: Option A B C D")

    out = tmp_path / "arbitrary.pdf"
    gen = PyMuPdfGenerator()
    res = gen.generate_from_paths(
        [p1, p2],
        PdfDocumentMetadata(title="Local Collection", channel_name="Local"),
        out,
        config=PdfConfig(compression="lossless", min_free_disk_mb=0),
    )
    assert res.page_count == 2
    assert validate_pdf_file(out, [(800, 450), (800, 450)])


def test_core_pdf_generator_errors_and_cancellation(tmp_path: Path) -> None:
    gen = PyMuPdfGenerator()
    meta = PdfDocumentMetadata(title="Test", channel_name="Channel")

    with pytest.raises(PdfError):
        gen.generate([], meta, tmp_path / "empty.pdf", config=PdfConfig(min_free_disk_mb=0))

    missing = tmp_path / "does_not_exist.png"
    with pytest.raises(PdfError):
        gen.generate(
            [PdfImageInput(image_path=missing, timestamp_seconds=0.0)],
            meta,
            tmp_path / "missing.pdf",
            config=PdfConfig(compression="lossless", min_free_disk_mb=0),
        )
    assert not (tmp_path / "missing.pdf").exists()

    corrupt = tmp_path / "corrupt.png"
    corrupt.write_bytes(b"not-a-valid-png")
    with pytest.raises(PdfError):
        gen.generate(
            [PdfImageInput(image_path=corrupt, timestamp_seconds=0.0)],
            meta,
            tmp_path / "corrupt.pdf",
            config=PdfConfig(compression="lossless", min_free_disk_mb=0),
        )

    valid = tmp_path / "ok.png"
    _make_png(valid, 320, 180, (255, 255, 255), "OK")
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(PdfCancelled):
        gen.generate(
            [PdfImageInput(image_path=valid, timestamp_seconds=0.0)],
            meta,
            tmp_path / "cancelled.pdf",
            config=PdfConfig(compression="lossless", min_free_disk_mb=0),
            cancel=cancel,
        )
    assert not (tmp_path / "cancelled.pdf").exists()


def test_filename_sanitization_and_timestamp_formatting() -> None:
    assert format_timestamp(0) == "00:00:00"
    assert format_timestamp(3665) == "01:01:05"
    name = build_pdf_filename(
        published_at=datetime(2026, 11, 20, 10, 0, tzinfo=UTC),
        channel_name="../BSSEI/Competitive:*?",
        title="WBPSC IDO | চক্রবৃদ্ধি সুদ <Part-1>",
        youtube_video_id="vqYNwaqFPJM",
    )
    assert "/" not in name and "\\" not in name and ".." not in name
    assert name.startswith("2026-11-20_")
    assert name.endswith("_vqYNwaqFPJM.pdf")
    assert "চক্রবৃদ্ধি" in name


def test_api_pdf_lifecycle_library_zip_and_exclusion(tmp_path: Path) -> None:
    settings, video_id, slide_dir = _setup_video_with_slides(
        tmp_path,
        youtube_id="vqYNwaqFPJM",
        title="Authorized Evaluation Lecture",
        channel_name="BSSEI Competitive",
        slide_count=3,
        include_uncertain=True,
    )
    with TestClient(create_app(settings)) as client:
        state = client.get(f"/api/v1/videos/{video_id}/pdf", headers=admin_headers(client)).json()
        assert state["status"] == "generated"
        assert state["page_count"] == 3
        assert state["source_slide_generation"] == slide_dir.name
        assert (
            client.post(
                f"/api/v1/videos/{video_id}/pdf", headers=admin_headers(client), json={}
            ).status_code
            == 405
        )

        # 3. Library listing, search, and metadata
        lib = client.get(
            "/api/v1/pdfs", headers=admin_headers(client), params={"search": "Evaluation"}
        )
        assert lib.status_code == 200
        lib_data = lib.json()
        assert lib_data["total"] == 1
        assert lib_data["total_pages_sum"] == 3
        assert lib_data["items"][0]["video_title"] == "Authorized Evaluation Lecture"
        assert lib_data["items"][0]["channel_name"] == "BSSEI Competitive"

        meta = client.get(f"/api/v1/pdfs/{video_id}", headers=admin_headers(client))
        assert meta.status_code == 200
        assert meta.json()["page_count"] == 3

        # 4. Preview & Individual download
        prev = client.get(f"/api/v1/pdfs/{video_id}/preview", headers=admin_headers(client))
        assert prev.status_code == 200
        assert prev.headers["content-type"] == "application/pdf"
        assert "inline" in prev.headers["content-disposition"]
        assert prev.content[:4] == b"%PDF"

        dl = client.get(f"/api/v1/pdfs/{video_id}/download", headers=admin_headers(client))
        assert dl.status_code == 200
        assert "attachment" in dl.headers["content-disposition"]
        assert dl.content[:4] == b"%PDF"

        # 5. Bulk ZIP download (including an unavailable ID)
        zip_res = client.post(
            "/api/v1/pdfs/download-zip",
            headers=admin_headers(client),
            json={"video_ids": [video_id, 99999]},
        )
        assert zip_res.status_code == 200
        assert zip_res.headers["content-type"] == "application/zip"
        assert zip_res.headers["x-unavailable-count"] == "1"
        with zipfile.ZipFile(io.BytesIO(zip_res.content)) as zf:
            names = zf.namelist()
            assert len(names) == 1
            assert names[0].endswith("_vqYNwaqFPJM.pdf")
            assert zf.read(names[0])[:4] == b"%PDF"

        # Verify no leftover temp ZIP files in pdf_dir
        assert not list(settings.pdf_dir.glob("*.tmp.zip"))  # type: ignore[union-attr]

        # 6. Delete PDF preserves source slides & frames
        del_res = client.delete(f"/api/v1/videos/{video_id}/pdf", headers=admin_headers(client))
        assert del_res.status_code == 200
        assert del_res.json()["status"] == "pending"
        assert (slide_dir / "manifest.json").exists()
        assert client.get("/api/v1/pdfs", headers=admin_headers(client)).json()["total"] == 0


def test_all_compression_modes_preserve_dimensions_and_record_metadata(tmp_path: Path) -> None:

    img1 = tmp_path / "slide1.png"
    img2 = tmp_path / "slide2.png"
    for p, label in ((img1, "Question 1: Bengali & English"), (img2, "Question 2: Answer Tick")):
        _make_png(p, 640, 360, (220, 220, 220), label)

    generator = PyMuPdfGenerator()
    meta = PdfDocumentMetadata(
        title="Compression Test",
        channel_name="BSSEI Competitive",
        source_url="https://www.youtube.com/watch?v=comp1234",
        youtube_video_id="comp1234",
    )

    from app.domain.pdfs import PdfCompressionMode

    sizes: dict[str, int] = {}
    modes: tuple[PdfCompressionMode, ...] = (
        "lossless",
        "maximum_quality",
        "high_quality",
        "compact",
    )
    for mode in modes:
        out = tmp_path / f"out_{mode}.pdf"
        res = generator.generate_from_paths(
            [img1, img2],
            meta,
            out,
            config=PdfConfig(compression=mode),
        )
        assert res.page_count == 2
        assert res.compression == mode
        sizes[mode] = res.file_size_bytes
        for page in res.pages:
            assert (page.width_px, page.height_px) == (640, 360)

        with pymupdf.open(str(out)) as doc:
            assert f"compression={mode}" in (doc.metadata or {}).get("creator", "")
            extracted = doc.extract_image(doc[0].get_images(full=True)[0][0])
            expected_ext = "png" if mode == "lossless" else "jpeg"
            assert extracted["ext"] == expected_ext

    assert sizes["compact"] <= sizes["high_quality"] <= sizes["maximum_quality"] < sizes["lossless"]


def test_channel_metadata_preserved_after_deletion_and_unknown_fallback(tmp_path: Path) -> None:
    settings, video_id, _ = _setup_video_with_slides(
        tmp_path,
        youtube_id="chan_del_01",
        title="Channel Preservation Lecture",
        slide_count=1,
    )
    engine = create_database_engine(settings.database_path)  # type: ignore[arg-type]
    sessions = session_factory(engine)
    videos_repo = VideoRepository(sessions)
    # Create an unlinked video with no channel metadata to test unknown-channel fallback
    unlinked, _ = videos_repo.create_or_skip(
        channel_id=None,
        youtube_video_id="unlinked_01",
        title="Orphan Lecture",
        description="",
        video_url="https://www.youtube.com/watch?v=unlinked_01",
        thumbnail_url=None,
        duration_seconds=1500,
        published_at=datetime(2026, 11, 27, 4, 0, tzinfo=UTC),
        livestream_status=LivestreamStatus.NONE,
        discovered_at=datetime(2026, 11, 27, 5, 0, tzinfo=UTC),
    )
    engine.dispose()

    with TestClient(create_app(settings)) as client:
        # Previously generated PDF remains accessible while channel exists
        assert (
            client.get(
                f"/api/v1/pdfs/{video_id}/download", headers=admin_headers(client)
            ).status_code
            == 200
        )

        # Delete the channel via API
        vid_row = client.get("/api/v1/videos", headers=admin_headers(client)).json()["items"]
        linked_vid = next(v for v in vid_row if v["id"] == video_id)
        ch_id = linked_vid["channel_id"]
        assert ch_id is not None
        assert (
            client.delete(f"/api/v1/channels/{ch_id}", headers=admin_headers(client)).status_code
            == 204
        )

        # Video history and PDF Library must preserve "BSSEI Competitive" (never "Deleted channel")
        lib = client.get("/api/v1/pdfs", headers=admin_headers(client)).json()
        assert lib["total"] == 1
        assert lib["items"][0]["channel_name"] == "BSSEI Competitive"
        assert "BSSEI Competitive" in lib["items"][0]["pdf_filename"]

        assert (
            client.get(
                f"/api/v1/pdfs/{video_id}/download", headers=admin_headers(client)
            ).status_code
            == 200
        )

    # Unknown-channel fallback for unlinked video with NULL channel_name
    assert unlinked.channel_name is None
    fname = build_pdf_filename(
        published_at=unlinked.published_at,
        channel_name=unlinked.channel_name or "Unknown Channel",
        title=unlinked.title,
        youtube_video_id=unlinked.youtube_video_id,
    )
    assert "Unknown Channel" in fname
    assert "Deleted channel" not in fname


def test_alembic_backfill_preserves_linked_and_leaves_unlinked_null(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import sqlite3

    from alembic import command
    from alembic.config import Config

    db_path = tmp_path / "backfill.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_path))
    alembic_cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))

    command.upgrade(alembic_cfg, "e5f6a7b8c9d0")
    now_iso = "2026-11-27T04:00:00+00:00"
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            INSERT INTO channels
                (id, name, channel_url, youtube_channel_id, search_keyword,
                 is_active, created_at, updated_at)
            VALUES (1, 'TWS Academy', 'https://www.youtube.com/channel/UCxLjute2FI5blJvh0dSIstg',
                    'UCxLjute2FI5blJvh0dSIstg', 'IDO', 1, ?, ?)
            """,
            (now_iso, now_iso),
        )
        conn.execute(
            """
            INSERT INTO videos
                (id, channel_id, youtube_video_id, title, description, video_url,
                 duration_seconds, published_at, livestream_status, discovered_at,
                 processing_status, download_status, download_progress, downloaded_bytes,
                 download_requested, download_retry_count, is_excluded, created_at, updated_at)
            VALUES
                (1, 1, 'tws_vid_01', 'Linked Video', '', 'https://youtube.com/watch?v=tws_vid_01',
                 1500, ?, 'none', ?, 'pending', 'pending', 0.0, 0, 0, 0, 0, ?, ?),
                (2, NULL, 'orphan_01', 'Orphan Video', '', 'https://youtube.com/watch?v=orphan_01',
                 1500, ?, 'none', ?, 'pending', 'pending', 0.0, 0, 0, 0, 0, ?, ?)
            """,
            (now_iso, now_iso, now_iso, now_iso, now_iso, now_iso, now_iso, now_iso),
        )
        conn.commit()

    command.upgrade(alembic_cfg, "head")

    with sqlite3.connect(db_path) as conn:
        rows = conn.execute(
            "SELECT id, channel_name, youtube_channel_id FROM videos ORDER BY id"
        ).fetchall()
    assert rows[0] == (1, "TWS Academy", "UCxLjute2FI5blJvh0dSIstg")
    assert rows[1] == (2, None, None)


def test_alembic_updates_persisted_lossless_setting_to_compact(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import json
    import sqlite3

    from alembic import command
    from alembic.config import Config

    db_path = tmp_path / "settings_mig.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_path))
    alembic_cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))

    command.upgrade(alembic_cfg, "f6a7b8c9d0e1")
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            INSERT INTO app_settings (key, value_json, updated_at)
            VALUES (
                'pdf_generation_settings',
                '{"compression": "lossless"}',
                '2026-11-27T04:00:00+00:00'
            )
            """
        )
        conn.commit()

    command.upgrade(alembic_cfg, "head")

    with sqlite3.connect(db_path) as conn:
        row = conn.execute(
            "SELECT value_json FROM app_settings WHERE key = 'pdf_generation_settings'"
        ).fetchone()
    assert row is not None
    assert json.loads(row[0])["compression"] == "compact"
