"""Golden recipes (plan F4): the engine, reading the recipe text, must land within ±15 % of the values from
hand-weighed ingredients. Runs offline (rules only); set RUN_LIVE_AI=1 to also run with the AI normaliser.

The expected values come from the weights a cook would put on a scale (the "weighed" lists), multiplied by the
same reference table. So the test checks reading, unit conversion and matching, independently of the measures
table the engine uses.
"""

import json
import os
from pathlib import Path

import pytest

from services.nutrition.engine import NutritionEngine
from services.nutrition.foods import FoodIndex

GOLDEN = json.loads(Path(__file__).with_name("golden_recipes.json").read_text(encoding="utf-8"))
INDEX = FoodIndex.load()
BY_NAME = {f["canonicalName"]: f for f in INDEX.foods}
TOLERANCE = 0.15
ABS_FLOOR = {"calories": 20, "proteinG": 1.5, "carbsG": 3, "fatG": 1.5}  # small values: allow a few grams


def expected(recipe: dict) -> dict:
    out = {k: 0.0 for k in ABS_FLOOR}
    for name, grams in recipe["weighed"]:
        per = BY_NAME[name]["per100g"]
        for k in out:
            out[k] += (per.get(k) or 0) * grams / 100
    return {k: v / recipe["servings"] for k, v in out.items()}


def check(result: dict, recipe: dict) -> list[str]:
    want, got = expected(recipe), result["nutrition"]["perServing"]
    errors = []
    for k, w in want.items():
        g = got.get(k) or 0
        if abs(g - w) > max(TOLERANCE * w, ABS_FLOOR[k]):
            errors.append(f"{k}: got {g:.1f}, expected {w:.1f}")
    return errors


@pytest.mark.parametrize("recipe", GOLDEN, ids=[r["title"] for r in GOLDEN])
def test_golden_rules_only(recipe):
    result = NutritionEngine(INDEX, llm=None).compute_recipe(recipe["lines"], recipe["servings"], recipe["title"])
    unmatched = result["nutrition"]["unmatched"]
    unmatched = [n for n in unmatched if BY_NAME.get(n, {}).get("per100g", {}).get("calories", 0) is not None]  # known blanks
    assert not unmatched, f"lines the rules could not read: {unmatched}"
    errors = check(result, recipe)
    assert not errors, "; ".join(errors)


def test_golden_names_exist():
    for r in GOLDEN:
        for name, _ in r["weighed"]:
            assert name in BY_NAME, f"{r['title']}: '{name}' is not in foods.json"


def test_typical_indian_recipe_confidence():
    """Plan 'done when': a typical Indian recipe gets confidence ≥ 0.7."""
    engine = NutritionEngine(INDEX, llm=None)
    scores = [engine.compute_recipe(r["lines"], r["servings"])["nutrition"]["confidence"] for r in GOLDEN]
    scores.sort()
    median = scores[len(scores) // 2]
    assert median >= 0.7, f"median confidence {median}"


MESSY = json.loads(Path(__file__).with_name("messy_recipes.json").read_text(encoding="utf-8"))


@pytest.mark.skipif(os.environ.get("RUN_LIVE_AI") != "1", reason="set RUN_LIVE_AI=1 to call the AI provider")
@pytest.mark.parametrize("recipe", MESSY, ids=[r["title"] for r in MESSY])
def test_messy_recipes_with_live_ai(recipe):
    """Hinglish lines the rules can't read alone: the AI normaliser has to fill the gaps. Looser (±25 %),
    since amounts like "thoda sa" are guesses by nature."""
    from services import devenv
    from services.shared import llm

    devenv.load()
    result = NutritionEngine(INDEX, llm=llm.llm()).compute_recipe(recipe["lines"], recipe["servings"])
    want, got = expected(recipe), result["nutrition"]["perServing"]
    errors = [f"{k}: got {got.get(k)}, expected {w:.1f}" for k, w in want.items()
              if abs((got.get(k) or 0) - w) > max(0.25 * w, ABS_FLOOR[k] * 2)]
    assert not errors, "; ".join(errors)
