from datetime import UTC, datetime, timedelta
from pydantic import AwareDatetime, BaseModel


def wall_now() -> datetime:
    return datetime.now(UTC)


class FixtureClock(BaseModel, frozen=True):
    now: AwareDatetime

    def advance(self, delta: timedelta):
        return FixtureClock(now=self.now + delta)
