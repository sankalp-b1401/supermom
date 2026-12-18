"""Where a goal's numbers come from: DailyNutrition for nutrient goals, check-ins for habits."""

from __future__ import annotations

from collections.abc import Callable
from datetime import date

from services.goals.evaluate import window
from services.meals.daily import micros_of

FACTS = "calories proteinG carbsG fatG fiberG sugarG sodiumMg micros"


def amount(totals: dict | None, key: str) -> float:
    """One nutrient of a day's totals, macro or micro; 0 if the day doesn't have it."""
    totals = totals or {}
    return float(totals.get(key) or micros_of(totals.get("micros")).get(key) or 0.0)


def values_for(goal: dict, today: date, gql: Callable[[str, dict], dict]) -> dict[str, float]:
    """Local date → amount, for the goal's current day, week or month."""
    between = {"between": [window(goal["period"], today)[0].isoformat(), today.isoformat()]}
    out: dict[str, float] = {}
    if goal["kind"] == "HABIT":
        rows = gql("""query C($g: ID!, $d: ModelStringKeyConditionInput) { checkInsByGoalDate(goalId: $g, date: $d,
                   limit: 1000) { items { ownerId date amount } } }""", {"g": goal["id"], "d": between})
        for r in rows["checkInsByGoalDate"]["items"]:
            if r and r.get("ownerId") == goal["ownerId"]:
                out[r["date"]] = out.get(r["date"], 0.0) + r["amount"]
        return out
    rows = gql(f"""query D($o: String!, $d: ModelStringKeyConditionInput) {{ dailyNutritionByOwnerDate(ownerId: $o,
               date: $d, limit: 100) {{ items {{ date mealCount totals {{ {FACTS} }} }} }} }}""",
               {"o": goal["ownerId"], "d": between})
    for r in rows["dailyNutritionByOwnerDate"]["items"]:
        if r and r.get("mealCount"):
            out[r["date"]] = amount(r.get("totals"), goal.get("nutrientKey") or "")
    return out
