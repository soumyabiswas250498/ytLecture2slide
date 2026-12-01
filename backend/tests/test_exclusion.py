"""Tests for video exclusion keywords, Unicode matching, reevaluation, and backend enforcement."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

import pytest
from auth_helpers import admin_headers
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.channels import ChannelCreateInput
from app.domain.exclusion import (
    classify_title,
    deduplicate_keywords,
    match_title,
    normalize_keyword,
)
from app.domain.videos import LivestreamStatus
from app.main import create_app
from app.repositories.channels import ChannelRepository
from app.repositories.videos import VideoRepository


def test_unicode_matching_english_and_bengali() -> None:
    # Case-insensitive & punctuation boundaries
    assert match_title("WBPSC IDO Math Class 1", ["math"]).excluded is True
    assert match_title("WBPSC (Math) - Session", ["Math"]).excluded is True
    assert match_title("Math/Reasoning Practice", ["Math", "Reasoning"]).matched_keywords == [
        "Math",
        "Reasoning",
    ]

    # Avoid unintended substring matches inside unrelated words
    assert match_title("Aromatherapy & Wellness", ["Math"]).excluded is False
    assert match_title("Mathematics Class", ["Math"]).excluded is False

    # Multi-word phrases with normalized whitespace
    assert match_title("Number   System  Part 2", ["Number System"]).excluded is True

    # Bengali keywords including matras and anusvara (ং)
    assert match_title("WBPSC গণিত ক্লাস ১", ["গণিত"]).excluded is True
    assert match_title("রিজনিং ক্লাস।", ["রিজনিং"]).excluded is True
    assert match_title("অঙ্ক ও রিজনিং", ["অঙ্ক", "রিজনিং"]).matched_keywords == [
        "অঙ্ক",
        "রিজনিং",
    ]
    assert match_title("ইতিহাস ও ভূগোল", ["গণিত", "অঙ্ক"]).excluded is False


def test_keyword_validation_and_deduplication() -> None:
    with pytest.raises(ValueError, match="empty"):
        normalize_keyword("   ")
    with pytest.raises(ValueError, match="Duplicate"):
        deduplicate_keywords(["Math", "  math  "], reject_duplicates=True)
    assert deduplicate_keywords(["  গণিত ", "গণিত"], reject_duplicates=False) == ["গণিত"]


@pytest.fixture()
def exclusion_client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[TestClient]:
    from alembic import command
    from alembic.config import Config

    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "test.db"))
    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(cfg, "head")
    app = create_app(Settings())
    with TestClient(app) as client:
        yield client


def _seed_videos(client: TestClient) -> tuple[int, int]:
    sessions = client.app.state.sessions  # type: ignore[attr-defined]
    ch_repo = ChannelRepository(sessions)
    channel = ch_repo.create(
        ChannelCreateInput(
            name="Test Channel",
            channel_url="https://www.youtube.com/@testchannel",
            youtube_channel_id=None,
            sample_video_url=None,
            search_keyword="IDO",
            is_active=True,
        )
    )
    vid_repo = VideoRepository(sessions)
    now = datetime.now(UTC)
    v1, _ = vid_repo.create_or_skip(
        channel_id=channel.id,
        youtube_video_id="vid_gs_00001",
        title="WBPSC IDO General Studies",
        description="",
        video_url="https://www.youtube.com/watch?v=vid_gs_00001",
        thumbnail_url=None,
        duration_seconds=3600,
        published_at=now,
        livestream_status=LivestreamStatus.NONE,
        discovered_at=now,
    )
    v2, _ = vid_repo.create_or_skip(
        channel_id=channel.id,
        youtube_video_id="vid_math_002",
        title="WBPSC IDO গণিত ও Math ক্লাস",
        description="",
        video_url="https://www.youtube.com/watch?v=vid_math_002",
        thumbnail_url=None,
        duration_seconds=3600,
        published_at=now,
        livestream_status=LivestreamStatus.NONE,
        discovered_at=now,
    )
    return v1.id, v2.id


def test_exclusion_crud_reevaluation_and_enforcement(exclusion_client: TestClient) -> None:
    client = exclusion_client
    eligible_id, math_id = _seed_videos(client)

    # Initially empty
    resp = client.get("/api/v1/settings/exclusion-keywords", headers=admin_headers(client))
    assert resp.status_code == 200
    assert resp.json()["keywords"] == []
    assert "Math" in resp.json()["suggested_keywords"]

    # Reject empty / duplicate via PUT
    bad = client.put(
        "/api/v1/settings/exclusion-keywords",
        headers=admin_headers(client),
        json={"keywords": ["Math", "math"]},
    )
    assert bad.status_code == 422

    # Save English + Bengali keywords -> reevaluates existing videos
    put = client.put(
        "/api/v1/settings/exclusion-keywords",
        headers=admin_headers(client),
        json={"keywords": ["Math", "গণিত"]},
    )
    assert put.status_code == 200
    data = put.json()
    assert data["keywords"] == ["Math", "গণিত"]
    assert data["excluded_video_count"] == 1
    assert data["eligible_video_count"] == 1

    # Summary & eligibility filter reflect classification
    summary = client.get("/api/v1/videos/summary", headers=admin_headers(client)).json()
    assert summary["eligible"] == 1
    assert summary["excluded"] == 1

    excluded_list = client.get(
        "/api/v1/videos?eligibility=excluded", headers=admin_headers(client)
    ).json()
    assert excluded_list["total"] == 1
    assert excluded_list["items"][0]["id"] == math_id
    assert excluded_list["items"][0]["is_excluded"] is True
    assert excluded_list["items"][0]["excluded_keywords"] == ["Math", "গণিত"]

    # Removing keywords restores eligibility
    clear_resp = client.put(
        "/api/v1/settings/exclusion-keywords", headers=admin_headers(client), json={"keywords": []}
    )
    assert clear_resp.status_code == 200
    assert clear_resp.json()["excluded_video_count"] == 0
    assert clear_resp.json()["eligible_video_count"] == 2
    vid_after = client.get(f"/api/v1/videos/{math_id}", headers=admin_headers(client)).json()
    assert vid_after["is_excluded"] is False
    assert vid_after["excluded_keywords"] == []


def test_inclusion_matching_and_exclusion_precedence() -> None:
    def classify(title: str, includes: list[str], excludes: list[str]) -> bool:
        return classify_title(title, include_keywords=includes, exclude_keywords=excludes).excluded

    assert not classify("WBPSC (ido) Geography", ["IDO"], [])
    assert not classify("শিল্প উন্নয়ন ক্লাস", ["IDO", "শিল্প উন্নয়ন"], [])
    assert classify("Clerkship History", ["IDO"], [])
    assert classify("Idol worship", ["IDO"], [])
    assert classify("IDO গণিত", ["IDO"], ["গণিত"])
    assert not classify("Clerkship History", [], [])


def test_include_crud_preserves_history_and_enforces_both_rules(
    exclusion_client: TestClient,
) -> None:
    client = exclusion_client
    gs_id, math_id = _seed_videos(client)
    headers = admin_headers(client)
    endpoint = "/api/v1/settings/inclusion-keywords"
    assert client.get(endpoint, headers=headers).json()["keywords"] == []
    for keywords in [[""], ["IDO", "ido"], ["x" * 121]]:
        assert client.put(endpoint, headers=headers, json={"keywords": keywords}).status_code == 422
    response = client.put(endpoint, headers=headers, json={"keywords": ["General Studies"]})
    assert response.status_code == 200
    assert response.json()["eligible_video_count"] == 1
    service = client.app.state.exclusion_service  # type: ignore[attr-defined]
    from app.domain.exclusion import VideoExcludedError

    with pytest.raises(VideoExcludedError, match="include keyword"):
        service.assert_video_eligible(math_id)
    assert client.get("/api/v1/videos", headers=headers).json()["total"] == 2
    video = client.get(f"/api/v1/videos/{math_id}", headers=headers).json()
    assert video["is_excluded"] is True
    assert video["excluded_keywords"] == []
    assert video["processing_status"] == "pending"
    # Updating exclusions must not accidentally undo the include rule.
    client.put("/api/v1/settings/exclusion-keywords", headers=headers, json={"keywords": ["Math"]})
    assert client.get(f"/api/v1/videos/{math_id}", headers=headers).json()["is_excluded"] is True
    client.put(endpoint, headers=headers, json={"keywords": ["IDO"]})
    assert client.get(f"/api/v1/videos/{math_id}", headers=headers).json()["excluded_keywords"] == [
        "Math"
    ]
    client.put(endpoint, headers=headers, json={"keywords": []})
    assert client.get(f"/api/v1/videos/{gs_id}", headers=headers).json()["is_excluded"] is False
    assert client.get(f"/api/v1/videos/{math_id}", headers=headers).json()["is_excluded"] is True
    client.put("/api/v1/settings/exclusion-keywords", headers=headers, json={"keywords": []})
    assert client.get("/api/v1/videos/summary", headers=headers).json()["eligible"] == 2


def test_include_preferences_persist(exclusion_client: TestClient) -> None:
    from app.repositories.settings import SettingsRepository

    client = exclusion_client
    client.put(
        "/api/v1/settings/inclusion-keywords",
        headers=admin_headers(client),
        json={"keywords": ["IDO", "শিল্প উন্নয়ন"]},
    )
    repo = SettingsRepository(client.app.state.sessions)  # type: ignore[attr-defined]
    assert repo.get_inclusion_keywords().keywords == ["IDO", "শিল্প উন্নয়ন"]
