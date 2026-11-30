"""Bounded JPEG validation and atomic publication without re-encoding."""

import hashlib
import os
import tempfile
from functools import lru_cache
from pathlib import Path

import pymupdf

from app.domain.capture import SUPPORTED_CAPTURE_HEIGHTS, CaptureError


def jpeg_dimensions(data: bytes, max_pixels: int) -> tuple[int, int]:
    if not data.startswith(b"\xff\xd8") or not data.endswith(b"\xff\xd9"):
        raise CaptureError("A complete JPEG screenshot is required", 422)
    offset = 2
    while offset + 4 <= len(data):
        if data[offset] != 255:
            break
        marker = data[offset + 1]
        offset += 2
        if marker == 255:
            offset -= 1
            continue
        length = int.from_bytes(data[offset : offset + 2], "big")
        if length < 2 or offset + length > len(data):
            break
        if marker in (0xC0, 0xC1, 0xC2) and length >= 8:
            height = int.from_bytes(data[offset + 3 : offset + 5], "big")
            width = int.from_bytes(data[offset + 5 : offset + 7], "big")
            if width < 1 or height < 1 or width * height > max_pixels:
                raise CaptureError("JPEG dimensions exceed the configured pixel limit", 422)
            try:
                pixmap = pymupdf.Pixmap(data)
            except (RuntimeError, ValueError) as exc:
                raise CaptureError("JPEG could not be decoded", 422) from exc
            if (pixmap.width, pixmap.height) != (width, height):
                raise CaptureError("JPEG dimensions are inconsistent", 422)
            return width, height
        if marker == 0xDA:
            break
        offset += length
    raise CaptureError("Invalid or unsupported JPEG header", 422)


def validate_supported_resolution(width: int, height: int) -> None:
    if height not in SUPPORTED_CAPTURE_HEIGHTS or width < height:
        raise CaptureError(
            "Screenshot resolution must be native 360p, 480p, or 720p landscape", 422
        )


@lru_cache(maxsize=4096)
def _verify_unchanged_jpeg(
    path: Path, expected_sha256: str, identity: tuple[int, int, int, int, int]
) -> bool:
    data = path.read_bytes()
    return (
        hashlib.sha256(data).hexdigest() == expected_sha256
        and data.startswith(b"\xff\xd8")
        and data.endswith(b"\xff\xd9")
    )


def verify_jpeg_file(path: Path, expected_sha256: str) -> bool:
    """Rehash changed files only; cache keys include inode, size and nanosecond times."""
    if path.is_symlink() or not path.is_file():
        return False
    stat = path.stat()
    identity = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
    return _verify_unchanged_jpeg(path, expected_sha256, identity)


def durable_replace(source: Path, destination: Path) -> None:
    """Flush file content and its directory entry before committing database metadata."""
    with source.open("rb") as handle:
        os.fsync(handle.fileno())
    source.replace(destination)
    descriptor = os.open(destination.parent, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def publish_bytes(destination: Path, data: bytes) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        durable_replace(temporary, destination)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
