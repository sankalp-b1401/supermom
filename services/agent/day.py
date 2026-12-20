"""What the cook ate and where their goals stand, for one verified user (the agent's reads of F6 and F7).

Like book.py: plain functions over AppSync, every row checked to belong to the user. Dates are the cook's local days.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone

from services.goals.evaluate import evaluate
from services.goals.values import FACTS, amount, values_for
from services.reminders.schedule import ScheduleError, zone
from services.shared.appsync import gql
from services.shared.nutrients import MICROS

log = logging.getLogger("agent")
IST = timezone(timedelta(hours=5, minutes=30))
MAX_DAYS = 31
GOAL = "id ownerId title kind nutrientKey habitLabel target targetMax unit comparator period startDate endDate active"
MEALS = ["BREAKFAST", "LUNCH", "SNACK", "DINNER"]
PERIOD = {"DAILY": "today", "WEEKLY": "this week", "MONTHLY": "this month"}


def local_now(tz: str | None) -> datetime:
    now = datetime.now(timezone.utc)
    try:
        return now.astimezone(zone(tz)) if tz else now.astimezone(IST)
    except ScheduleError:
        return now.astimezone(IST)


def rounded(totals: dict | None) -> dict:
    """Totals as short numbers the model can read; micros only where there is some."""
    t = totals or {}
    out = {"calories": round(t.get("calories") or 0)}
    for key, name in (("proteinG", "protein_g"), ("carbsG", "carbs_g"), ("fatG", "fat_g"), ("fiberG", "fiber_g")):
        out[name] = round(t.get(key) or 0, 1)
    for key in MICROS:
        v = amount(t, key)
        if v:
            out[key.lower()] = round(v, 1)
    return out


def meal_text(i: dict) -> str:
    """"2 × Roti", "Rajma (1.5 servings)", "1 katori Dal"."""
    if i.get("kind") == "RECIPE":
        n = i.get("servings") or 1
        return f"{i['name']} ({n:g} serving{'s' if n > 1 else ''})"
    n, unit = i.get("quantity"), (i.get("unit") or "PIECE")
    if not n:
        return i["name"]
    return f"{n:g} × {i['name']}" if unit.startswith("PIECE") else f"{n:g} {unit.lower()} {i['name']}"


class Day:
    def __init__(self, user_id: str, now: datetime):
        self.user_id, self.now = user_id, now
        self.gaps: dict[str, dict] = {}  # nutrient goals still short, for the NUTRITION_GAP card

    @property
    def today(self) -> date:
        return self.now.date()

    def span(self, start: str | None, end: str | None) -> tuple[str, str]:
        """The asked days, tidied: today by default, never the future, at most a month."""
        def read(v: str | None, other: date) -> date:
            try:
                return date.fromisoformat(str(v)) if v else other
            except ValueError:
                raise ValueError("Give dates as YYYY-MM-DD.") from None

        last = min(read(end, self.today), self.today)
        first = min(read(start, last), last)
        return max(first, last - timedelta(days=MAX_DAYS - 1)).isoformat(), last.isoformat()

    def nutrition(self, start: str | None = None, end: str | None = None) -> list[dict]:
        """DailyNutrition rows with something logged, oldest first."""
        first, last = self.span(start, end)
        rows = gql(f"""query D($o: String!, $d: ModelStringKeyConditionInput) {{ dailyNutritionByOwnerDate(ownerId: $o,
                   date: $d, limit: 100) {{ items {{ ownerId date mealCount totals {{ {FACTS} }} }} }} }}""",
                   {"o": self.user_id, "d": {"between": [first, last]}})["dailyNutritionByOwnerDate"]["items"]
        rows = [r for r in rows if r and r.get("ownerId") == self.user_id and r.get("mealCount")]
        return sorted(rows, key=lambda r: r["date"])

    def meals(self, start: str | None = None, end: str | None = None) -> list[dict]:
        """Logged meals, oldest first."""
        first, last = self.span(start, end)
        rows = gql("""query M($o: String!, $d: ModelStringKeyConditionInput) { mealLogsByOwnerDate(ownerId: $o, date: $d,
                   limit: 200) { items { id ownerId date mealType eatenAt totals { calories proteinG }
                   items { kind recipeId name servings quantity unit } } } }""",
                   {"o": self.user_id, "d": {"between": [first, last]}})["mealLogsByOwnerDate"]["items"]
        rows = [r for r in rows if r and r.get("ownerId") == self.user_id]
        return sorted(rows, key=lambda r: (r["date"], r.get("eatenAt") or ""))

    def goals(self) -> list[dict]:
        """Each active goal with where it stands. Notes nutrient goals that are short, for the card."""
        rows = gql(f"query G($o: String!) {{ goalsByOwner(ownerId: $o, limit: 100) {{ items {{ {GOAL} }} }} }}",
                   {"o": self.user_id})["goalsByOwner"]["items"]
        today, out = self.today.isoformat(), []
        for g in rows:
            if not g or g.get("ownerId") != self.user_id or g.get("active") is False:
                continue
            if (g.get("startDate") or "") > today or (g.get("endDate") or "9999") < today:
                continue
            p = evaluate(g, values_for(g, self.today, gql), self.now)
            unit = g.get("unit") or ""
            out.append({
                "goal": g["title"], "rule": f"{g['comparator'].lower().replace('_', ' ')} {g['target']:g} {unit}".strip(),
                "period": PERIOD[g["period"]], "target": g["target"], "current": round(p["current"], 1), "remaining": round(p["remaining"], 1),
                "unit": unit, "expected_by_now": round(p["expectedByNow"], 1), "status": p["status"].lower(),
                **({"max": g["targetMax"]} if g.get("targetMax") else {}),
            })
            if g["kind"] == "NUTRIENT" and g["comparator"] != "AT_MOST" and p["remaining"] > 0:
                self.gaps[g["title"]] = {
                    "goalId": g["id"], "title": g["title"], "nutrientKey": g.get("nutrientKey"), "unit": unit,
                    "period": g["period"], "current": round(p["current"], 1), "target": g["target"],
                    "remaining": round(p["remaining"], 1)}
        return out

    def brief(self) -> list[str]:
        """Lines for the context card. Anything that fails to load is left out: the chat matters more."""
        lines = []
        try:
            yesterday = (self.today - timedelta(days=1)).isoformat()
            eaten = self.meals(yesterday)
            now = [m for m in eaten if m["date"] == self.today.isoformat()]
            if now:
                kcal = sum((m.get("totals") or {}).get("calories") or 0 for m in now)
                protein = sum((m.get("totals") or {}).get("proteinG") or 0 for m in now)
                lines.append(f"today so far: {round(kcal)} kcal · protein {round(protein)} g")
            for m in eaten[-4:]:
                day = "today" if m["date"] == self.today.isoformat() else "yesterday"
                foods = ", ".join(i["name"] for i in (m.get("items") or [])[:5] if i)
                lines.append(f"already logged: {m['mealType'].lower()} {day}: {foods}")
            if not now:
                lines.append("today so far: nothing logged")
        except Exception as e:  # noqa: BLE001
            log.warning("meals for the context card: %s", e)
        try:
            goals = self.goals()
            if goals:
                lines.append("goals: " + " · ".join(
                    f"{g['goal']} {g['current']:g} of {g['rule']} {g['period']} "
                    f"({g['status'].replace('_', ' ')})" for g in goals[:6]))
        except Exception as e:  # noqa: BLE001
            log.warning("goals for the context card: %s", e)
        self.gaps.clear()  # only goals the model looked up this turn get a card
        return lines


__all__ = ["Day", "local_now", "meal_text", "rounded"]
