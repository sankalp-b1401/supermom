"""Seasonal produce and festivals for the cook's part of India (plan §F10), from data/seed. The app reads the same
files for the Winter Kitchen card (src/lib/seasonal.ts).

"In season" is worked out when asked, never saved on a recipe: a tag would be wrong a few months later.
"""

from __future__ import annotations

import json
import re
from datetime import date
from functools import lru_cache
from pathlib import Path

SEED = Path(__file__).resolve().parents[2] / "data" / "seed"
SOON_DAYS = 14


@lru_cache(maxsize=None)
def _load(name: str) -> dict:
    return json.loads((SEED / name).read_text(encoding="utf-8"))


def season(month: int) -> str:
    if month in (12, 1, 2):
        return "winter"
    if month in (3, 4, 5):
        return "summer"
    return "monsoon" if month in (6, 7, 8, 9) else "post-monsoon (autumn)"


def region(home_cuisine: str | None) -> str | None:
    """Which parts of India their home cuisines ("Punjabi, Gujarati") belong to: "north, west"; None when not known."""
    known = _load("seasonal_produce.json")["regions"]
    return ", ".join(dict.fromkeys(known[c] for c in (home_cuisine or "").split(", ") if c in known)) or None


def _here(entry: dict, where: str | None) -> bool:
    return where is None or not entry.get("regions") or any(w in entry["regions"] for w in where.split(", "))


def produce(today: date, where: str | None = None) -> list[dict]:
    """What is in season, things special to the region first."""
    found = [p for p in _load("seasonal_produce.json")["produce"] if today.month in p["months"] and _here(p, where)]
    return sorted(found, key=lambda p: not (where and p.get("regions")))


def festivals(today: date, where: str | None = None, days: int = SOON_DAYS) -> list[dict]:
    """Festivals from today up to `days` ahead, soonest first."""
    out = []
    for f in _load("festivals_2026_27.json")["festivals"]:
        away = (date.fromisoformat(f["date"]) - today).days
        if 0 <= away <= days and _here(f, where):
            out.append({**f, "days_away": away})
    return sorted(out, key=lambda f: f["days_away"])


def in_season(lines: list[str], today: date, where: str | None = None) -> list[str]:
    """Names of the seasonal produce these ingredient lines use."""
    processed = re.compile(rf"\b({'|'.join(_load('seasonal_produce.json')['processed'])})\b")  # "corn flour"
    text = "\n".join(x for x in map(str.lower, lines) if not processed.search(x))
    return [p["name"] for p in produce(today, where)
            if any(re.search(rf"\b{re.escape(m)}(s|es)?\b", text) for m in p["match"])]


def context(today: date, home_cuisine: str | None = None) -> dict:
    """What get_seasonal_context tells the agent."""
    where = region(home_cuisine)
    return {
        "season": season(today.month),
        "region": where or "not known, so this is for all of India",
        "festivals": [{"name": f["name"], "date": f["date"], "days_away": f["days_away"], "dishes": f["dishes"],
                       **({"note": f["note"]} if f.get("note") else {})} for f in festivals(today, where)],
        "produce": [{"name": p["name"], "local_name": p.get("local"), "dish_idea": p["dish"]}
                    if p.get("local") else {"name": p["name"], "dish_idea": p["dish"]} for p in produce(today, where)],
    }
