"""Exercise persisted discovery windows and title eligibility through the real API boundary."""

from datetime import UTC, datetime, timedelta

import httpx
import pytest
from auth_helpers import admin_headers
from fastapi.testclient import TestClient

from app.domain.channels import ChannelCreateInput
from app.infrastructure.youtube_client import YouTubeApiClient
from app.repositories.channels import ChannelRepository
from app.repositories.settings import SettingsRepository


def test_discovery_settings_validation_and_persistence(migrated_client: TestClient) -> None:
    client = migrated_client
    headers = admin_headers(client)
    endpoint = "/api/v1/settings/discovery"
    assert client.get(endpoint, headers=headers).json() == {"lookback_days": 7}
    for days in [0, 31, 1.5, True, "3"]:
        assert (
            client.put(endpoint, headers=headers, json={"lookback_days": days}).status_code == 422
        )
    for days in [1, 30, 3]:
        assert client.put(endpoint, headers=headers, json={"lookback_days": days}).json() == {
            "lookback_days": days
        }
    repo = SettingsRepository(client.app.state.sessions)  # type: ignore[attr-defined]
    assert repo.get_discovery_settings(7).lookback_days == 3


@pytest.mark.parametrize("single_channel", [False, True])
def test_discovery_uses_saved_window_and_title_rules(
    migrated_client: TestClient, monkeypatch: pytest.MonkeyPatch, single_channel: bool
) -> None:
    client = migrated_client
    state = client.app.state  # type: ignore[attr-defined]
    monkeypatch.setattr(state.settings, "youtube_api_key", "test-key")
    channel_id = "UCtest00000000000000000001"
    channel = ChannelRepository(state.sessions).create(
        ChannelCreateInput(
            name="Test",
            channel_url=f"https://www.youtube.com/channel/{channel_id}",
            youtube_channel_id=channel_id,
            sample_video_url=None,
            search_keyword="IDO",
            is_active=True,
        )
    )
    searches: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/search"):
            searches.append(request)
            return httpx.Response(
                200,
                json={
                    "items": [
                        {"id": {"videoId": identifier}} for identifier in ["ido", "clerk", "math"]
                    ]
                },
            )
        assert request.url.path.endswith("/videos")
        return httpx.Response(
            200,
            json={
                "items": [
                    {
                        "id": identifier,
                        "snippet": {
                            "title": title,
                            "description": "IDO course promotion in every description",
                            "channelId": channel_id,
                            "publishedAt": datetime.now(UTC).isoformat(),
                        },
                        "contentDetails": {"duration": "PT1H"},
                    }
                    for identifier, title in [
                        ("ido", "WBPSC IDO History"),
                        ("clerk", "Clerkship History"),
                        ("math", "IDO Math"),
                    ]
                ]
            },
        )

    with YouTubeApiClient("test-key") as youtube:
        youtube._client.close()
        youtube._client = httpx.Client(transport=httpx.MockTransport(handle))
        monkeypatch.setattr(state, "youtube_client", youtube)
        headers = admin_headers(client)
        client.put("/api/v1/settings/discovery", headers=headers, json={"lookback_days": 2})
        client.put(
            "/api/v1/settings/inclusion-keywords", headers=headers, json={"keywords": ["IDO"]}
        )
        client.put(
            "/api/v1/settings/exclusion-keywords", headers=headers, json={"keywords": ["Math"]}
        )
        before = datetime.now(UTC) - timedelta(days=2, seconds=1)
        endpoint = (
            f"/api/v1/discovery/channel/{channel.id}" if single_channel else "/api/v1/discovery/run"
        )
        response = client.post(endpoint, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["new_videos_added"] == 3
        assert len(searches) == 1
        params = searches[0].url.params
        assert params["q"] == "IDO"
        cutoff = datetime.fromisoformat(params["publishedAfter"].replace("Z", "+00:00"))
        assert before <= cutoff <= datetime.now(UTC) - timedelta(days=2)
        videos = client.get("/api/v1/videos", headers=headers).json()["items"]
        assert {v["youtube_video_id"]: v["is_excluded"] for v in videos} == {
            "ido": False,
            "clerk": True,
            "math": True,
        }
        assert client.post(endpoint, headers=headers).json()["new_videos_added"] == 0
