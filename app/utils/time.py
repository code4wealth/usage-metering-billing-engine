"""UTC calendar-month boundaries; the end is exclusive."""

from calendar import monthrange
from datetime import UTC, datetime, timedelta


def month_bounds(at: datetime) -> tuple[datetime, datetime]:
    start = at.astimezone(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    days = monthrange(start.year, start.month)[1]
    return start, start + timedelta(days=days)
