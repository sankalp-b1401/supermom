"""F8: a reminder's schedule → EventBridge Scheduler expressions (plan §F8 "Schedule mapping examples").

Every type becomes a list of clock times, and times that share a minute share one cron expression:
every 2 h from 09:00 to 21:00 is cron(0 9,11,13,15,17,19,21 * * ? *); every 90 min needs two expressions.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone, tzinfo

QUIET_FROM, QUIET_TO = 22 * 60, 7 * 60  # interval reminders never fire at night
MIN_INTERVAL = 30
MAX_TIMES = 8
DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]
TIME = re.compile(r"([01]\d|2[0-3]):([0-5]\d)")


class ScheduleError(ValueError):
    """Something in the schedule can't be used. The message is shown to the person."""


def zone(name: str | None) -> tzinfo:
    from zoneinfo import ZoneInfo

    try:
        return ZoneInfo(name or "")
    except (ValueError, OSError, KeyError):  # ZoneInfoNotFoundError is a KeyError
        pass
    try:  # a machine without system time zones: dateutil (it comes with boto3) carries its own copy
        from dateutil.zoneinfo import get_zonefile_instance
        found = get_zonefile_instance().get(name)
    except ImportError:
        found = None
    if found is None:
        raise ScheduleError("That time zone isn't one I know.")
    return found


def minutes(text: str | None) -> int:
    m = TIME.fullmatch(text or "")
    if not m:
        raise ScheduleError("Times look like 18:00.")
    return int(m[1]) * 60 + int(m[2])


def _cron(times: list[int], days: list[int] | None = None) -> list[str]:
    by_minute: dict[int, list[int]] = {}
    for t in sorted(set(times)):
        by_minute.setdefault(t % 60, []).append(t // 60)
    when = f"? * {','.join(DAYS[d - 1] for d in days)} *" if days else "* * ? *"
    return [f"cron({m} {','.join(map(str, hours))} {when})" for m, hours in sorted(by_minute.items())]


def at(when: datetime) -> str:
    """A one-time expression, always in UTC."""
    return f"at({when.astimezone(timezone.utc):%Y-%m-%dT%H:%M:%S})"


def expressions(spec: dict, now: datetime) -> list[str]:
    """Validates a ScheduleSpec and returns its expressions. Crons are in the reminder's time zone, at() is in UTC."""
    kind = spec.get("type")
    if kind == "ONCE":
        try:
            when = datetime.fromisoformat((spec.get("at") or "").replace("Z", "+00:00"))
        except ValueError:
            raise ScheduleError("Pick a date and time.") from None
        if when.tzinfo is None:
            when = when.replace(tzinfo=timezone.utc)
        if when <= now:
            raise ScheduleError("That time has already passed.")
        return [at(when)]
    if kind == "INTERVAL":
        step = spec.get("intervalMinutes") or 0
        if step < MIN_INTERVAL:
            raise ScheduleError(f"Leave at least {MIN_INTERVAL} minutes between reminders.")
        start, end = minutes(spec.get("windowStart")), minutes(spec.get("windowEnd"))
        if end <= start:
            raise ScheduleError("The end time should be after the start time.")
        times = [t for t in range(start, end + 1, step) if QUIET_TO <= t < QUIET_FROM]
        if not times:
            raise ScheduleError("Those hours are all at night. I keep quiet from 22:00 to 07:00.")
        return _cron(times)
    if kind in ("DAILY", "WEEKLY"):
        times = [minutes(t) for t in spec.get("times") or []]
        if not times:
            raise ScheduleError("Pick a time.")
        if len(times) > MAX_TIMES:
            raise ScheduleError(f"{MAX_TIMES} times a day is plenty.")
        days = None
        if kind == "WEEKLY":
            days = sorted(set(spec.get("daysOfWeek") or []))
            if not days or days[0] < 1 or days[-1] > 7:
                raise ScheduleError("Pick at least one day.")
        return _cron(times, days)
    raise ScheduleError("Pick how often to remind you.")


def snooze_until(now: datetime, mins: int) -> datetime:
    return now + timedelta(minutes=max(5, min(mins, 24 * 60)))
