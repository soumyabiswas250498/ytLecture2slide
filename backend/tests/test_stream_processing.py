"""Synthetic native integration without network or browsers."""

import hashlib
import subprocess
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import cast
from unittest.mock import patch

import pymupdf
import pytest
from fastapi.testclient import TestClient
from test_capture_orchestration import ADMIN_AUTH
from test_stream_orchestration import controller, stream_client
from test_stream_upload import metadata, path, ready, transfer

from app.domain.capture import CaptureError
from app.domain.stream import StreamJob
from app.services.stream_processing import ProcessingInterrupted, StreamProcessingService

__all__ = ["stream_client"]


@pytest.fixture
def processor(stream_client: TestClient) -> Iterator[StreamProcessingService]:
    service: StreamProcessingService = stream_client.app.state.stream_processing_service  # type: ignore[attr-defined]
    service.shutdown()
    service.stop.clear()
    yield service
    service.stop.set()


@pytest.fixture(params=["mp4", "webm"])
def video(request: pytest.FixtureRequest, tmp_path: Path) -> Path:
    destination = tmp_path / f"synthetic.{request.param}"
    codec = "libx264" if request.param == "mp4" else "libvpx-vp9"
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=320x180:rate=2",
            "-t",
            "121",
            "-c:v",
            codec,
            "-threads",
            "1",
            "-y",
            str(destination),
        ],
        check=True,
    )
    return destination


def upload_video(client: TestClient, video: Path) -> StreamJob:
    auth, job = ready(client)
    data = video.read_bytes()
    response = client.put(
        path(job), headers=auth, params=metadata(job, data).model_dump(), content=data
    )
    assert response.status_code == 200, response.text
    return job


def test_native_pipeline_library_preview_regenerate_cleanup(
    stream_client: TestClient,
    processor: StreamProcessingService,
    video: Path,
) -> None:
    job = upload_video(stream_client, video)
    processor.process(job.id)
    result = controller(stream_client).get(job.id)
    assert result.status == "completed", result.failure_reason
    assert result.timestamps == result.captured == [0, 60, 120]
    assert result.processing.validation == "valid"
    assert result.processing.pdf_percent == result.processing.extraction_percent == 100
    assert result.video_cleaned
    events = processor.repository.events(job.id, 0, 200).items
    messages = [event.message for event in events]
    assert "Upload completed; durable receipt verified" in messages
    assert "Media validation: valid" in messages
    assert "Screenshot extraction completed: 3 frames" in messages
    assert "PDF generated and validated" in messages
    assert messages[-1] == "Temporary source video cleaned after verified PDF"
    assert not (transfer(stream_client).root / f"{job.id}.video").exists()
    assert (
        transfer(stream_client).receipt(job.id).sha256
        == hashlib.sha256(video.read_bytes()).hexdigest()
    )
    with processor.repository.stream_transaction() as tx:
        frames = tx.frames(job.id)
    assert [f.actual_time for f in frames] == [0, 60, 120]
    assert all((f.width, f.height) == (320, 180) for f in frames)
    with pymupdf.open(processor.capture.pdf_path(None, job.id)) as document:
        assert len(document) == 3
    library = stream_client.get("/api/v1/pdfs", headers=ADMIN_AUTH).json()
    assert any(item["capture_job_id"] == job.id for item in library["items"])
    assert processor.capture.screenshot_page(job.id, 1, 20).total == 3
    assert processor.capture.screenshot_bytes(job.id, 60).startswith(b"\xff\xd8")
    processor.capture.generate_pdf(None, job.id)
    processor.process(job.id)
    assert controller(stream_client).get(job.id).status == "completed"
    processor.process(job.id)


def test_missing_frame_restart_and_retry_retains_video(
    stream_client: TestClient,
    processor: StreamProcessingService,
    video: Path,
) -> None:
    job = upload_video(stream_client, video)
    original = processor.native.extract
    count = 0

    def interrupt(*args: object, **kwargs: object) -> float:
        nonlocal count
        count += 1
        if count == 3:
            raise ProcessingInterrupted()
        return original(*args, **kwargs)  # type: ignore[arg-type]

    with patch.object(processor.native, "extract", side_effect=interrupt):
        processor.process(job.id)
    root = processor.capture._job_dir(job.id)
    identity = (root / "0.jpg").stat().st_mtime_ns
    (root / "60.jpg").unlink()
    with patch.object(processor.native, "extract", side_effect=CaptureError("disk failure")):
        processor.process(job.id)
    assert controller(stream_client).get(job.id).status == "failed"
    assert (transfer(stream_client).root / f"{job.id}.video").exists()
    controller(stream_client).control([job.id], "retry")
    with processor.repository.stream_transaction() as tx:
        current = tx.stream_job(job.id)
        current.next_retry_at = 0
        tx.save_stream(current)
    restarted = StreamProcessingService(transfer(stream_client), processor.capture)
    with patch.object(restarted.native, "extract", wraps=restarted.native.extract) as extraction:
        restarted.process(job.id)
        assert [c.args[1] for c in extraction.call_args_list] == [60, 120]
    assert (root / "0.jpg").stat().st_mtime_ns == identity
    assert controller(stream_client).get(job.id).status == "completed"


def test_truncated_media_preserved(
    stream_client: TestClient,
    processor: StreamProcessingService,
    video: Path,
) -> None:
    video.write_bytes(video.read_bytes()[:5000])
    job = upload_video(stream_client, video)
    processor.process(job.id)
    result = controller(stream_client).get(job.id)
    assert result.status == "failed"
    assert result.processing.validation == "failed"
    assert (transfer(stream_client).root / f"{job.id}.video").exists()


def test_pause_cancel_and_exclusive_executor(
    stream_client: TestClient,
    processor: StreamProcessingService,
    video: Path,
) -> None:
    job = upload_video(stream_client, video)

    def pause(*args: object, **kwargs: object) -> object:
        with ThreadPoolExecutor(max_workers=1) as pool:
            pool.submit(processor.process, job.id).result(timeout=5)
        controller(stream_client).control([job.id], "pause")
        processor._check(job.id)
        raise AssertionError("Pause must interrupt")

    with patch.object(processor.native, "validate", side_effect=pause) as validation:
        processor.process(job.id)
        assert validation.call_count == 1
    assert controller(stream_client).get(job.id).status == "paused"
    controller(stream_client).control([job.id], "resume")
    controller(stream_client).control([job.id], "cancel")
    processor.process(job.id)
    assert controller(stream_client).get(job.id).status == "cancelled"
    assert (transfer(stream_client).root / f"{job.id}.video").exists()


def test_pdf_failure_retry_reuses_frames_and_cleanup_recovers(
    stream_client: TestClient,
    processor: StreamProcessingService,
    video: Path,
) -> None:
    from app.domain.pdfs import PdfError
    from app.infrastructure.pdf_generator import PyMuPdfGenerator

    job = upload_video(stream_client, video)
    with patch.object(PyMuPdfGenerator, "generate", side_effect=PdfError("storage failed")):
        processor.process(job.id)
    assert controller(stream_client).get(job.id).status == "failed"
    assert (transfer(stream_client).root / f"{job.id}.video").exists()
    controller(stream_client).control([job.id], "retry")
    with processor.repository.stream_transaction() as tx:
        current = tx.stream_job(job.id)
        current.next_retry_at = 0
        tx.save_stream(current)
    with (
        patch.object(processor.native, "extract", wraps=processor.native.extract) as extraction,
        patch.object(processor, "_cleanup", side_effect=OSError("restart before cleanup")),
    ):
        processor.process(job.id)
        extraction.assert_not_called()
    result = controller(stream_client).get(job.id)
    assert result.status == "completed" and not result.video_cleaned
    assert (transfer(stream_client).root / f"{job.id}.video").exists()
    restarted = StreamProcessingService(transfer(stream_client), processor.capture)
    restarted.process(job.id)
    assert controller(stream_client).get(job.id).video_cleaned


def test_sha_integrity_rejected(
    stream_client: TestClient,
    processor: StreamProcessingService,
    video: Path,
) -> None:
    job = upload_video(stream_client, video)
    media = transfer(stream_client).root / f"{job.id}.video"
    with media.open("r+b") as handle:
        handle.write(b"tampered")
    processor.process(job.id)
    assert controller(stream_client).get(job.id).status == "failed"
    assert media.exists()


def test_real_child_terminated_on_pause(processor: StreamProcessingService) -> None:
    import time

    original = subprocess.Popen
    children: list[subprocess.Popen[bytes]] = []

    def launch(*args: object, **kwargs: object) -> subprocess.Popen[bytes]:
        child = cast(subprocess.Popen[bytes], original(*args, **kwargs))  # type: ignore[call-overload]
        children.append(child)
        return child

    started = time.monotonic()

    def check() -> None:
        if time.monotonic() - started > 0.3:
            raise ProcessingInterrupted()

    with (
        patch("app.infrastructure.native_video.subprocess.Popen", side_effect=launch),
        pytest.raises(ProcessingInterrupted),
    ):
        processor.native.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-re",
                "-f",
                "lavfi",
                "-i",
                "color=size=32x32",
                "-t",
                "30",
                "-f",
                "null",
                "-",
            ],
            check,
        )
    assert len(children) == 1
    assert children[0].poll() is not None
    assert time.monotonic() - started < 5


def test_automatic_processing_capacity_is_independent(
    stream_client: TestClient,
    processor: StreamProcessingService,
    video: Path,
) -> None:
    import threading
    import time

    first = upload_video(stream_client, video)
    auth, second = ready(stream_client, 1)
    data = video.read_bytes()
    assert (
        stream_client.put(
            path(second), headers=auth, params=metadata(second, data).model_dump(), content=data
        ).status_code
        == 200
    )
    processor.settings.capture_concurrent_limit = 4
    entered = threading.Event()
    release = threading.Event()
    original = processor.native.validate
    calls = 0

    def blocked(*args: object, **kwargs: object) -> object:
        nonlocal calls
        calls += 1
        entered.set()
        assert release.wait(10)
        return original(*args, **kwargs)  # type: ignore[arg-type]

    with patch.object(processor.native, "validate", side_effect=blocked):
        processor.start()
        try:
            assert entered.wait(5)
            assert calls == 1
            assert controller(stream_client).get(second.id).status == "uploaded"
            release.set()
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline:
                if all(
                    controller(stream_client).get(j.id).status == "completed"
                    for j in (first, second)
                ):
                    break
                time.sleep(0.05)
            assert all(
                controller(stream_client).get(j.id).status == "completed" for j in (first, second)
            )
        finally:
            release.set()
            processor.shutdown()


def test_corrupt_container_rejected_with_valid_receipt(
    stream_client: TestClient,
    processor: StreamProcessingService,
    tmp_path: Path,
) -> None:
    corrupt = tmp_path / "invalid.mp4"
    corrupt.write_bytes(b"invalid media with an accurately hashed upload receipt" * 100)
    job = upload_video(stream_client, corrupt)
    processor.process(job.id)
    result = controller(stream_client).get(job.id)
    assert result.status == "failed"
    assert result.processing.validation == "failed"
    assert (transfer(stream_client).root / f"{job.id}.video").exists()
