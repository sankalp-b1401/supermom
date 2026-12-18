"""Nutrition for a recipe that isn't saved yet (an import's draft, a recipe the agent wrote)."""

from __future__ import annotations

import json


def add_nutrition(recipe: dict) -> None:
    """Fills in the recipe's `nutrition`, `dietFlags` and each ingredient's matched food and weight. May raise: a recipe
    is still useful without numbers, so callers save it anyway."""
    from services.nutrition.handler import engine

    result = engine().compute_recipe([i["raw"] for i in recipe["ingredients"]], recipe["servings"], recipe["title"])
    for ing, line in zip(recipe["ingredients"], result["lines"]):
        if line.get("skipped"):
            continue
        for k in ("canonicalName", "grams", "gramsEstimated", "foodItemId"):
            if line.get(k) is not None:
                ing[k] = line[k]
    n = result["nutrition"]
    facts = lambda f: {**f, "micros": json.dumps(f.get("micros") or {})}  # noqa: E731 (AWSJSON as a string)
    recipe["nutrition"] = {"perServing": facts(n["perServing"]), "total": facts(n["total"]),
                           "confidence": n["confidence"], "method": n["method"], "unmatched": n["unmatched"]}
    recipe["dietFlags"] = result["dietFlags"]
