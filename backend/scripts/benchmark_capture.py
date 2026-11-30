"""Isolated synthetic disk/PDF benchmark; never touches application storage."""

import argparse
import hashlib
import json
import random
import resource
import subprocess
import tempfile
import time
import types
from pathlib import Path
from uuid import uuid4

import pymupdf

from app.domain.capture import CaptureFrame, CaptureJob, CaptureRequest
from app.domain.pdfs import PdfConfig, PdfDocumentMetadata
from app.infrastructure.pdf_generator import PyMuPdfGenerator
from app.services.capture_recovery import inspect_job_frames


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", action="store_true", help="Use HEAD implementations")
    parser.add_argument("--textured", action="store_true", help="Distinct high-entropy JPEGs")
    args = parser.parse_args()
    generator = PyMuPdfGenerator()
    if args.baseline:
        import app.services.capture_recovery as recovery

        for name in ("capture_images", "pdf_generator"):
            module = types.ModuleType(f"baseline_{name}")
            source = subprocess.check_output(
                ["git", "show", f"HEAD:backend/app/infrastructure/{name}.py"], text=True
            )
            exec(compile(source, f"HEAD:{name}", "exec"), module.__dict__)
            if name == "capture_images":
                recovery.verify_jpeg_file = module.verify_jpeg_file  # type: ignore[attr-defined]
            else:
                generator = module.PyMuPdfGenerator()
    results: dict[str, object] = {"baseline": args.baseline, "textured": args.textured}
    with tempfile.TemporaryDirectory(prefix="capture-benchmark-") as directory:
        root = Path(directory)
        frames = []
        pix = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 854, 480), False)
        pix.set_rect(pix.irect, (20, 40, 80))
        if args.textured:
            pix = pymupdf.Pixmap(
                pymupdf.csRGB, 854, 480, random.Random(82).randbytes(854 * 480 * 3), False
            )
        original = bytes(pix.tobytes("jpeg", jpg_quality=85))
        for timestamp in range(500):
            if args.textured:
                x, y = (timestamp % 50) * 16, (timestamp // 50) * 16
                pix.set_rect(pymupdf.IRect(x, y, x + 16, y + 16), (20, 40, 80))
                data = bytes(pix.tobytes("jpeg", jpg_quality=85))
            else:
                comment = str(timestamp).encode()
                data = (
                    original[:2]
                    + b"\xff\xfe"
                    + (len(comment) + 2).to_bytes(2, "big")
                    + comment
                    + original[2:]
                )
            (root / f"{timestamp}.jpg").write_bytes(data)
            frames.append(
                CaptureFrame(
                    timestamp=timestamp,
                    actual_time=timestamp,
                    width=854,
                    height=480,
                    seek_ms=0,
                    capture_ms=0,
                    sha256=hashlib.sha256(data).hexdigest(),
                    size=len(data),
                )
            )
        job = CaptureJob(
            id=str(uuid4()),
            request=CaptureRequest(
                request_id=uuid4(),
                video_id="bench000001",
                title="Synthetic fixture",
                duration=500,
                authorized=True,
                interval_seconds=1,
            ),
            timestamps=list(range(500)),
            created_at=time.time(),
            updated_at=time.time(),
        )
        started = time.perf_counter()
        for _ in range(100):
            assert not inspect_job_frames(job, frames, root).missing_timestamps
        results["inspect_500_frames_100_polls_seconds"] = time.perf_counter() - started
        for count in (300, 500):
            started = time.perf_counter()
            result = generator.generate_from_paths(
                [root / f"{i}.jpg" for i in range(count)],
                PdfDocumentMetadata(title="Synthetic benchmark"),
                root / f"{count}.pdf",
                config=PdfConfig(min_free_disk_mb=0),
            )
            results[f"pdf_{count}"] = {
                "seconds": time.perf_counter() - started,
                "bytes": result.file_size_bytes,
                "pages": result.page_count,
            }
        results["process_peak_rss_bytes"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        results["platform"] = "macOS (ru_maxrss bytes); synthetic native 480p JPEG85"
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
