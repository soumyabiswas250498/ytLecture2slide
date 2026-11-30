"""Human duration formatting, independent of wall-clock dates and timezones."""


def format_timestamp(seconds: float) -> str:
    """Format non-negative seconds as HH:MM:SS."""
    total = max(0, int(seconds))
    hours = total // 3600
    minutes = (total % 3600) // 60
    secs = total % 60
    return f"{hours:02d}:{minutes:02d}:{secs:02d}"
