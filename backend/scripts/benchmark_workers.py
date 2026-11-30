"""HTTP fixture benchmark: four simulated workers, never Chrome or YouTube."""

import argparse
import hashlib
import json
import resource
import statistics
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import pymupdf
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import event, text

from app.core.config import Settings
from app.infrastructure.database import Base, create_database_engine
from app.main import create_app

API = "/api/v1/capture"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", action="store_true")
    args = parser.parse_args()
    results: dict[str, object] = {"baseline": args.baseline}
    with tempfile.TemporaryDirectory(prefix="worker-benchmark-") as directory:
        root = Path(directory)
        database = root / "database" / "app.db"
        database.parent.mkdir()
        engine = create_database_engine(database)
        Base.metadata.create_all(engine)
        engine.dispose()
        admin = "benchmark-only-admin-secret-32-characters"
        config = Settings(
            _env_file=None,
            app_env="test",
            storage_dir=root,
            capture_enabled=True,
            capture_admin_token=SecretStr(admin),
            capture_concurrent_limit=4,
            capture_lease_timeout_seconds=600,
            capture_min_free_disk_mb=0,
        )
        application = create_app(config)
        with TestClient(application) as client:
            capture = application.state.capture_service
            owner, token = str(uuid4()), str(uuid4())
            with capture.repository.transaction() as tx:
                tx.register(owner, capture.token_hash(token))
            auth = {"Authorization": f"Bearer {token}"}
            admin_auth = {"Authorization": f"Bearer {admin}"}
            pix = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 854, 480), False)
            pix.set_rect(pix.irect, (20, 40, 80))
            jpeg = bytes(pix.tobytes("jpeg", jpg_quality=85))
            for index in range(4):
                response = client.post(
                    f"{API}/jobs",
                    headers=admin_auth,
                    json={
                        "videos": [
                            {
                                "youtube_video_id": f"bench{index:06d}",
                                "title": f"Benchmark {index}",
                                "duration": 6000,
                            }
                        ]
                    },
                )
                assert response.status_code == 200, response.text
                assert (
                    client.post(
                        f"{API}/workers/register", headers=auth, json={"worker_id": f"w{index}"}
                    ).status_code
                    == 200
                )
            assignments = [
                client.post(f"{API}/workers/w{i}/claim", headers=auth).json() for i in range(4)
            ]
            stop = threading.Event()
            heartbeat_latencies: list[float] = []

            def heartbeats() -> None:
                while not stop.is_set():
                    for index in range(4):
                        started = time.perf_counter()
                        response = client.post(
                            f"{API}/workers/w{index}/heartbeat", headers=auth, json={}
                        )
                        assert response.status_code == 200, response.text
                        heartbeat_latencies.append(time.perf_counter() - started)
                    stop.wait(0.01)

            def upload(index: int) -> None:
                assignment = assignments[index]
                job_id = assignment["job"]["id"]
                for timestamp in assignment["job"]["timestamps"]:
                    response = client.put(
                        f"{API}/workers/w{index}/jobs/{job_id}/screenshots",
                        headers={**auth, "Content-Type": "image/jpeg"},
                        content=jpeg,
                        params={
                            "timestamp": timestamp,
                            "actual_time": timestamp,
                            "width": 854,
                            "height": 480,
                            "seek_ms": 1,
                            "capture_ms": 1,
                            "assignment_generation": assignment["assignment_generation"],
                        },
                    )
                    assert response.status_code == 200, response.text

            started = time.perf_counter()
            with ThreadPoolExecutor(max_workers=5) as workers:
                heartbeat_future = workers.submit(heartbeats)
                try:
                    futures = [workers.submit(upload, i) for i in range(4)]
                    for future in futures:
                        future.result()
                finally:
                    stop.set()
                    heartbeat_future.result()
            results["four_workers_400_uploads_seconds"] = time.perf_counter() - started
            results["upload_payload_bytes"] = 400 * len(jpeg)
            results["heartbeats"] = {
                "count": len(heartbeat_latencies),
                "mean_ms": statistics.mean(heartbeat_latencies) * 1000,
                "max_ms": max(heartbeat_latencies) * 1000,
            }
            assignment = assignments[0]
            job_id = assignment["job"]["id"]
            capture._frame_path(job_id, 60).write_bytes(b"damaged")
            started = time.perf_counter()
            instruction = capture.get_instructions(
                owner, "w0", job_id, assignment["assignment_generation"]
            )
            assert instruction.missing_timestamps == [60]
            results["missing_frame_detection_ms"] = (time.perf_counter() - started) * 1000
            capture._frame_path(job_id, 60).write_bytes(jpeg)
            for index, assignment in enumerate(assignments):
                response = client.post(
                    f"{API}/workers/w{index}/jobs/{assignment['job']['id']}/complete",
                    headers=auth,
                    params={"assignment_generation": assignment["assignment_generation"]},
                )
                assert response.status_code == 200, response.text
            deadline = time.monotonic() + 30
            while any(capture.get(None, a["job"]["id"]).status != "completed" for a in assignments):
                assert time.monotonic() < deadline
                time.sleep(0.01)
            statements: list[str] = []

            def count_statement(
                _conn: object,
                _cursor: object,
                statement: str,
                _params: object,
                _context: object,
                _many: bool,
            ) -> None:
                statements.append(statement)

            event.listen(application.state.engine, "before_cursor_execute", count_statement)
            for route in ("capture/dashboard", "capture/dashboard/jobs", "pdfs"):
                samples = []
                statements.clear()
                for _ in range(30):
                    started = time.perf_counter()
                    response = client.get(f"/api/v1/{route}", headers=admin_auth)
                    assert response.status_code == 200, response.text
                    samples.append(time.perf_counter() - started)
                results[route] = {
                    "mean_ms": statistics.mean(samples) * 1000,
                    "p95_ms": sorted(samples)[28] * 1000,
                    "sql_statements_per_request": len(statements) / 30,
                }
            event.remove(application.state.engine, "before_cursor_execute", count_statement)
            with application.state.engine.connect() as connection:
                results["queue_plan"] = [
                    str(row)
                    for row in connection.execute(
                        text(
                            "EXPLAIN QUERY PLAN SELECT id FROM capture_jobs "
                            "WHERE status='queued' ORDER BY created_at"
                        )
                    )
                ]
                results["journal_mode"] = connection.scalar(text("PRAGMA journal_mode"))
            if not args.baseline:
                from app.services.capture_storage import CaptureStorageService, RetentionPolicy

                storage = CaptureStorageService(capture)
                storage.save_policy(RetentionPolicy(retention_days=0))
                started = time.perf_counter()
                dry = storage.inspect()
                results["cleanup_dry_run_seconds"] = time.perf_counter() - started
                started = time.perf_counter()
                cleaned = storage.inspect(dry_run=False)
                results["cleanup_400_seconds"] = time.perf_counter() - started
                assert (
                    cleaned.cleaned_files == 400 and cleaned.cleaned_bytes == dry.reclaimable_bytes
                )
                results["reclaimed_bytes"] = cleaned.cleaned_bytes
                recovered = capture.screenshot_bytes(job_id, 60)
                assert hashlib.sha256(recovered).digest() == hashlib.sha256(jpeg).digest()
                results["archive_preview_exact"] = True
            results["process_peak_rss_bytes"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
