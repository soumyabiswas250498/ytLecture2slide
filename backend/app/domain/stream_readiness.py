"""Readiness deferrals are separate from failed download attempts."""

READINESS_REASONS = frozenset(
    {"video_live", "video_upcoming", "recording_processing", "duration_unavailable"}
)
READINESS_EXPIRED = "readiness_wait_expired"
READINESS_LABELS = {
    "video_live": "Waiting for livestream to end",
    "video_upcoming": "Waiting for scheduled broadcast",
    "recording_processing": "Waiting for YouTube recording",
    "duration_unavailable": "Duration metadata unavailable",
}
