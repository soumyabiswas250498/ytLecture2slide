"""Chrome capture POC contracts, independent of HTTP and persistence."""

import math
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

CaptureStatus = Literal[
    "ready", "capturing", "paused", "awaiting_user_action", "completed", "failed", "cancelled"
]
CaptureStrategy = Literal["canvas", "tab", "visible"]
CAPTURE_INTERVAL = 60


class CaptureError(Exception):
    def __init__(self, message: str, status_code: int = 409) -> None:
        super().__init__(message)
        self.status_code = status_code


class CaptureInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Registration(CaptureInput):
    installation_id: UUID


class CaptureRequest(CaptureInput):
    request_id: UUID
    video_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{11}$")
    title: str = Field(min_length=1, max_length=512)
    duration: float = Field(gt=0, le=86400, allow_inf_nan=False)
    authorized: Literal[True]
    # Explicit sample timestamps allow single-frame / random-seek verification.
    timestamps: list[int] | None = Field(default=None, min_length=1, max_length=1440)

    @model_validator(mode="after")
    def valid_timestamps(self) -> "CaptureRequest":
        if self.timestamps is not None and (
            len(set(self.timestamps)) != len(self.timestamps)
            or any(t < 0 or t >= self.duration for t in self.timestamps)
        ):
            raise ValueError("Sample timestamps must be unique and inside video duration")
        return self

    def schedule(self) -> list[int]:
        if self.timestamps is not None:
            return self.timestamps
        return list(range(0, math.ceil(self.duration), CAPTURE_INTERVAL))


class CaptureUpdate(CaptureInput):
    status: CaptureStatus
    message: str | None = Field(default=None, max_length=1000)
    access_confirmed: bool = False


class CaptureFrame(CaptureInput):
    timestamp: int = Field(ge=0, le=86400)
    actual_time: float = Field(ge=0, le=86400, allow_inf_nan=False)
    width: int = Field(ge=1, le=7680)
    height: int = Field(ge=1, le=4320)
    strategy: CaptureStrategy
    seek_ms: float = Field(ge=0, le=300000, allow_inf_nan=False)
    capture_ms: float = Field(ge=0, le=300000, allow_inf_nan=False)
    sha256: str = ""
    size: int = 0


class CaptureJob(CaptureInput):
    id: str
    request: CaptureRequest
    status: CaptureStatus = "ready"
    message: str | None = None
    timestamps: list[int]
    captured: list[int] = Field(default_factory=list)
    pdf_size: int = 0
    created_at: float
    updated_at: float
    interventions: int = 0
