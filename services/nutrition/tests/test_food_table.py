"""The food table and the sums made from it: IFCT's printed values, names across languages, and no guessed numbers."""

import json

import pytest

from services.nutrition import engine as engine_module
from services.nutrition.engine import NutritionEngine
from services.nutrition.foods import FoodIndex
from services.shared.llm import FakeLlm

INDEX = FoodIndex.load()
FOOD = {f["canonicalName"]: f for f in INDEX.foods}


@pytest.mark.parametrize("name,kj,protein,fat,carbs,fibre", [  # read off the printed book, Table 1, per 100 g
    ("rice", 1491, 7.94, 0.52, 78.24, 2.81),
    ("paneer", 1278, 18.86, 24.78, 2.41, 0),  # the digital copy has this row wrong
    ("khoya", 1322, 16.34, 20.62, 16.53, 0),
    ("bajra", 1456, 10.96, 5.43, 61.78, 11.49),
    ("egg", 564, 13.28, 9.15, 0, 0),
])
def test_ifct_values_are_the_books(name, kj, protein, fat, carbs, fibre):
    p = FOOD[name]["per100g"]
    assert FOOD[name]["dataSource"] == "IFCT"
    assert [p["calories"], p["proteinG"], p["fatG"], p["carbsG"], p["fiberG"]] == pytest.approx(
        [kj / 4.184, protein, fat, carbs + fibre, fibre], abs=0.01)


def test_a_recipe_is_plain_arithmetic_on_the_table():
    lines = ["200 g toor dal", "1 tbsp ghee", "1 medium onion"]
    grams = {"toor dal": 200, "ghee": 13, "onion": 110}
    out = NutritionEngine(INDEX).compute_recipe(lines, 4)["nutrition"]
    for key, places in (("calories", 0), ("proteinG", 1), ("fiberG", 1)):
        total = sum(FOOD[n]["per100g"][key] * g / 100 for n, g in grams.items())
        assert out["total"][key] == pytest.approx(total, abs=0.51 * 10**-places)
        assert out["perServing"][key] == pytest.approx(total / 4, abs=0.51 * 10**-places)
    assert out["method"] == "REFERENCE"


@pytest.mark.parametrize("said,food", [
    ("parwal", "pointed gourd"), ("chiku", "chikoo"), ("kulthi", "horse gram"), ("rohu", "rohu"), ("katla", "catla"),
    ("tinda", "tinda"), ("tondli", "tindora"), ("chaulai", "amaranth leaves"), ("matki", "moth beans"),
    ("singhara", "water chestnut"), ("bhindi", "okra"), ("bendakaya", "okra"), ("jeera", "cumin seeds"),
    ("masur dal", "masoor dal"), ("suran", "yam"), ("surmai", "surmai"), ("kaddu", "pumpkin"), ("lauki", "bottle gourd"),
    ("chilli flakes", "red chilli powder"), ("gehun", "whole wheat"), ("bathua", "bathua"), ("moringa", "drumstick leaves"),
])
def test_foods_are_found_by_their_local_names(said, food):
    assert INDEX.match(said).food["canonicalName"] == food


def test_no_name_belongs_to_two_foods():
    owner: dict[str, str] = {}
    for f in INDEX.foods:
        for n in {f["canonicalName"], *f["aliases"], *f.get("localNames", [])}:
            assert owner.setdefault(n, f["id"]) == f["id"], n


def test_unknown_values_are_blank_never_guessed():
    """A food without data counts nothing and is named, even when the AI offers numbers for it."""
    assert all(v is None for v in FOOD["dry mango powder"]["per100g"].values())
    assert "per100g" not in json.dumps(engine_module.SCHEMA)
    ai = FakeLlm(default={"lines": [
        {"index": 1, "isFood": True, "food": "dragon dust", "quantity": 1, "unit": "TSP", "grams": 5,
         "per100g": {"calories": 900, "proteinG": 50}},
        {"index": 2, "isFood": True, "food": "cashews", "quantity": 10, "unit": "PIECE", "grams": 99},
        {"index": 2, "isFood": True, "food": "unicorn nuts", "quantity": 10, "unit": "PIECE", "grams": 20}]})
    out = NutritionEngine(INDEX, ai).compute_recipe(["100 g rice", "some dragon dust", "kaju unicorn", "1 tsp amchur"], 1)
    n = out["nutrition"]
    assert n["total"]["calories"] == round(FOOD["rice"]["per100g"]["calories"] + FOOD["cashews"]["per100g"]["calories"] * 0.16)
    assert n["unmatched"] == ["dragon dust", "dry mango powder", "unicorn nuts"]
    assert n["method"] == "MIXED"
    alone = NutritionEngine(INDEX, ai).compute_recipe(["1 tsp amchur"], 1)["nutrition"]
    assert alone["total"]["calories"] is None and alone["method"] is None


def test_our_own_measures_beat_the_ais_weight():
    ai = FakeLlm(default={"lines": [{"index": 0, "isFood": True, "food": "chikoo", "quantity": 2, "unit": "PIECE", "grams": 999}]})
    assert NutritionEngine(INDEX, ai).compute_recipe(["do-teen chiku jaisa"], 1)["lines"][0]["grams"] == 240
