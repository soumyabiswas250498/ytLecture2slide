"""Offline regression coverage for conservative cleanup and probe lifecycle."""

import os
import threading
import time
from pathlib import Path

import pytest

from app.services.storage_cleanup import RetentionState, StorageCleanupService


@pytest.fixture
def cleanup(tmp_path: Path) -> StorageCleanupService:
    root = tmp_path / "frames"
    root.mkdir()
    return StorageCleanupService(
        root,
        state=lambda video_id: RetentionState(video_id=video_id),
        active=lambda _: False,
        media_lock=threading.RLock(),
    )


def generation(root: Path, *, video: int = 1, name: str = "a" * 32, age: int = 49) -> Path:
    directory = root / str(video) / name
    directory.mkdir(parents=True)
    frame = directory / "sample_000000001.png"
    frame.write_bytes(b"interrupted-png")
    old = time.time() - age * 3600
    os.utime(frame, (old, old))
    os.utime(directory, (old, old))
    return directory


def test_cleanup_dry_run_and_expired_files(cleanup: StorageCleanupService) -> None:
    directory = generation(cleanup._root)
    expected = (directory / "sample_000000001.png").stat().st_size
    preview = cleanup.cleanup(dry_run=True)
    assert (preview.generations, preview.files, preview.bytes, preview.errors) == (
        1,
        1,
        expected,
        0,
    )
    assert directory.exists()
    actual = cleanup.cleanup()
    assert (actual.generations, actual.files, actual.bytes, actual.errors) == (1, 1, expected, 0)
    assert not directory.exists()
    assert cleanup.cleanup().files == 0


@pytest.mark.parametrize(
    "protection", ["active", "requested", "extracting", "success", "referenced", "recent"]
)
def test_cleanup_preserves_protected_generations(
    cleanup: StorageCleanupService, protection: str
) -> None:
    directory = generation(cleanup._root, age=1 if protection == "recent" else 49)
    state = RetentionState(video_id=1)
    if protection == "active":
        cleanup._active = lambda _: True
    elif protection == "requested":
        state.requested = True
    elif protection == "extracting":
        state.status = "extracting"
    elif protection == "success":
        (directory / "manifest.json").write_text("even invalid publication is preserved")
        old = time.time() - 100 * 3600
        os.utime(directory / "manifest.json", (old, old))
        os.utime(directory, (old, old))
    elif protection == "referenced":
        state.frame_directory = str(directory)
    cleanup._state = lambda _: state
    assert cleanup.cleanup().generations == 0
    assert directory.exists()


def test_cleanup_preserves_recoverable_attempt_and_discards_older(
    cleanup: StorageCleanupService,
) -> None:
    older = generation(cleanup._root, name="b" * 32, age=100)
    newest = generation(cleanup._root, age=50)
    cleanup._state = lambda _: RetentionState(video_id=1, status="failed")
    result = cleanup.cleanup()
    assert result.generations == 1
    assert newest.exists() and not older.exists()


@pytest.mark.parametrize(
    "unsafe", ["video-link", "generation-link", "frame-link", "source", "nested", "traversal"]
)
def test_cleanup_never_follows_symlinks_or_deletes_source(
    cleanup: StorageCleanupService, tmp_path: Path, unsafe: str
) -> None:
    source = tmp_path / "source.mp4"
    source.write_bytes(b"retained source")
    directory = generation(cleanup._root)
    if unsafe == "video-link":
        (cleanup._root / "2").symlink_to(tmp_path, target_is_directory=True)
    elif unsafe == "generation-link":
        (directory.parent / ("c" * 32)).symlink_to(tmp_path, target_is_directory=True)
    elif unsafe == "frame-link":
        (directory / "frame_000000000.png").symlink_to(source)
    elif unsafe == "source":
        (directory / "original.mp4").write_bytes(source.read_bytes())
    elif unsafe == "nested":
        (directory / "unexpected").mkdir()
    else:
        (cleanup._root / "..malicious").mkdir()
        (cleanup._root / "..malicious" / "source.mp4").write_bytes(source.read_bytes())
    cleanup.cleanup(now=time.time() + 200 * 3600)
    assert source.read_bytes() == b"retained source"
    if unsafe in {"frame-link", "source", "nested"}:
        assert directory.exists()


def test_cleanup_root_symlink_is_rejected(cleanup: StorageCleanupService, tmp_path: Path) -> None:
    outside = tmp_path / "outside"
    outside.mkdir()
    directory = generation(outside)
    cleanup._root.rmdir()
    cleanup._root.symlink_to(outside, target_is_directory=True)
    assert cleanup.cleanup().errors == 1
    assert directory.exists()


def test_cleanup_serializes_with_processing_and_other_cleanup(
    cleanup: StorageCleanupService,
) -> None:
    directory = generation(cleanup._root)
    entered = threading.Event()
    done = threading.Event()

    def clean() -> None:
        entered.set()
        cleanup.cleanup()
        done.set()

    with cleanup._lock:
        worker = threading.Thread(target=clean)
        worker.start()
        assert entered.wait(1)
        assert not done.wait(0.1)
        cleanup._active = lambda _: True
    worker.join(timeout=2)
    assert done.is_set() and directory.exists()
    cleanup._active = lambda _: False
    workers = [threading.Thread(target=cleanup.cleanup) for _ in range(2)]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join(timeout=2)
        assert not worker.is_alive()
    assert not directory.exists()

    # Actual options passed to yt-dlp are asserted in test_downloader.


def test_cleanup_rejects_symlink_in_root_ancestors(tmp_path: Path) -> None:
    outside = tmp_path / "outside"
    directory = generation(outside / "frames")
    alias = tmp_path / "alias"
    alias.symlink_to(outside, target_is_directory=True)
    service = StorageCleanupService(
        alias / "frames",
        state=lambda v: RetentionState(video_id=v),
        active=lambda _: False,
        media_lock=threading.RLock(),
    )
    assert service.cleanup().errors == 1
    assert directory.exists()
