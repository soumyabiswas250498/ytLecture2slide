"""Isolated restart and sustained operation regressions; no external acquisition."""

import time
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from test_stream_orchestration import controller, stream_client
from test_stream_processing import processor, upload_video, video

from app.services.stream_processing import ProcessingInterrupted, StreamProcessingService

__all__ = ["stream_client", "processor", "video"]


def test_resume_benchmark(
    stream_client: TestClient, processor: StreamProcessingService, video: Path
) -> None:
    job = upload_video(stream_client, video)
    original = processor.native.extract
    validation = processor.native.validate
    started = time.perf_counter()
    for target in (60, 120):

        def interrupted(
            path: Path, timestamp: int, output: Path, check: object, target: int = target
        ) -> float:
            if timestamp == target:
                raise ProcessingInterrupted()
            return original(path, timestamp, output, check)  # type: ignore[arg-type]

        with patch.object(processor.native, "extract", side_effect=interrupted):
            processor.process(job.id)
    with patch.object(processor.native, "validate", wraps=validation) as validate:
        resumed = time.perf_counter()
        processor.process(job.id)
        elapsed = time.perf_counter() - resumed
    assert controller(stream_client).get(job.id).status == "completed"
    assert validate.call_count == 0
    print(
        f"RECOVERY {video.suffix}: final_resume={elapsed:.4f}s "
        f"total={time.perf_counter() - started:.4f}s validation_calls={validate.call_count}"
    )


@pytest.mark.parametrize("stage", ["validating", "extracting", "generating_pdf", "cleanup"])
def test_fresh_executor_recovers_each_stage(
    stream_client: TestClient, processor: StreamProcessingService, video: Path, stage: str
) -> None:
    from app.infrastructure.pdf_generator import PyMuPdfGenerator

    job = upload_video(stream_client, video)
    target: object
    if stage == "validating":
        target, method = processor.native, "validate"
    elif stage == "extracting":
        target, method = processor.native, "extract"
    elif stage == "generating_pdf":
        target, method = PyMuPdfGenerator, "generate"
    else:
        target, method = processor, "_cleanup"
    with patch.object(target, method, side_effect=ProcessingInterrupted):
        processor.process(job.id)
    assert (processor.transfer.root / f"{job.id}.video").exists()
    recovered = StreamProcessingService(processor.transfer, processor.capture)
    recovered.process(job.id)
    result = controller(stream_client).get(job.id)
    assert result.status == "completed", result.failure_reason
    assert result.video_cleaned
    root = processor.capture._job_dir(job.id)
    assert len(list(root.glob("*.jpg"))) == len(result.timestamps) == 3
    assert len(list(root.glob("*.pdf"))) == 1
    assert not list(root.glob("*.pending.*"))
    with processor.repository.stream_transaction() as tx:
        assert len(tx.frames(job.id)) == 3


def test_cleanup_after_unlink_and_downtime_timeout(
    stream_client: TestClient, processor: StreamProcessingService, video: Path
) -> None:
    job = upload_video(stream_client, video)
    with processor.repository.stream_transaction() as tx:
        current = tx.stream_job(job.id)
        current.status = "validating"
        current.processing.stage_started_at = 1
        tx.save_stream(current)

    def crash_after_unlink(current: object) -> None:
        (processor.transfer.root / f"{job.id}.video").unlink()
        raise ProcessingInterrupted()

    with patch.object(processor, "_cleanup", side_effect=crash_after_unlink):
        processor.process(job.id)
    current = controller(stream_client).get(job.id)
    assert current.status == "completed" and not current.video_cleaned
    recovered = StreamProcessingService(processor.transfer, processor.capture)
    recovered.process(job.id)
    assert controller(stream_client).get(job.id).video_cleaned
