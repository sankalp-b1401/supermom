"""The same food on two ingredient lines: finding the pairs, and making one line of them.

The agent decides from the steps whether two lines are one use said twice or two uses to add up. The numbers are worked
out here, with the food table's measures (1 tbsp butter = 14 g), so the AI never does the sum.
"""

from __future__ import annotations

import re
from functools import lru_cache
from itertools import combinations

from services.nutrition.foods import FoodIndex
from services.nutrition.measures import grams_for
from services.recipe_agent import rules, wording

SPOONS = {"TSP": 1, "TBSP": 3, "CUP": 48}
METRIC = {"G": ("G", 1), "KG": ("G", 1000), "ML": ("ML", 1), "L": ("ML", 1000)}
WORDS = {"G": "g", "KG": "kg", "ML": "ml", "L": "L", "PIECE": "", "PIECE_SMALL": "small", "PIECE_MEDIUM": "medium",
         "PIECE_LARGE": "large"}


def unit_word(unit: str | None) -> str:
    return WORDS.get(unit, (unit or "").lower().replace("_", " "))


@lru_cache(maxsize=1)
def _foods() -> FoodIndex:
    return FoodIndex.load()


def food(line: dict) -> dict | None:
    """The line's food in the table, by its exact name or one of its other names (makhan is butter)."""
    for name in (line.get("name"), line.get("canonicalName")):
        hit = _foods().exact(name) if name else None
        if hit and hit.food.get("category") != "dish":
            return hit.food
    return None


def _words(line: dict) -> set[str]:
    return rules._stems(f"{line.get('name') or ''} {line.get('canonicalName') or ''}")


def alike(a: dict, b: dict) -> bool:
    """Perhaps the same food. Only a hint: chilli flakes and chilli powder share a row in the table."""
    if rules.same_food(a, b):
        return True
    one, two = food(a), food(b)
    if one and two:
        return one["id"] == two["id"]
    names = [rules._stems(x.get("name") or "") for x in (a, b)]
    return bool(names[0] and names[1]) and (names[0] <= names[1] or names[1] <= names[0])  # butter, unsalted butter


def possible(lines: list[dict]) -> list[list[int]]:
    """Pairs of line numbers (from 1) that may be the same food."""
    return [[a, b] for (a, x), (b, y) in combinations(enumerate(lines, 1), 2) if alike(x, y)]


def _neat(q: float) -> bool:
    return abs(q - round(q)) < 0.01 or wording.fraction_text(q)[-1] in wording.UNI


def _total(lines: list[dict]) -> tuple[float, str | None] | None:
    """All the amounts as one, or None where that would be a guess."""
    units = [x.get("unit") for x in lines]
    amounts = [x["quantity"] for x in lines]
    if len({u or "PIECE" for u in units}) == 1:
        return sum(amounts), units[0]
    if all(u in SPOONS for u in units):
        tsp = sum(q * SPOONS[u] for q, u in zip(amounts, units))
        for u in sorted(set(units), key=SPOONS.get, reverse=True):
            if _neat(tsp / SPOONS[u]):
                return tsp / SPOONS[u], u
        return tsp, "TSP"
    if all(u in METRIC for u in units) and len({METRIC[u][0] for u in units}) == 1:
        total, unit = sum(q * METRIC[u][1] for q, u in zip(amounts, units)), METRIC[units[0]][0]
        return (total / 1000, {"G": "KG", "ML": "L"}[unit]) if total >= 1000 else (total, unit)
    row = next((f for f in map(food, lines) if f), None)
    if not row:
        return None
    grams = 0.0
    for q, u in zip(amounts, units):
        g, estimated = grams_for(row, q, u)
        if g is None or estimated:
            return None
        grams += g
    return float(round(grams)) if grams >= 10 else round(grams, 1), "G"


def merge(lines: list[dict], keep: int, add: bool) -> dict | str:
    """One line from several: `lines[keep]`, with the amounts added up if `add`. → the line, or why it can't be done."""
    base = dict(lines[keep])
    known = [food(x) for x in lines]
    for a, b in combinations(range(len(lines)), 2):
        if known[a] and known[b] and known[a]["id"] != known[b]["id"] and not _words(lines[a]) & _words(lines[b]):
            return f"{lines[a]['name']} and {lines[b]['name']} are different foods. Leave both."
    if not add:
        if base.get("quantity") is None and any(x.get("quantity") is not None for x in lines):
            return "Keep the line that has an amount."
        return base
    if any(x.get("quantity") is None or not wording.amount_in(x["raw"])[2] for x in lines):
        return "These can't be added up: one has no exact amount. Keep one line, or leave both."
    total = _total(lines)
    if not total:
        return "These amounts can't be added up: their units don't convert for this food. Leave both lines."
    q, unit = total
    preparation = base.get("preparation")
    base.update(quantity=q, unit=unit, raw=" ".join(x for x in (wording.fraction_text(q), unit_word(unit), base["name"]) if x)
                + (f", {preparation}" if preparation else ""))
    base.pop("amountNotNeeded", None)
    return base


def signature(lines: list[dict]) -> str:
    """What a review has looked at: the foods, and the amounts of those that may be duplicates."""
    again = {n for pair in possible(lines) for n in pair}
    return " | ".join(sorted(x["raw"] if n in again else x["name"] for n, x in enumerate(lines, 1)))


__all__ = ["merge", "possible", "signature", "unit_word"]
