"""Retired execution stays closed while historical records remain recoverable."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from historical_capture import seed_capture
from pydantic import SecretStr
from test_capture_orchestration import ADMIN_AUTH, ADMIN_TOKEN, _register_installation

from app.core.access import route_policy
from app.domain.capture import CaptureError
from app.main import create_app
from app.services.capture import CaptureService


@pytest.mark.parametrize(
    ("method", "suffix"),
    [
        ("POST", "/jobs"),
        ("POST", "/jobs/{job}/pause"),
        ("POST", "/jobs/{job}/resume"),
        ("POST", "/jobs/{job}/retry-frames"),
        ("POST", "/workers/w1/claim"),
        ("GET", "/workers/w1/jobs/{job}/instructions"),
        ("PUT", "/workers/w1/jobs/{job}/screenshots"),
        ("POST", "/workers/w1/jobs/{job}/failures"),
        ("POST", "/workers/w1/jobs/{job}/complete"),
    ],
)
def test_retired_routes_have_no_execution_or_auth_exception(
    migrated_client: TestClient, method: str, suffix: str
) -> None:
    client = migrated_client
    client.app.state.settings.capture_enabled = True  # type: ignore[attr-defined]
    client.app.state.settings.capture_admin_token = SecretStr(ADMIN_TOKEN)  # type: ignore[attr-defined]
    installation = _register_installation(client)
    path = "/api/v1/capture" + suffix.replace("{job}", str(uuid4()))
    assert route_policy(method, path) == "administrator"
    assert client.request(method, path).status_code == 401
    assert client.request(method, path, headers=installation).status_code == 403
    assert client.request(method, path, headers=ADMIN_AUTH).status_code in {404, 405}


def test_startup_preserves_unfinished_canvas_without_requeueing(
    migrated_client: TestClient,
) -> None:
    client = migrated_client
    job = seed_capture(client)
    service: CaptureService = client.app.state.capture_service  # type: ignore[attr-defined]
    with service.repository.transaction() as tx:
        job.status = "capturing"
        job.assigned_worker_id = "retired-worker"
        tx.save(None, job)
    settings = client.app.state.settings  # type: ignore[attr-defined]
    with TestClient(create_app(settings)) as restarted:
        recovered: CaptureService = restarted.app.state.capture_service  # type: ignore[attr-defined]
        assert recovered.get(None, job.id) == job
        for name in [
            "create_jobs",
            "claim_job",
            "upload",
            "report_failure",
            "get_instructions",
            "complete",
        ]:
            assert not hasattr(recovered, name)
        with (
            recovered.repository.transaction() as tx,
            pytest.raises(CaptureError, match="Canvas acquisition is retired"),
        ):
            tx.save(None, job.model_copy(update={"id": str(uuid4())}))


def test_manual_acceptance_fixture_supports_historical_pdf(migrated_client: TestClient) -> None:
    from scripts.seed_dashboard_verification import seed_historical_capture

    client = migrated_client
    service: CaptureService = client.app.state.capture_service  # type: ignore[attr-defined]
    seed_historical_capture(service.settings, service.repository.sessions)
    historical = service.jobs()[0]
    completed = service.generate_pdf(None, historical.id, wait=True)
    assert completed.status == "completed"
    assert len(service.screenshot_bytes(historical.id, 0)) > 0
    assert service.pdf_path(None, historical.id).is_file()
