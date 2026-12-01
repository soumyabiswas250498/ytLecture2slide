"""Offline target-image smoke: synthetic video through native validation, extraction and PDF."""

import hashlib
import os
import sqlite3
import subprocess
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf

from app.domain.pdfs import PdfConfig, PdfDocumentMetadata, PdfImageInput
from app.infrastructure.deployment_backup import backup, restore
from app.infrastructure.native_video import NativeVideo
from app.infrastructure.pdf_generator import PyMuPdfGenerator


def main() -> None:
    assert os.getuid() != 0
    with TemporaryDirectory(prefix="native-runtime-") as temporary:
        root = Path(temporary)
        video, frame, pdf = root / "source.mp4", root / "frame.jpg", root / "output.pdf"
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=320x180:rate=4",
                "-t",
                "2",
                "-c:v",
                "libx264",
                "-threads",
                "1",
                str(video),
            ],
            check=True,
            timeout=30,
        )
        native = NativeVideo()
        probe = native.validate(video, lambda: None)
        assert probe.format.duration == 2
        timestamp = native.extract(video, 0, frame, lambda: None)
        result = PyMuPdfGenerator().generate(
            [PdfImageInput(image_path=frame, timestamp_seconds=timestamp)],
            PdfDocumentMetadata(title="Synthetic deployment verification"),
            pdf,
            config=PdfConfig(min_free_disk_mb=0, compression="lossless"),
        )
        assert result.page_count == 1 and result.file_size_bytes > 0
        with pymupdf.open(pdf) as document:
            assert len(document) == 1 and document[0].get_images()
        assert video.exists()
        storage = root / "data"
        (storage / "database").mkdir(parents=True)
        database = storage / "database/app.db"
        with closing(sqlite3.connect(database)) as connection:
            connection.execute("CREATE TABLE probe(value TEXT)")
            connection.execute("INSERT INTO probe VALUES ('retained')")
            connection.commit()
        retained = storage / "synthetic.pdf"
        retained.write_bytes(pdf.read_bytes())
        config = root / "synthetic.env"
        config.write_text("SYNTHETIC=true\n")
        backup(storage, root / "bundle", [config], offline=True)
        restore(root / "bundle", root / "recovery")
        assert (
            hashlib.sha256(retained.read_bytes()).digest()
            == hashlib.sha256((root / "recovery/data/synthetic.pdf").read_bytes()).digest()
        )
        with closing(sqlite3.connect(root / "recovery/data/database/app.db")) as connection:
            assert connection.execute("SELECT value FROM probe").fetchone() == ("retained",)
    print("Non-root native video-to-PDF and isolated backup/restore smoke passed")


if __name__ == "__main__":
    main()
