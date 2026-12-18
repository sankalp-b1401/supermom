"""F7 GoalEvaluator: where a goal stands right now (plan §F7).

The same rules run in the app (src/lib/goal-progress.ts), so a goal shows at once after a log or a check-in, offline
too. tests/cases.json holds the shared examples both versions must pass: change the rules in both, and there.

`values` maps a local date to that day's amount: the nutrient's total from DailyNutrition, or the sum of the habit's
check-ins. A missing date means nothing was logged that day, which is different from 0.
"""

from __future__ import annotations

import calendar
from datetime import date, datetime, timedelta

# How many windows back a streak is followed.
LOOKBACK = {"DAILY": 60, "WEEKLY": 26, "MONTHLY": 12}
# Nobody eats at 4 AM: a day's target is spread over waking hours, so a morning never starts "behind".
DAY_STARTS, DAY_ENDS = 7 * 60, 22 * 60
PACE = 0.8  # at least this share of what's expected by now counts as on track
EPS = 1e-6


def window(period: str, day: date) -> tuple[date, date]:
    """First and last day of the period `day` is in. Weeks start on Monday."""
    if period == "WEEKLY":
        start = day - timedelta(days=day.weekday())
        return start, start + timedelta(days=6)
    if period == "MONTHLY":
        return day.replace(day=1), day.replace(day=calendar.monthrange(day.year, day.month)[1])
    return day, day


def history_start(period: str, day: date) -> date:
    """The earliest day the evaluator looks at, for loading values."""
    start = window(period, day)[0]
    for _ in range(LOOKBACK[period]):
        start = window(period, start - timedelta(days=1))[0]
    return start


def _sum(values: dict[str, float], start: date, end: date) -> float | None:
    """Total over the window, or None if no day in it has anything."""
    found, total, d = False, 0.0, start
    while d <= end:
        v = values.get(d.isoformat())
        if v is not None:
            found, total = True, total + v
        d += timedelta(days=1)
    return total if found else None


def _met(goal: dict, amount: float | None) -> bool:
    """Was a finished window a success? An empty one never is, even for "at most" goals: not logging isn't eating less."""
    if amount is None:
        return False
    if goal["comparator"] == "AT_MOST":
        return amount <= goal["target"] + EPS
    if amount < goal["target"] - EPS:
        return False
    return goal["comparator"] != "RANGE" or amount <= (goal.get("targetMax") or goal["target"]) + EPS


def evaluate(goal: dict, values: dict[str, float], now: datetime) -> dict:
    """`now` is the user's local time. → {current, target, remaining, expectedByNow, status, streak, windowStart,
    windowEnd}."""
    today, target = now.date(), float(goal["target"])
    start, end = window(goal["period"], today)
    current = _sum(values, start, today) or 0.0
    awake = (now.hour * 60 + now.minute - DAY_STARTS) / (DAY_ENDS - DAY_STARTS)
    share = ((today - start).days + min(1.0, max(0.0, awake))) / ((end - start).days + 1)
    expected = target * share

    ceiling = {"AT_MOST": target, "RANGE": goal.get("targetMax") or target}.get(goal["comparator"])
    if ceiling is not None and current > ceiling + EPS:
        status = "OVER"
    elif goal["comparator"] != "AT_MOST" and current >= target - EPS:
        status = "ACHIEVED"
    elif goal["comparator"] == "AT_MOST" or current >= expected * PACE - EPS:
        status = "ON_TRACK"
    else:
        status = "BEHIND"

    streak = 1 if status == "ACHIEVED" else 0  # the current window counts only once achieved
    since = goal.get("startDate") or ""
    w = start
    for _ in range(LOOKBACK[goal["period"]]):
        w, w_end = window(goal["period"], w - timedelta(days=1))
        if w_end.isoformat() < since or not _met(goal, _sum(values, w, w_end)):
            break
        streak += 1
    return {"current": round(current, 2), "target": target, "remaining": round(max(0.0, target - current), 2),
            "expectedByNow": round(expected, 2), "status": status, "streak": streak,
            "windowStart": start.isoformat(), "windowEnd": end.isoformat()}
