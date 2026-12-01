"""Validated preferences for manual video discovery."""

from pydantic import BaseModel, Field


class DiscoveryPreferences(BaseModel):
    lookback_days: int = Field(ge=1, le=30, strict=True)
