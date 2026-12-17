"""Amount → grams. A food's own household measures first (1 cup milk = 244 g), then derived ones
(1 tbsp = 3 tsp), then defaults for its kind of food (a cup of flour ≈ 120 g). Anything not from the food's own
measures is flagged as an estimated weight.
"""

from __future__ import annotations

# Typical weights per unit by kind of food, used only when the food has no measure of its own.
CATEGORY_DEFAULTS: dict[str, dict[str, float]] = {
    "veg": {"CUP": 150, "TBSP": 10, "TSP": 3, "PIECE": 100, "HANDFUL": 50},
    "leafy": {"CUP": 30, "TBSP": 2, "HANDFUL": 25, "BUNCH": 200},
    "herb": {"CUP": 16, "TBSP": 1, "TSP": 0.3, "HANDFUL": 10, "BUNCH": 50, "SPRIG": 1},
    "fruit": {"CUP": 150, "TBSP": 10, "PIECE": 120},
    "nut": {"CUP": 140, "TBSP": 9, "TSP": 3, "HANDFUL": 28, "PIECE": 1.5},
    "grain": {"CUP": 185, "TBSP": 12, "TSP": 4, "PIECE": 40},
    "flour": {"CUP": 120, "TBSP": 8, "TSP": 2.6},
    "legume": {"CUP": 200, "TBSP": 12, "TSP": 4},
    "dairy": {"CUP": 240, "TBSP": 15, "TSP": 5, "PIECE": 20},
    "egg": {"PIECE": 50},
    "meat": {"CUP": 140, "PIECE": 50},
    "fish": {"CUP": 140, "PIECE": 100},
    "fat": {"CUP": 218, "TBSP": 13.6, "TSP": 4.5},
    "spice": {"TSP": 2.5, "TBSP": 7.5, "PINCH": 0.3, "PIECE": 0.5},
    "sweet": {"CUP": 200, "TBSP": 12.5, "TSP": 4.2, "PIECE": 10},
    "liquid": {"CUP": 240, "TBSP": 15, "TSP": 5},
    "sauce": {"CUP": 250, "TBSP": 16, "TSP": 5.3},
    "misc": {"CUP": 200, "TBSP": 12, "TSP": 4},
    "dish": {"CUP": 200, "KATORI": 150, "BOWL": 250, "PLATE": 300, "GLASS": 250, "PIECE": 100},
}
UNIVERSAL = {"PINCH": 0.3, "INCH": 6, "CLOVE": 3, "SLICE": 25, "SPRIG": 1, "HANDFUL": 25, "BUNCH": 100, "PACKET": 100}

# How units relate, for deriving one measure from another the food has.
RELATED = {
    "TBSP": [("TSP", 3)],
    "TSP": [("TBSP", 1 / 3)],
    "CUP": [("TBSP", 16)],
    "KATORI": [("CUP", 0.625)],
    "BOWL": [("CUP", 1.05), ("KATORI", 1.7)],
    "GLASS": [("CUP", 1.04)],
    "PIECE": [("PIECE_MEDIUM", 1)],
    "PIECE_MEDIUM": [("PIECE", 1)],
    "PIECE_SMALL": [("PIECE_MEDIUM", 0.65), ("PIECE", 0.65)],
    "PIECE_LARGE": [("PIECE_MEDIUM", 1.35), ("PIECE", 1.35)],
}


def grams_for(food: dict | None, quantity: float | None, unit: str | None) -> tuple[float | None, bool]:
    """Returns (grams, estimated). (None, True) when the amount can't be worked out at all."""
    if quantity is None or unit is None or unit == "TO_TASTE":
        return None, True
    unit = unit.upper()
    if unit == "G":
        return quantity, False
    if unit == "KG":
        return quantity * 1000, False
    measures: dict[str, float] = (food or {}).get("householdMeasures") or {}
    if unit in ("ML", "L"):
        per_ml = measures.get("ML")
        if per_ml is None and measures.get("CUP") and (food or {}).get("category") in ("liquid", "dairy", "fat", "sauce"):
            per_ml = measures["CUP"] / 240
        ml = quantity * (1000 if unit == "L" else 1)
        return ml * (per_ml or 1.0), per_ml is None
    if unit in measures:
        return quantity * measures[unit], False
    for other, factor in RELATED.get(unit, []):
        if other in measures:
            return quantity * measures[other] * factor, False
    defaults = CATEGORY_DEFAULTS.get((food or {}).get("category", ""), {})
    for u in [unit, *[o for o, _ in RELATED.get(unit, [])]]:
        if u in defaults:
            factor = 1.0 if u == unit else dict(RELATED[unit])[u]
            return quantity * defaults[u] * factor, True
    if unit in UNIVERSAL:
        return quantity * UNIVERSAL[unit], True
    if unit.startswith("PIECE"):
        return None, True
    return None, True
