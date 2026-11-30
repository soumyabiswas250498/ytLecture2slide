"""Native media inspection/extraction with bounded output and cancellable children."""

import json
import re
import subprocess
import tempfile
import threading
from collections.abc import Callable
from pathlib import Path

import pymupdf
from pydantic import BaseModel, ConfigDict, Field

from app.domain.capture import CaptureError
from app.domain.pdfs import COMPRESSION_JPEG_QUALITY


class VideoStream(BaseModel):
    model_config = ConfigDict(extra="ignore")
    codec_type: str
    width: int = Field(default=0, ge=0, le=7680)
    height: int = Field(default=0, ge=0, le=4320)


class VideoFormat(BaseModel):
    model_config = ConfigDict(extra="ignore")
    format_name: str
    duration: float = Field(gt=0, le=86400, allow_inf_nan=False)


class VideoProbe(BaseModel):
    model_config = ConfigDict(extra="ignore")
    streams: list[VideoStream]
    format: VideoFormat


class NativeVideo:
    def __init__(self, ffmpeg: str = "ffmpeg", ffprobe: str = "ffprobe") -> None:
        self.ffmpeg = ffmpeg
        self.ffprobe = ffprobe
        self.execution = threading.local()

    def run(self, arguments: list[str], check: Callable[[], None]) -> str:
        # Disk-backed output avoids PIPE deadlocks and unbounded resident buffers.
        with (
            tempfile.TemporaryFile() as output,
            subprocess.Popen(
                arguments,
                stdout=output,
                stderr=output,
                pass_fds=getattr(self.execution, "lock_fds", ()),
            ) as process,
        ):
            try:
                while True:
                    check()
                    try:
                        process.wait(timeout=0.1)
                        break
                    except subprocess.TimeoutExpired:
                        continue
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
            output.seek(0, 2)
            size = output.tell()
            output.seek(max(0, size - 131072))
            text = output.read().decode("utf-8", errors="replace")
            if process.returncode:
                raise CaptureError("Native media decoding failed; source video preserved")
            return text

    def validate(self, path: Path, check: Callable[[], None]) -> VideoProbe:
        probe = VideoProbe.model_validate(
            json.loads(
                self.run(
                    [
                        self.ffprobe,
                        "-v",
                        "error",
                        "-show_streams",
                        "-show_format",
                        "-of",
                        "json",
                        str(path),
                    ],
                    check,
                )
            )
        )
        if not set(probe.format.format_name.split(",")) & {"mov", "mp4", "webm", "matroska"}:
            raise CaptureError("Only MP4 or WebM containers are supported")
        # Matroska shares FFprobe's demuxer name with WebM; verify the EBML document type.
        with path.open("rb") as handle:
            header = handle.read(4096)
        if "mov" in probe.format.format_name and (
            header[4:8] != b"ftyp"
            or not any(
                brand in header[8:64]
                for brand in (
                    b"isom",
                    b"iso2",
                    b"iso5",
                    b"iso6",
                    b"mp41",
                    b"mp42",
                    b"avc1",
                    b"dash",
                )
            )
        ):
            raise CaptureError("Container is not MP4")
        if "matroska" in probe.format.format_name and b"webm" not in header:
            raise CaptureError("Container is not WebM")
        video = next((stream for stream in probe.streams if stream.codec_type == "video"), None)
        if video is None or not video.width or not video.height:
            raise CaptureError("Media has no usable video stream")
        decoded = self.run(
            [
                self.ffmpeg,
                "-nostdin",
                "-v",
                "error",
                "-xerror",
                "-err_detect",
                "explode",
                "-threads",
                "1",
                "-i",
                str(path),
                "-map",
                "0:v:0",
                "-an",
                "-progress",
                "pipe:1",
                "-f",
                "null",
                "-",
            ],
            check,
        )
        times = re.findall(r"out_time_us=(\d+)", decoded)
        if not times or int(times[-1]) / 1_000_000 < probe.format.duration - 1:
            raise CaptureError("Media decoding terminated before its declared duration")
        return probe

    def extract(self, path: Path, timestamp: int, output: Path, check: Callable[[], None]) -> float:
        raw = output.with_suffix(".png")
        try:
            return self._extract(path, timestamp, raw, output, check)
        finally:
            raw.unlink(missing_ok=True)

    def _extract(
        self, path: Path, timestamp: int, raw: Path, output: Path, check: Callable[[], None]
    ) -> float:
        result = self.run(
            [
                self.ffmpeg,
                "-nostdin",
                "-v",
                "info",
                "-xerror",
                "-ss",
                str(timestamp),
                "-copyts",
                "-noautorotate",
                "-threads",
                "1",
                "-i",
                str(path),
                "-map",
                "0:v:0",
                "-an",
                "-frames:v",
                "1",
                "-vf",
                "showinfo",
                "-compression_level",
                "1",
                "-threads",
                "1",
                "-y",
                str(raw),
            ],
            check,
        )
        times = re.findall(r"pts_time:([0-9.]+)", result)
        if not times or not raw.is_file():
            raise CaptureError("Scheduled screenshot is missing")
        actual = float(times[0])
        if actual < timestamp - 0.1 or actual > timestamp + 1:
            raise CaptureError("Extracted screenshot timestamp differs from schedule")
        # Encode once at the same exact JPEG quality as existing screenshot capture.
        pixmap = pymupdf.Pixmap(str(raw))
        output.write_bytes(
            pixmap.tobytes("jpeg", jpg_quality=COMPRESSION_JPEG_QUALITY["compact"] or 85)
        )
        return actual
