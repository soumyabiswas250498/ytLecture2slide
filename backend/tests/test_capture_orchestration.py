"""Phase 8.2B tests: backend-controlled capture orchestration, workers, leases, and recovery."""

from __future__ import annotations

import hashlib
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import pymupdf
import pytest
from auth_helpers import admin_headers
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.config import Settings
from app.domain.capture import (
    CAPTURE_INTERVAL,
    CaptureError,
    generate_schedule,
    validate_job_transition,
)
from app.domain.pdfs import PdfError
from app.domain.videos import LivestreamStatus
from app.main import create_app
from app.repositories.videos import VideoRepository

API = "/api/v1/capture"
ADMIN_TOKEN = "test-only-admin-token-with-32-characters"
ADMIN_AUTH = {"Authorization": f"Bearer {ADMIN_TOKEN}"}


@pytest.fixture
def orch_client(migrated_client: TestClient) -> Iterator[TestClient]:
    settings = migrated_client.app.state.settings  # type: ignore[attr-defined]
    settings.capture_enabled = True
    settings.capture_admin_token = SecretStr(ADMIN_TOKEN)
    yield migrated_client


def _wait_for_pdf(client: TestClient, job_id: str, timeout: float = 5.0) -> dict[str, object]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        job = client.get(f"{API}/jobs/{job_id}", headers=ADMIN_AUTH).json()
        if job["status"] != "generating_pdf":
            return dict(job)
        time.sleep(0.02)
    raise AssertionError(f"Timed out waiting for PDF generation on job {job_id}")


def _register_installation(client: TestClient) -> dict[str, str]:
    secret = f"secret-{uuid4()}-{uuid4()}"
    created = client.post(
        f"{API}/pairing/requests",
        json={"installation_id": str(uuid4()), "secret": secret},
    )
    assert created.status_code == 200, created.text
    request_id = created.json()["request_id"]
    approved = client.post(
        f"{API}/admin/pairing/requests/{request_id}/approve",
        headers=ADMIN_AUTH,
    )
    assert approved.status_code == 200, approved.text
    polled = client.post(
        f"{API}/pairing/requests/{request_id}/poll",
        json={"secret": secret},
    )
    assert polled.status_code == 200, polled.text
    return {"Authorization": f"Bearer {polled.json()['token']}"}


def _register_worker(client: TestClient, auth: dict[str, str], worker_id: str) -> None:
    resp = client.post(f"{API}/workers/register", json={"worker_id": worker_id}, headers=auth)
    assert resp.status_code == 200, resp.text


def _make_jpeg(
    width: int = 1280, height: int = 720, color: tuple[int, int, int] = (20, 40, 80)
) -> bytes:
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, width, height), False)
    pixmap.set_rect(pixmap.irect, color)
    return bytes(pixmap.tobytes("jpeg", jpg_quality=85))


def _seed_video(client: TestClient, yt_id: str, title: str, duration: int = 185) -> int:
    ch_resp = client.post(
        "/api/v1/channels",
        headers=admin_headers(client),
        json={
            "name": "Test Channel",
            "channel_url": f"https://www.youtube.com/@test-{uuid4().hex[:6]}",
            "search_keyword": "IDO",
            "is_active": True,
        },
    )
    assert ch_resp.status_code == 201, ch_resp.text
    channel_id = ch_resp.json()["id"]
    sessions = client.app.state.sessions  # type: ignore[attr-defined]
    vid_repo = VideoRepository(sessions)
    entity, _ = vid_repo.create_or_skip(
        channel_id=channel_id,
        youtube_video_id=yt_id,
        title=title,
        description="Lecture",
        video_url=f"https://www.youtube.com/watch?v={yt_id}",
        thumbnail_url=None,
        duration_seconds=duration,
        published_at=datetime.now(UTC),
        livestream_status=LivestreamStatus.NONE,
        discovered_at=datetime.now(UTC),
    )
    return entity.id


def test_schedule_generation_and_state_transitions() -> None:
    assert generate_schedule(185, CAPTURE_INTERVAL) == [0, 60, 120, 180]
    assert generate_schedule(180, 60) == [0, 60, 120]
    assert generate_schedule(65, 30) == [0, 30, 60]
    for ts in generate_schedule(185, 60):
        assert 0 <= ts < 185

    validate_job_transition("queued", "assigned")
    validate_job_transition("assigned", "capturing")
    validate_job_transition("capturing", "generating_pdf")
    validate_job_transition("generating_pdf", "completed")
    with pytest.raises(CaptureError):
        validate_job_transition("cancelled", "queued")
    with pytest.raises(CaptureError):
        validate_job_transition("completed", "queued")


def test_bulk_job_creation_dedup_exclusion_and_existing_pdf(orch_client: TestClient) -> None:
    client = orch_client
    v1 = _seed_video(client, "vid00000001", "Physics Lecture 1", duration=185)
    v2 = _seed_video(client, "vid00000002", "Maths Lecture 2", duration=125)
    v3 = _seed_video(client, "vid00000003", "Recorded Demo Session", duration=125)

    # Exclude "Demo" keyword via exclusion service
    client.put(
        "/api/v1/settings/exclusion-keywords",
        headers=admin_headers(client),
        json={"keywords": ["demo"]},
    )

    resp = client.post(
        f"{API}/jobs",
        json={
            "videos": [
                {"video_db_id": v1},
                {"video_db_id": v2},
                {"video_db_id": v3},
                {"video_db_id": v1},  # duplicate in same request
                {"video_db_id": 999999},  # missing
            ]
        },
        headers=ADMIN_AUTH,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert len(body["created"]) == 2
    assert body["created"][0]["timestamps"] == [0, 60, 120, 180]
    assert body["created"][0]["status"] == "queued"
    assert len(body["skipped"]) == 3
    reasons = {item["reason"] for item in body["skipped"]}
    assert reasons == {"excluded_by_keyword", "duplicate_in_request", "video_not_found"}

    # Duplicate unfinished job prevented
    dup = client.post(f"{API}/jobs", json={"videos": [{"video_db_id": v1}]}, headers=ADMIN_AUTH)
    assert dup.json()["created"] == []
    assert dup.json()["skipped"][0]["reason"] == "duplicate_unfinished_job"

    # Complete v1 and generate PDF, then verify skip unless regenerate=True
    auth = _register_installation(client)
    _register_worker(client, auth, "w1")
    claim = client.post(f"{API}/workers/w1/claim", headers=auth).json()
    job_id = claim["job"]["id"]
    gen = claim["assignment_generation"]
    img = _make_jpeg()
    for ts in [0, 60, 120, 180]:
        up = client.put(
            f"{API}/workers/w1/jobs/{job_id}/screenshots",
            params={
                "timestamp": ts,
                "actual_time": float(ts),
                "width": 1280,
                "height": 720,
                "seek_ms": 10,
                "capture_ms": 5,
                "assignment_generation": gen,
            },
            headers={**auth, "Content-Type": "image/jpeg"},
            content=img,
        )
        assert up.status_code == 200, up.text

    comp = client.post(
        f"{API}/workers/w1/jobs/{job_id}/complete",
        params={"assignment_generation": gen},
        headers=auth,
    )
    assert comp.status_code == 200, comp.text
    completed_job = _wait_for_pdf(client, job_id)
    assert completed_job["status"] == "completed"
    assert isinstance(completed_job["pdf_size"], int) and completed_job["pdf_size"] > 0

    skip_pdf = client.post(
        f"{API}/jobs", json={"videos": [{"video_db_id": v1}]}, headers=ADMIN_AUTH
    )
    assert skip_pdf.json()["skipped"][0]["reason"] == "valid_completed_pdf_exists"

    regen = client.post(
        f"{API}/jobs",
        json={"videos": [{"video_db_id": v1}], "regenerate": True},
        headers=ADMIN_AUTH,
    )
    assert len(regen.json()["created"]) == 1


@pytest.mark.parametrize("height", [360, 480, 720])
def test_supported_resolutions_accepted_and_unsupported_rejected(
    orch_client: TestClient, height: int
) -> None:
    client = orch_client
    width = {360: 640, 480: 854, 720: 1280}[height]
    client.post(
        f"{API}/jobs",
        json={
            "videos": [{"youtube_video_id": f"res00000{height}", "title": "Res", "duration": 60}]
        },
        headers=ADMIN_AUTH,
    )
    auth = _register_installation(client)
    _register_worker(client, auth, "w-res")
    claim = client.post(f"{API}/workers/w-res/claim", headers=auth).json()
    job_id = claim["job"]["id"]
    gen = claim["assignment_generation"]

    ok = client.put(
        f"{API}/workers/w-res/jobs/{job_id}/screenshots",
        params={
            "timestamp": 0,
            "actual_time": 0.0,
            "width": width,
            "height": height,
            "seek_ms": 5,
            "capture_ms": 5,
            "assignment_generation": gen,
        },
        headers={**auth, "Content-Type": "image/jpeg"},
        content=_make_jpeg(width, height),
    )
    assert ok.status_code == 200, ok.text

    bad = client.put(
        f"{API}/workers/w-res/jobs/{job_id}/screenshots",
        params={
            "timestamp": 0,
            "actual_time": 0.0,
            "width": 426,
            "height": 240,
            "seek_ms": 5,
            "capture_ms": 5,
            "assignment_generation": gen,
        },
        headers={**auth, "Content-Type": "image/jpeg"},
        content=_make_jpeg(426, 240),
    )
    assert bad.status_code == 422


def test_atomic_concurrent_claims_and_worker_isolation(orch_client: TestClient) -> None:
    client = orch_client
    client.app.state.settings.capture_concurrent_limit = 4  # type: ignore[attr-defined]
    client.post(
        f"{API}/jobs",
        json={"videos": [{"youtube_video_id": "conc0000001", "title": "Race", "duration": 120}]},
        headers=ADMIN_AUTH,
    )
    auth = _register_installation(client)
    for wid in ["w1", "w2", "w3", "w4"]:
        _register_worker(client, auth, wid)

    service = client.app.state.capture_service  # type: ignore[attr-defined]
    owner = service.authenticate(auth["Authorization"].removeprefix("Bearer "))

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(
            pool.map(lambda wid: service.claim_job(owner, wid), ["w1", "w2", "w3", "w4"])
        )

    assigned = [r for r in results if r.assigned]
    assert len(assigned) == 1
    assert assigned[0].job is not None
    winner_id = assigned[0].job.assigned_worker_id
    job_id = assigned[0].job.id
    gen = assigned[0].assignment_generation
    loser_id = next(wid for wid in ["w1", "w2", "w3", "w4"] if wid != winner_id)

    # Loser cannot get instructions or upload to winner's job
    assert (
        client.get(
            f"{API}/workers/{loser_id}/jobs/{job_id}/instructions",
            params={"assignment_generation": gen},
            headers=auth,
        ).status_code
        == 409
    )
    assert (
        client.put(
            f"{API}/workers/{loser_id}/jobs/{job_id}/screenshots",
            params={
                "timestamp": 0,
                "actual_time": 0.0,
                "width": 1280,
                "height": 720,
                "seek_ms": 1,
                "capture_ms": 1,
                "assignment_generation": gen,
            },
            headers={**auth, "Content-Type": "image/jpeg"},
            content=_make_jpeg(),
        ).status_code
        == 409
    )


def test_lease_expiration_missing_frames_and_stale_worker_rejection(
    orch_client: TestClient,
) -> None:
    client = orch_client
    client.app.state.settings.capture_lease_timeout_seconds = 5  # type: ignore[attr-defined]
    client.post(
        f"{API}/jobs",
        json={"videos": [{"youtube_video_id": "lease000001", "title": "Lease", "duration": 245}]},
        headers=ADMIN_AUTH,
    )
    auth = _register_installation(client)
    _register_worker(client, auth, "w1")
    _register_worker(client, auth, "w2")

    now = 1_700_000_000.0
    with patch("app.services.capture.time.time", return_value=now):
        claim1 = client.post(f"{API}/workers/w1/claim", headers=auth).json()
        job_id = claim1["job"]["id"]
        gen1 = claim1["assignment_generation"]
        assert claim1["missing_timestamps"] == [0, 60, 120, 180, 240]

        # Upload 0, 60, 240 (leaving 120, 180 missing)
        img = _make_jpeg()
        for ts in [0, 60, 240]:
            assert (
                client.put(
                    f"{API}/workers/w1/jobs/{job_id}/screenshots",
                    params={
                        "timestamp": ts,
                        "actual_time": float(ts),
                        "width": 1280,
                        "height": 720,
                        "seek_ms": 1,
                        "capture_ms": 1,
                        "assignment_generation": gen1,
                    },
                    headers={**auth, "Content-Type": "image/jpeg"},
                    content=img,
                ).status_code
                == 200
            )

        # Heartbeat renews lease
        hb = client.post(
            f"{API}/workers/w1/heartbeat",
            json={"job_id": job_id, "assignment_generation": gen1, "status": "capturing"},
            headers=auth,
        )
        assert hb.status_code == 200

    # Advance past lease expiration (now + 10 > now + 5)
    with patch("app.services.capture.time.time", return_value=now + 10.0):
        # Stale worker upload rejected
        stale = client.put(
            f"{API}/workers/w1/jobs/{job_id}/screenshots",
            params={
                "timestamp": 120,
                "actual_time": 120.0,
                "width": 1280,
                "height": 720,
                "seek_ms": 1,
                "capture_ms": 1,
                "assignment_generation": gen1,
            },
            headers={**auth, "Content-Type": "image/jpeg"},
            content=img,
        )
        assert stale.status_code == 409

        # w2 claims the recovered job and gets ONLY missing timestamps [120, 180]
        claim2 = client.post(f"{API}/workers/w2/claim", headers=auth).json()
        assert claim2["assigned"] is True
        assert claim2["job"]["id"] == job_id
        assert claim2["assignment_generation"] == gen1 + 1
        assert claim2["missing_timestamps"] == [120, 180]

        instr = client.get(
            f"{API}/workers/w2/jobs/{job_id}/instructions",
            params={"assignment_generation": claim2["assignment_generation"]},
            headers=auth,
        ).json()
        assert instr["assigned_batch"] == [120, 180]
        assert instr["committed_count"] == 3


@pytest.mark.parametrize(
    ("reason", "status"),
    [
        ("auth_required", "awaiting_user_action"),
        ("security_verification", "awaiting_user_action"),
        ("video_unavailable", "failed"),
    ],
)
def test_startup_access_failures_are_not_automatically_retried(
    orch_client: TestClient, reason: str, status: str
) -> None:
    client = orch_client
    created = client.post(
        f"{API}/jobs",
        json={"videos": [{"youtube_video_id": "access00001", "title": "Access", "duration": 125}]},
        headers=ADMIN_AUTH,
    ).json()["created"][0]
    auth = _register_installation(client)
    _register_worker(client, auth, "w1")
    claim = client.post(f"{API}/workers/w1/claim", headers=auth).json()
    failure = client.post(
        f"{API}/workers/w1/jobs/{created['id']}/failures",
        json={"assignment_generation": claim["assignment_generation"], "reason": reason},
        headers=auth,
    )
    assert failure.status_code == 200
    assert failure.json()["status"] == status
    assert failure.json()["startup_next_retry_at"] is None
    assert not client.post(f"{API}/workers/w1/claim", headers=auth).json()["assigned"]


def test_startup_retries_are_durable_bounded_and_do_not_block_other_jobs(
    orch_client: TestClient,
) -> None:
    client = orch_client
    client.app.state.settings.capture_max_retries = 2  # type: ignore[attr-defined]
    client.app.state.settings.capture_retry_base_delay_seconds = 5.0  # type: ignore[attr-defined]
    response = client.post(
        f"{API}/jobs",
        json={
            "videos": [
                {"youtube_video_id": "startup0001", "title": "Startup", "duration": 125},
                {"youtube_video_id": "healthy0001", "title": "Healthy", "duration": 125},
            ]
        },
        headers=ADMIN_AUTH,
    )
    assert response.status_code == 200
    job_id = response.json()["created"][0]["id"]
    auth = _register_installation(client)
    _register_worker(client, auth, "w1")
    clock = [time.time()]
    with patch("app.services.capture.time.time", side_effect=lambda: clock[0]):
        for attempt, delay in [(1, 5), (2, 10), (3, None)]:
            claim = client.post(f"{API}/workers/w1/claim", headers=auth).json()
            assert claim["job"]["id"] == job_id
            failure = client.post(
                f"{API}/workers/w1/jobs/{job_id}/failures",
                json={
                    "assignment_generation": claim["assignment_generation"],
                    "reason": "buffering_timeout",
                },
                headers=auth,
            )
            assert failure.status_code == 200
            saved = client.get(f"{API}/jobs/{job_id}", headers=ADMIN_AUTH).json()
            assert saved["startup_failure_count"] == attempt
            if delay is None:
                assert saved["status"] == "failed"
                assert saved["startup_next_retry_at"] is None
                assert not client.post(f"{API}/workers/w1/claim", headers=auth).json()["assigned"]
                break
            assert saved["startup_next_retry_at"] == clock[0] + delay
            # Recreate application services against the same durable repository.
            service = client.app.state.capture_service  # type: ignore[attr-defined]
            from app.services.capture import CaptureService

            recreated = CaptureService(service.repository, service.settings, service.generator)
            try:
                recreated.recover_on_startup()
                with service.repository.transaction() as tx:
                    assert tx.job(None, job_id).startup_failure_count == attempt
            finally:
                recreated.shutdown()
            next_claim = client.post(f"{API}/workers/w1/claim", headers=auth).json()
            if attempt == 1:
                assert next_claim["job"]["request"]["video_id"] == "healthy0001"
                client.post(f"{API}/jobs/{next_claim['job']['id']}/cancel", headers=ADMIN_AUTH)
            else:
                assert not next_claim["assigned"]
            clock[0] += delay
        resumed = client.post(f"{API}/jobs/{job_id}/resume", headers=ADMIN_AUTH)
        assert resumed.status_code == 200
        assert resumed.json()["startup_failure_count"] == 0
        assert resumed.json()["startup_next_retry_at"] is None


def test_retry_scheduling_exhaustion_intervention_and_explicit_retry(
    orch_client: TestClient,
) -> None:
    client = orch_client
    client.app.state.settings.capture_max_retries = 3  # type: ignore[attr-defined]
    client.app.state.settings.capture_retry_base_delay_seconds = 5.0  # type: ignore[attr-defined]
    client.app.state.settings.capture_lease_timeout_seconds = 120  # type: ignore[attr-defined]
    client.post(
        f"{API}/jobs",
        json={"videos": [{"youtube_video_id": "retry000001", "title": "Retry", "duration": 125}]},
        headers=ADMIN_AUTH,
    )
    auth = _register_installation(client)
    _register_worker(client, auth, "w1")

    clock = [1_700_000_000.0]
    with patch("app.services.capture.time.time", side_effect=lambda: clock[0]):
        claim = client.post(f"{API}/workers/w1/claim", headers=auth).json()
        job_id = claim["job"]["id"]
        gen = claim["assignment_generation"]

        # Report transient failure on ts=60 -> schedules backoff, other timestamps still eligible
        f1 = client.post(
            f"{API}/workers/w1/jobs/{job_id}/failures",
            json={"assignment_generation": gen, "timestamp": 60, "reason": "stale_frame"},
            headers=auth,
        )
        assert f1.status_code == 200
        assert f1.json()["status"] == "retrying"
        instr = client.get(
            f"{API}/workers/w1/jobs/{job_id}/instructions",
            params={"assignment_generation": gen},
            headers=auth,
        ).json()
        assert 60 not in instr["assigned_batch"]
        assert 0 in instr["assigned_batch"]

        # Exhaust retries on ts=60 (attempts 2, 3, 4)
        for i in range(2, 5):
            clock[0] = 1_700_000_000.0 + i * 20
            client.post(
                f"{API}/workers/w1/heartbeat",
                json={"job_id": job_id, "assignment_generation": gen},
                headers=auth,
            )
            client.post(
                f"{API}/workers/w1/jobs/{job_id}/failures",
                json={"assignment_generation": gen, "timestamp": 60, "reason": "stale_frame"},
                headers=auth,
            )

        job_after = client.get(f"{API}/jobs/{job_id}", headers=ADMIN_AUTH).json()
        retry_60 = next(r for r in job_after["retry_states"] if r["timestamp"] == 60)
        assert retry_60["exhausted"] is True
        assert retry_60["attempt_count"] == 4

        # Explicit user retry resets ts=60
        retried = client.post(
            f"{API}/jobs/{job_id}/retry-frames",
            json={"timestamps": [60]},
            headers=ADMIN_AUTH,
        )
        assert retried.status_code == 200
        assert retried.json()["retry_states"] == []

        # Intervention-required failure transitions to awaiting_user_action and stops auto-retry
        clock[0] = 1_700_000_100.0
        client.post(
            f"{API}/workers/w1/heartbeat",
            json={"job_id": job_id, "assignment_generation": gen},
            headers=auth,
        )
        interv = client.post(
            f"{API}/workers/w1/jobs/{job_id}/failures",
            json={
                "assignment_generation": gen,
                "timestamp": 0,
                "reason": "security_verification",
                "message": "Solve challenge",
            },
            headers=auth,
        )
        assert interv.status_code == 200
        assert interv.json()["status"] == "awaiting_user_action"
        assert interv.json()["interventions"] == 1

    # Resume requires access_confirmed=True
    no_conf = client.post(f"{API}/jobs/{job_id}/resume", json={}, headers=ADMIN_AUTH)
    assert no_conf.status_code == 409
    resumed = client.post(
        f"{API}/jobs/{job_id}/resume", json={"access_confirmed": True}, headers=ADMIN_AUTH
    )
    assert resumed.status_code == 200
    assert resumed.json()["status"] == "queued"


def test_pause_cancel_corrupted_file_and_failed_pdf_recovery(
    orch_client: TestClient,
) -> None:
    client = orch_client
    client.post(
        f"{API}/jobs",
        json={"videos": [{"youtube_video_id": "pdfrec00001", "title": "PDF Rec", "duration": 65}]},
        headers=ADMIN_AUTH,
    )
    auth = _register_installation(client)
    _register_worker(client, auth, "w1")
    claim = client.post(f"{API}/workers/w1/claim", headers=auth).json()
    job_id = claim["job"]["id"]

    # Pause & Resume
    paused = client.post(f"{API}/jobs/{job_id}/pause", json={}, headers=ADMIN_AUTH)
    assert paused.json()["status"] == "paused"
    resumed = client.post(f"{API}/jobs/{job_id}/resume", json={}, headers=ADMIN_AUTH)
    assert resumed.json()["status"] == "queued"

    claim2 = client.post(f"{API}/workers/w1/claim", headers=auth).json()
    gen2 = claim2["assignment_generation"]
    img = _make_jpeg()
    for ts in [0, 60]:
        client.put(
            f"{API}/workers/w1/jobs/{job_id}/screenshots",
            params={
                "timestamp": ts,
                "actual_time": float(ts),
                "width": 1280,
                "height": 720,
                "seek_ms": 1,
                "capture_ms": 1,
                "assignment_generation": gen2,
            },
            headers={**auth, "Content-Type": "image/jpeg"},
            content=img,
        )

    # Corrupt ts=60 on disk -> detected as missing and prevents completion
    service = client.app.state.capture_service  # type: ignore[attr-defined]
    (service.root / job_id / "60.jpg").write_bytes(b"corrupt")
    assert (
        client.post(
            f"{API}/workers/w1/jobs/{job_id}/complete",
            params={"assignment_generation": gen2},
            headers=auth,
        ).status_code
        == 409
    )
    job_info = client.get(f"{API}/jobs/{job_id}", headers=ADMIN_AUTH).json()
    assert job_info["missing_timestamps"] == [60]

    # Idempotent re-upload restores corrupted file
    assert (
        client.put(
            f"{API}/workers/w1/jobs/{job_id}/screenshots",
            params={
                "timestamp": 60,
                "actual_time": 60.0,
                "width": 1280,
                "height": 720,
                "seek_ms": 1,
                "capture_ms": 1,
                "assignment_generation": gen2,
            },
            headers={**auth, "Content-Type": "image/jpeg"},
            content=img,
        ).status_code
        == 200
    )

    # Simulate PDF generation failure -> screenshots retained, retry succeeds without recapture
    with patch.object(service.generator, "generate", side_effect=PdfError("disk full")):
        fail_comp = client.post(
            f"{API}/workers/w1/jobs/{job_id}/complete",
            params={"assignment_generation": gen2},
            headers=auth,
        )
        assert fail_comp.status_code == 200
        assert _wait_for_pdf(client, job_id)["status"] == "failed"
    assert (service.root / job_id / "0.jpg").is_file()
    assert (service.root / job_id / "60.jpg").is_file()

    # Retry PDF generation directly
    ok_pdf = client.post(f"{API}/jobs/{job_id}/pdf", headers=ADMIN_AUTH)
    assert ok_pdf.status_code == 200
    assert ok_pdf.json()["status"] in {"generating_pdf", "completed"}
    assert _wait_for_pdf(client, job_id)["status"] == "completed"
    assert client.get(f"{API}/jobs/{job_id}/pdf", headers=ADMIN_AUTH).status_code == 200


def test_four_simulated_workers_hundreds_of_timestamps_and_restart_recovery(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Section 17 verification: 4 workers, hundreds of timestamps, faults, and restart."""
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "database" / "app.db"))

    from alembic import command
    from alembic.config import Config

    alembic_cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(alembic_cfg, "head")

    settings = Settings(
        _env_file=None,
        app_env="test",
        storage_dir=tmp_path,
        capture_enabled=True,
        capture_admin_token=SecretStr(ADMIN_TOKEN),
        capture_concurrent_limit=4,
        capture_lease_timeout_seconds=30,
    )

    # 4 videos x 6060s @ 60s = 101 timestamps each = 404 total timestamps
    videos_payload = [
        {"youtube_video_id": f"sim0000000{i}", "title": f"Sim Lecture {i}", "duration": 6060}
        for i in range(1, 5)
    ]

    img = _make_jpeg(640, 360)
    expected_sha = hashlib.sha256(img).hexdigest()

    with TestClient(create_app(settings)) as client:
        created_resp = client.post(
            f"{API}/jobs", json={"videos": videos_payload}, headers=ADMIN_AUTH
        )
        created = created_resp.json()["created"]
        assert len(created) == 4
        assert all(len(j["timestamps"]) == 101 for j in created)

        auth = _register_installation(client)
        workers = [f"tab-{i}" for i in range(1, 5)]
        for wid in workers:
            _register_worker(client, auth, wid)

        claims = [client.post(f"{API}/workers/{wid}/claim", headers=auth).json() for wid in workers]
        assert all(c["assigned"] for c in claims)
        assert len({c["job"]["id"] for c in claims}) == 4

        # Upload first half out-of-order + duplicates across all 4 workers
        for wid, claim in zip(workers, claims, strict=True):
            job_id = claim["job"]["id"]
            gen = claim["assignment_generation"]
            first_half = list(reversed(claim["job"]["timestamps"][:50]))
            for ts in first_half:
                r = client.put(
                    f"{API}/workers/{wid}/jobs/{job_id}/screenshots",
                    params={
                        "timestamp": ts,
                        "actual_time": float(ts),
                        "width": 640,
                        "height": 360,
                        "seek_ms": 5,
                        "capture_ms": 5,
                        "assignment_generation": gen,
                    },
                    headers={**auth, "Content-Type": "image/jpeg"},
                    content=img,
                )
                assert r.status_code == 200
            # Duplicate upload
            dup = client.put(
                f"{API}/workers/{wid}/jobs/{job_id}/screenshots",
                params={
                    "timestamp": first_half[0],
                    "actual_time": float(first_half[0]),
                    "width": 640,
                    "height": 360,
                    "seek_ms": 5,
                    "capture_ms": 5,
                    "assignment_generation": gen,
                },
                headers={**auth, "Content-Type": "image/jpeg"},
                content=img,
            )
            assert dup.status_code == 200

        # Simulate worker 1 crash (expire its lease) and worker 2 interrupted generating_pdf
        service = client.app.state.capture_service  # type: ignore[attr-defined]
        with service.repository.transaction() as tx:
            j1 = tx.job(None, claims[0]["job"]["id"])
            j1.lease_expires_at = 1.0
            tx.save(None, j1)
            w1 = tx.get_worker(j1.assigned_installation_id or "", "tab-1")
            assert w1 is not None
            w1.lease_expires_at = 1.0
            tx.upsert_worker(w1, now=1.0)

            j2 = tx.job(None, claims[1]["job"]["id"])
            j2.status = "generating_pdf"  # interrupted mid-PDF
            tx.save(None, j2)

    # Simulate full backend restart (new FastAPI app instance on same SQLite + storage)
    with TestClient(create_app(settings)) as restarted:
        j1_after = restarted.get(f"{API}/jobs/{claims[0]['job']['id']}", headers=ADMIN_AUTH).json()
        assert j1_after["status"] == "queued"
        assert len(j1_after["captured"]) == 50
        assert len(j1_after["missing_timestamps"]) == 51

        j2_after = restarted.get(f"{API}/jobs/{claims[1]['job']['id']}", headers=ADMIN_AUTH).json()
        assert j2_after["status"] == "failed"
        # Retry frames returns failed job to queue preserving all 50 committed frames
        retry_resp = restarted.post(
            f"{API}/jobs/{j2_after['id']}/retry-frames", json={}, headers=ADMIN_AUTH
        )
        assert retry_resp.status_code == 200
        assert retry_resp.json()["status"] == "queued"

        # Re-claim recovered jobs and finish all remaining missing timestamps via instructions
        for wid in workers:
            _register_worker(restarted, auth, wid)

        while True:
            all_jobs = restarted.get(f"{API}/jobs", headers=ADMIN_AUTH).json()
            if all(j["status"] == "completed" for j in all_jobs):
                break
            if all(j["status"] in {"completed", "generating_pdf"} for j in all_jobs):
                time.sleep(0.02)
                continue
            if False:
                break
            for wid in workers:
                claim = restarted.post(f"{API}/workers/{wid}/claim", headers=auth).json()
                if not claim["assigned"]:
                    continue
                job_id = claim["job"]["id"]
                gen = claim["assignment_generation"]
                while True:
                    instr = restarted.get(
                        f"{API}/workers/{wid}/jobs/{job_id}/instructions",
                        params={"assignment_generation": gen},
                        headers=auth,
                    ).json()
                    batch = instr["assigned_batch"]
                    if not batch:
                        break
                    for ts in batch:
                        # Ensure we never recapture already committed frames
                        assert ts not in j1_after["captured"] or job_id != j1_after["id"]
                        up = restarted.put(
                            f"{API}/workers/{wid}/jobs/{job_id}/screenshots",
                            params={
                                "timestamp": ts,
                                "actual_time": float(ts),
                                "width": 640,
                                "height": 360,
                                "seek_ms": 5,
                                "capture_ms": 5,
                                "assignment_generation": gen,
                            },
                            headers={**auth, "Content-Type": "image/jpeg"},
                            content=img,
                        )
                        assert up.status_code == 200
                comp = restarted.post(
                    f"{API}/workers/{wid}/jobs/{job_id}/complete",
                    params={"assignment_generation": gen},
                    headers=auth,
                )
                assert comp.status_code == 200, comp.text

        # Verify all 4 PDFs have 101 pages and exact SHA-256 embedded images
        for j in restarted.get(f"{API}/jobs", headers=ADMIN_AUTH).json():
            assert j["status"] == "completed"
            pdf_resp = restarted.get(f"{API}/jobs/{j['id']}/pdf", headers=ADMIN_AUTH)
            assert pdf_resp.status_code == 200
            with pymupdf.open(stream=pdf_resp.content, filetype="pdf") as doc:
                assert len(doc) == 101
                first_img = doc.extract_image(doc[0].get_images()[0][0])
                assert hashlib.sha256(first_img["image"]).hexdigest() == expected_sha


def test_alembic_drops_obsolete_apscheduler_and_tmp_tables_and_passes_check(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Verify e1a2b3c4d5e6 cleans legacy APScheduler/tmp tables and passes alembic check."""
    import sqlite3

    from alembic import command
    from alembic.config import Config

    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "database" / "app.db"))

    alembic_cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(alembic_cfg, "d9e2f3a4b5c6")

    db_path = tmp_path / "database" / "app.db"
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "CREATE TABLE apscheduler_jobs ("
            "id VARCHAR(191) NOT NULL PRIMARY KEY, "
            "next_run_time FLOAT, "
            "job_state BLOB NOT NULL)"
        )
        conn.execute(
            "CREATE INDEX ix_apscheduler_jobs_next_run_time ON apscheduler_jobs (next_run_time)"
        )
        conn.execute(
            "INSERT INTO apscheduler_jobs (id, next_run_time, job_state) "
            "VALUES ('daily_pipeline_run', 1795901400.0, X'00')"
        )
        conn.execute("CREATE TABLE _alembic_tmp_videos (id INTEGER PRIMARY KEY)")
        conn.commit()

    command.upgrade(alembic_cfg, "head")
    command.check(alembic_cfg)

    with sqlite3.connect(db_path) as conn:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            ).fetchall()
        }
    assert "apscheduler_jobs" not in tables
    assert "_alembic_tmp_videos" not in tables
    assert list((tmp_path / "database" / "backups").glob("app.*.db"))


def test_claim_does_not_load_entire_queue(orch_client: TestClient) -> None:
    from app.repositories.capture import CaptureTransaction

    client = orch_client
    auth = _register_installation(client)
    _register_worker(client, auth, "streamed")
    response = client.post(
        f"{API}/jobs",
        headers=ADMIN_AUTH,
        json={
            "videos": [
                {
                    "youtube_video_id": "streamed001",
                    "title": "Queue fixture",
                    "duration": 120,
                }
            ]
        },
    )
    assert response.status_code == 200
    with patch.object(
        CaptureTransaction, "jobs", side_effect=AssertionError("unbounded queue read")
    ):
        response = client.post(f"{API}/workers/streamed/claim", headers=auth)
    assert response.status_code == 200 and response.json()["assigned"]


@pytest.mark.parametrize("terminal", ["cancelled", "failed"])
def test_released_worker_can_confirm_terminal_state_without_mutation_rights(
    orch_client: TestClient, terminal: str
) -> None:
    client = orch_client
    client.post(
        f"{API}/jobs",
        json={"videos": [{"youtube_video_id": "terminal001", "title": "Terminal", "duration": 65}]},
        headers=ADMIN_AUTH,
    )
    auth = _register_installation(client)
    _register_worker(client, auth, "w1")
    claim = client.post(f"{API}/workers/w1/claim", headers=auth).json()
    job_id = claim["job"]["id"]
    generation = claim["assignment_generation"]
    if terminal == "cancelled":
        result = client.post(f"{API}/jobs/{job_id}/cancel", json={}, headers=ADMIN_AUTH)
    else:
        result = client.post(
            f"{API}/workers/w1/jobs/{job_id}/failures",
            json={
                "worker_id": "w1",
                "assignment_generation": generation,
                "reason": "video_unavailable",
            },
            headers=auth,
        )
    assert result.status_code == 200
    assert result.json()["status"] == terminal
    path = f"{API}/workers/w1/jobs/{job_id}/instructions"
    confirmed = client.get(path, params={"assignment_generation": generation}, headers=auth)
    assert confirmed.status_code == 200
    assert confirmed.json()["status"] == terminal
    assert confirmed.json()["assigned_batch"] == []
    assert (
        client.get(path, params={"assignment_generation": generation + 1}, headers=auth).status_code
        == 409
    )
    other = _register_installation(client)
    assert (
        client.get(path, params={"assignment_generation": generation}, headers=other).status_code
        == 409
    )
    assert (
        client.post(
            f"{API}/workers/w1/heartbeat",
            json={"job_id": job_id, "assignment_generation": generation, "status": "capturing"},
            headers=auth,
        ).status_code
        == 409
    )
    assert (
        client.post(
            f"{API}/workers/w1/jobs/{job_id}/complete",
            params={"assignment_generation": generation},
            headers=auth,
        ).status_code
        == 409
    )
