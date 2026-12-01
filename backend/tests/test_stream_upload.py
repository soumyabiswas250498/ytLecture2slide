"""Offline complete-file HTTP and storage/recovery regressions."""

import asyncio
import hashlib
from collections.abc import AsyncIterator, Iterator
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from test_capture_orchestration import ADMIN_AUTH
from test_stream_orchestration import (
    API,
    claim,
    control,
    controller,
    create,
    download,
    report,
    stream_client,
    worker,
)

from app.domain.capture import CaptureError
from app.domain.stream import StreamJob
from app.main import create_app
from app.services.stream_upload import StreamUploadService, UploadMetadata

__all__ = ["stream_client"]
DATA = b"complete authorized local test media" * 1000


@pytest.fixture(autouse=True)
def isolate_transfer_contract() -> Iterator[None]:
    # These transfer tests intentionally upload non-video bytes and assert receipt states.
    # Native execution/automatic startup is covered with real media in test_stream_processing.
    with patch("app.services.stream_processing.StreamProcessingService.start"):
        yield


def transfer(client: TestClient) -> StreamUploadService:
    result: StreamUploadService = client.app.state.stream_upload_service  # type: ignore[attr-defined]
    return result


def ready(client: TestClient, index: int = 0) -> tuple[dict[str, str], StreamJob]:
    create(client, index)
    wid = f"w{index + 1}"
    auth = worker(client, wid)
    job = claim(client, auth, wid)
    download(client, auth, job)
    assert report(client, auth, job, progress={"stage": "uploading"}).status_code == 200
    return auth, job


def metadata(job: StreamJob, data: bytes = DATA) -> UploadMetadata:
    return UploadMetadata(
        size=len(data),
        sha256=hashlib.sha256(data).hexdigest(),
        assignment_generation=job.assignment_generation,
    )


def path(job: StreamJob) -> str:
    return f"{API}/workers/{job.assigned_worker_id}/jobs/{job.id}/media"


def assert_clean(client: TestClient) -> None:
    assert not list(transfer(client).partial.glob("*.part"))
    assert not list(transfer(client).partial.glob("*.reserve"))


def test_complete_upload_duplicate_and_lost_ack(stream_client: TestClient) -> None:
    client = stream_client
    auth, job = ready(client)
    response = client.put(path(job), headers=auth, params=metadata(job).model_dump(), content=DATA)
    assert response.status_code == 200, response.text
    received = response.json()
    assert received["status"] == "uploaded" and received["receipt_id"]
    assert received["lease_expires_at"] is None
    receipt_path = f"{API}/jobs/{job.id}/media"
    assert client.get(receipt_path).status_code == 401
    verified = client.get(receipt_path, headers=ADMIN_AUTH)
    assert verified.status_code == 200, verified.text
    assert verified.json()["sha256"] == hashlib.sha256(DATA).hexdigest()
    assert verified.json()["size"] == len(DATA)
    assert (transfer(client).root / f"{job.id}.video").read_bytes() == DATA
    duplicate = client.put(path(job), headers=auth, params=metadata(job).model_dump(), content=DATA)
    assert duplicate.json()["receipt_id"] == received["receipt_id"]
    assert len(list(transfer(client).root.glob("*.video"))) == 1
    assert client.post(f"{API}/workers/w1/claim", headers=auth).json()["job"] is None
    assert_clean(client)


@pytest.mark.parametrize("kind", ["size", "checksum", "oversize", "storage", "disk"])
def test_invalid_and_storage_limits(stream_client: TestClient, kind: str) -> None:
    client = stream_client
    auth, job = ready(client)
    params = metadata(job).model_dump()
    expected = 422
    if kind == "size":
        params["size"] = len(DATA) + 1
    elif kind == "checksum":
        params["sha256"] = "0" * 64
    elif kind == "oversize":
        controller(client).settings.stream_max_upload_bytes = len(DATA) - 1
        expected = 413
    elif kind == "storage":
        controller(client).settings.stream_storage_max_bytes = len(DATA) - 1
        expected = 507
    else:
        controller(client).settings.stream_min_free_disk_mb = 10**12
        expected = 507
    response = client.put(path(job), headers=auth, params=params, content=DATA)
    assert response.status_code == expected, response.text
    assert not controller(client).get(job.id).receipt_id
    assert not list(transfer(client).root.glob("*.video"))
    assert_clean(client)


@pytest.mark.parametrize(
    ("declared_size", "expected_status"),
    [
        (512 * 1024 * 1024 + 1, 422),
        (615_212_053, 422),  # Actual lecture rejected by the former 512 MiB default.
        (1024 * 1024 * 1024, 422),
        (1024 * 1024 * 1024 + 1, 413),
    ],
)
def test_default_upload_limit_boundaries(
    stream_client: TestClient, declared_size: int, expected_status: int
) -> None:
    client = stream_client
    auth, job = ready(client)
    params = metadata(job).model_dump() | {"size": declared_size}
    # A short body exercises admission and integrity checks without allocating a large video.
    with patch("app.services.stream_upload.shutil.disk_usage") as disk_usage:
        disk_usage.return_value.free = 10 * 1024 * 1024 * 1024
        response = client.put(path(job), headers=auth, params=params, content=DATA)
    assert response.status_code == expected_status, response.text
    if expected_status == 422:
        assert response.json()["error"]["message"] == "Upload size or SHA-256 mismatch"
    assert not controller(client).get(job.id).receipt_id
    assert not list(transfer(client).root.glob("*.video"))
    assert_clean(client)


def test_unauthorized_stale_paused_cancelled(stream_client: TestClient) -> None:
    client = stream_client
    auth, job = ready(client)
    params = metadata(job).model_dump()
    assert client.put(path(job), params=params, content=DATA).status_code == 401
    stranger = worker(client, "stranger")
    assert client.put(path(job), headers=stranger, params=params, content=DATA).status_code == 409
    assert (
        client.put(
            path(job), headers=auth, params={**params, "assignment_generation": 99}, content=DATA
        ).status_code
        == 409
    )
    control(client, job, "pause")
    assert client.put(path(job), headers=auth, params=params, content=DATA).status_code == 409
    control(client, job, "cancel")
    assert client.put(path(job), headers=auth, params=params, content=DATA).status_code == 409
    assert_clean(client)


@pytest.mark.parametrize("action", ["interrupt", "pause", "cancel"])
def test_interrupted_stream_cleanup(stream_client: TestClient, action: str) -> None:
    client = stream_client
    _auth, job = ready(client)

    async def body() -> AsyncIterator[bytes]:
        yield DATA[:10]
        if action == "interrupt":
            raise ConnectionError("Disconnected")
        control(client, job, action)
        yield DATA[10:]

    with pytest.raises((ConnectionError, CaptureError)):
        asyncio.run(
            transfer(client).receive(
                job.assigned_installation_id or "", "w1", job.id, metadata(job), body()
            )
        )
    assert not controller(client).get(job.id).receipt_id
    assert_clean(client)


def test_four_concurrent_complete_transfers(stream_client: TestClient) -> None:
    client = stream_client
    controller(client).settings.capture_concurrent_limit = 4
    controller(client).settings.stream_storage_max_bytes = 4 * len(DATA)
    assignments = [ready(client, i) for i in range(4)]

    def upload(pair: tuple[dict[str, str], StreamJob]) -> int:
        auth, job = pair
        return client.put(
            path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
        ).status_code

    with ThreadPoolExecutor(max_workers=4) as pool:
        assert list(pool.map(upload, assignments)) == [200] * 4
    assert len(list(transfer(client).root.glob("*.video"))) == 4
    assert all(controller(client).get(job.id).status == "uploaded" for _, job in assignments)
    assert_clean(client)


def test_restart_after_publication_and_cleanup(stream_client: TestClient) -> None:
    client = stream_client
    auth, job = ready(client)
    # File + manifest survive an interrupted SQLite acknowledgment.
    with patch.object(controller(client), "acknowledge_media_receipt", side_effect=ConnectionError):
        assert (
            client.put(
                path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
            ).status_code
            == 507
        )
    assert controller(client).get(job.id).status == "uploading"
    partial = transfer(client).partial
    (partial / "abandoned.part").write_bytes(b"incomplete")
    (partial / "abandoned.reserve").write_text("123")
    with TestClient(create_app(controller(client).settings)) as restarted:
        assert controller(restarted).get(job.id).status == "uploaded"
        assert_clean(restarted)
        assert (transfer(restarted).root / f"{job.id}.video").read_bytes() == DATA


def test_pause_resume_upload_and_retry_preserve_download(stream_client: TestClient) -> None:
    client = stream_client
    auth, job = ready(client)
    pause = control(client, job, "pause")
    assert pause.command
    assert report(client, auth, job, command_id=pause.command.id).status_code == 200
    resume = control(client, job, "resume")
    assert resume.command
    assert report(client, auth, job, command_id=resume.command.id).status_code == 200
    assert report(client, auth, job, progress={"stage": "uploading"}).status_code == 200
    failed = report(client, auth, job, result="failure", failure_reason="upload_interrupted")
    deadline = failed.json()["retry_at"]
    assert failed.json()["job"]["retained_media_id"] == "local-media"
    with patch("app.services.stream.time.time", return_value=deadline + 1):
        assert report(client, auth, job, progress={"stage": "uploading"}).status_code == 200
        result = client.put(
            path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
        )
        assert result.status_code == 200, result.text
    assert controller(client).get(job.id).status == "uploaded"


def test_active_duplicate_lock_and_storage_reservation(stream_client: TestClient) -> None:
    client = stream_client
    auth, job = ready(client)
    with transfer(client).lock(job.id):
        assert (
            client.put(
                path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
            ).status_code
            == 409
        )
    controller(client).settings.stream_storage_max_bytes = len(DATA)
    reservation = transfer(client).partial / "other.reserve"
    reservation.write_text(str(len(DATA)))
    assert (
        client.put(
            path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
        ).status_code
        == 507
    )
    reservation.unlink()
    assert_clean(client)


def test_corrupt_duplicate_and_stale_ack_are_rejected(stream_client: TestClient) -> None:
    client = stream_client
    auth, job = ready(client)
    assert (
        client.put(
            path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
        ).status_code
        == 200
    )
    altered = metadata(job).model_copy(update={"sha256": "0" * 64})
    assert (
        client.put(path(job), headers=auth, params=altered.model_dump(), content=DATA).status_code
        == 409
    )
    altered.assignment_generation += 1
    assert (
        client.put(path(job), headers=auth, params=altered.model_dump(), content=DATA).status_code
        == 409
    )
    assert (transfer(client).root / f"{job.id}.video").read_bytes() == DATA


def test_publish_failure_never_acknowledges(stream_client: TestClient) -> None:
    client = stream_client
    auth, job = ready(client)
    with patch("app.services.stream_upload.durable_replace", side_effect=OSError("disk full")):
        assert (
            client.put(
                path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
            ).status_code
            == 507
        )
    assert controller(client).get(job.id).receipt_id is None
    assert not list(transfer(client).root.glob("*.video"))
    # A complete checksummed body with durable staging metadata is recoverable work.
    service = transfer(client)
    assert (service.partial / f"{job.id}.part").read_bytes() == DATA
    assert not list(service.partial.glob("*.reserve"))
    service.recover()
    assert controller(client).get(job.id).status == "uploaded"
    assert service.receipt(job.id).sha256 == metadata(job).sha256
    assert_clean(client)


def test_orphan_verified_video_is_reused_without_collision(stream_client: TestClient) -> None:
    client = stream_client
    auth, job = ready(client)
    # Crash window: complete file renamed, durable manifest not yet published.
    destination = transfer(client).root / f"{job.id}.video"
    destination.write_bytes(DATA)
    inode = destination.stat().st_ino
    response = client.put(path(job), headers=auth, params=metadata(job).model_dump(), content=DATA)
    assert response.status_code == 200, response.text
    assert destination.stat().st_ino == inode
    assert controller(client).get(job.id).receipt_id
    assert_clean(client)


def test_revocation_during_stream_stops_upload(stream_client: TestClient) -> None:
    client = stream_client
    _auth, job = ready(client)

    async def body() -> AsyncIterator[bytes]:
        yield DATA[:10]
        response = client.post(
            f"/api/v1/capture/admin/extensions/{job.assigned_installation_id}/revoke",
            headers=ADMIN_AUTH,
        )
        assert response.status_code == 200
        yield DATA[10:]

    with pytest.raises(CaptureError):
        asyncio.run(
            transfer(client).receive(
                job.assigned_installation_id or "", "w1", job.id, metadata(job), body()
            )
        )
    assert not controller(client).get(job.id).receipt_id
    assert_clean(client)


def test_http_disconnect_returns_actionable_error(stream_client: TestClient) -> None:
    from starlette.requests import ClientDisconnect

    client = stream_client
    auth, job = ready(client)

    async def disconnected() -> AsyncIterator[bytes]:
        yield DATA[:10]
        raise ClientDisconnect()

    with patch("starlette.requests.Request.stream", return_value=disconnected()):
        response = client.put(
            path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
        )
    assert response.status_code == 408
    assert not controller(client).get(job.id).receipt_id
    assert_clean(client)


def test_idle_upload_times_out_and_cleans_partial(stream_client: TestClient) -> None:
    client = stream_client
    _auth, job = ready(client)
    controller(client).settings.stream_upload_idle_seconds = 1

    async def stalled() -> AsyncIterator[bytes]:
        yield DATA[:10]
        await asyncio.sleep(2)
        yield DATA[10:]

    with pytest.raises(CaptureError, match="timed out"):
        asyncio.run(
            transfer(client).receive(
                job.assigned_installation_id or "", "w1", job.id, metadata(job), stalled()
            )
        )
    assert not controller(client).get(job.id).receipt_id
    assert_clean(client)


@pytest.mark.parametrize("state", ["expired", "paused", "cancelled", "revoked"])
def test_published_receipt_recovers_without_reacquisition(
    stream_client: TestClient, state: str
) -> None:
    client = stream_client
    auth, job = ready(client)
    service = transfer(client)
    with patch.object(controller(client), "acknowledge_media_receipt", side_effect=ConnectionError):
        assert (
            client.put(
                path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
            ).status_code
            == 507
        )
    if state in {"paused", "cancelled"}:
        control(client, job, "pause" if state == "paused" else "cancel")
    elif state == "revoked":
        assert (
            client.post(
                f"/api/v1/capture/admin/extensions/{job.assigned_installation_id}/revoke",
                headers=ADMIN_AUTH,
            ).status_code
            == 200
        )
    else:
        with controller(client).repository.stream_transaction() as tx:
            current = tx.stream_job(job.id)
            current.lease_expires_at = 1
            tx.save_stream(current)
    service.recover()
    result = controller(client).get(job.id)
    assert (service.root / f"{job.id}.video").read_bytes() == DATA
    if state == "revoked":
        assert result.receipt_id is None
    else:
        assert result.receipt_id
        assert (
            result.status
            == {"expired": "uploaded", "paused": "paused", "cancelled": "cancelled"}[state]
        )
        if state == "paused":
            resumed = control(client, result, "resume")
            assert resumed.status == "uploaded"
    service.recover()
    assert controller(client).get(job.id).receipt_id == result.receipt_id


def test_staged_manifest_and_bad_receipts_do_not_block_startup(stream_client: TestClient) -> None:
    from uuid import uuid4

    client = stream_client
    auth, job = ready(client)
    service = transfer(client)
    original = service._publish

    def publish_then_interrupt(*args: object) -> None:
        original(*args)  # type: ignore[arg-type]
        (service.root / f"{job.id}.json").replace(service.partial / f"{job.id}.receipt")
        raise OSError("restart between media and manifest publication")

    with patch.object(service, "_publish", side_effect=publish_then_interrupt):
        assert (
            client.put(
                path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
            ).status_code
            == 507
        )
    corrupt = service.root / f"{uuid4()}.json"
    corrupt.write_text("broken json")
    unknown = service.root / f"{uuid4()}.json"
    unknown.write_bytes((service.partial / f"{job.id}.receipt").read_bytes())
    with TestClient(create_app(controller(client).settings)) as restarted:
        assert controller(restarted).get(job.id).status == "uploaded"
        assert corrupt.read_text() == "broken json"
        assert unknown.exists()
        assert not (service.partial / f"{job.id}.receipt").exists()
        assert len(list(service.root.glob("*.video"))) == 1


def test_recovery_skips_live_upload_lock(stream_client: TestClient) -> None:
    service = transfer(stream_client)
    part = service.partial / "active.part"
    part.write_bytes(b"incomplete")
    with service.lock("active"):
        service.recover()
        assert part.exists()
    service.recover()
    service.recover()
    assert not part.exists()


def test_crash_after_manifest_before_media_rename_reuses_complete_body(
    stream_client: TestClient,
) -> None:
    from uuid import uuid4

    from app.services.stream_upload import MediaReceipt

    client = stream_client
    _auth, job = ready(client)
    service = transfer(client)
    (service.partial / f"{job.id}.part").write_bytes(DATA)
    receipt = MediaReceipt(
        id=str(uuid4()),
        job_id=job.id,
        installation=job.assigned_installation_id or "",
        worker=job.assigned_worker_id or "",
        generation=job.assignment_generation,
        size=len(DATA),
        sha256=hashlib.sha256(DATA).hexdigest(),
    )
    (service.partial / f"{job.id}.receipt").write_text(receipt.model_dump_json())
    service.recover()
    assert controller(client).get(job.id).status == "uploaded"
    assert (service.root / f"{job.id}.video").read_bytes() == DATA
    assert service.receipt(job.id).id == receipt.id
    assert_clean(client)


def test_sustained_lost_ack_retries_do_not_duplicate_resources(stream_client: TestClient) -> None:
    client = stream_client
    auth, job = ready(client)
    receipt_ids: set[str] = set()
    for _ in range(100):
        response = client.put(
            path(job), headers=auth, params=metadata(job).model_dump(), content=DATA
        )
        assert response.status_code == 200
        receipt_ids.add(response.json()["receipt_id"])
        assert_clean(client)
    assert len(receipt_ids) == 1
    assert len(list(transfer(client).root.glob("*.video"))) == 1
    assert len(list(transfer(client).root.glob("*.json"))) == 1
    with controller(client).repository.stream_transaction() as tx:
        assert len(list(tx.stream_jobs())) == 1
        assert len(tx.list_all_workers()) == 1


def test_corrupt_staged_receipt_preserves_potentially_complete_body(
    stream_client: TestClient,
) -> None:
    service = transfer(stream_client)
    part = service.partial / "unreconciled.part"
    part.write_bytes(DATA)
    part.with_suffix(".receipt").write_text("corrupt recovery metadata")
    part.with_suffix(".reserve").write_text(str(len(DATA)))
    service.recover()
    assert part.read_bytes() == DATA
    assert not part.with_suffix(".reserve").exists()
    controller(stream_client).settings.stream_storage_max_bytes = len(DATA)
    with pytest.raises(CaptureError, match="storage limit"):
        service._reserve("other", 1)
