"""Food that looks like several meals is the cook's to share out, and nothing in the diary is offered again."""

from __future__ import annotations

import json

import pytest

from services.agent import actions, prompt, tools, turn
from services.agent.tests.test_tools import ME, OTHER, kit, world  # noqa: F401

DAY = "20 rotis, 3 bananas"


def ask(world, k=None, **args):
    k = k or kit()
    out = tools.call(k, "propose_meal_log", {"foods": DAY, **args})
    assert "error" not in out, out
    world.rows["ChatMessage"]["m1"] = {"id": "m1", "ownerId": ME, "conversationId": "c1", "role": "ASSISTANT",
                                       "cards": [turn.saved(k.cards[0])]}
    return k.cards[0]


def test_a_days_food_gets_the_split_card(world):
    assert ask(world)["type"] == "MEAL_SPLIT" and world.rows["MealLog"] == {}
    assert ask(world, one_meal=True, meal_type="LUNCH")["type"] == "MEAL_LOG_CONFIRM"
    assert ask(world, foods="2 rotis")["type"] == "MEAL_LOG_CONFIRM"
    assert ask(world, foods="2 rotis", several_meals=True)["type"] == "MEAL_SPLIT"


def test_a_meal_nobody_named_is_owned_up_to(world):
    out = tools.call(kit(), "propose_meal_log", {"foods": "2 rotis"})
    assert out["meal"] == "LUNCH" and "time" in out["meal_guessed"]  # it is 12:30


def test_split_logs_each_meal_once_with_its_share(world):
    card = ask(world)
    total = card["data"]["totals"]["calories"]
    meals = {"DINNER": [8, 0], "LUNCH": [12, 3], "SNACK": [0, 0]}
    for _ in range(2):
        out = actions.confirm(ME, card["actionId"], meals) if world.rows["PendingAction"] else out
    assert out["meals"] == {"LUNCH": [12, 3], "DINNER": [8, 0]}
    logs = {m["mealType"]: m for m in world.rows["MealLog"].values()}
    assert set(logs) == {"LUNCH", "DINNER"}
    assert [i["quantity"] for i in logs["LUNCH"]["items"]] == [12, 3] and len(logs["DINNER"]["items"]) == 1
    assert sum(m["totals"]["calories"] for m in logs.values()) == pytest.approx(total, abs=3)
    assert isinstance(json.loads(logs["LUNCH"]["items"][0]["nutrition"]["micros"]), dict)
    saved = world.rows["ChatMessage"]["m1"]["cards"][0]
    assert saved["state"] == "CONFIRMED" and json.loads(saved["data"])["meals"] == out["meals"]
    assert "lunch: 12 Rotis, 3 Bananas; dinner: 8 Rotis" in prompt.cards_so_far([{"cards": [saved]}])[0]
    with pytest.raises(actions.ActionGone):
        actions.confirm(ME, card["actionId"], meals)
    assert len(world.rows["MealLog"]) == 2


def test_all_in_one_meal(world):
    card = ask(world)
    actions.confirm(ME, card["actionId"], {"DINNER": [20, 3]})
    assert [m["mealType"] for m in world.rows["MealLog"].values()] == ["DINNER"]


@pytest.mark.parametrize("meals", [None, {}, {"BRUNCH": [20, 3]}, {"LUNCH": [10, 3]}, {"LUNCH": [20, 3], "DINNER": [1, 0]},
                                   {"LUNCH": [20]}, {"LUNCH": [21, 3], "DINNER": [-1, 0]}, {"LUNCH": ["20", 3]}])
def test_a_split_that_does_not_add_up_logs_nothing(world, meals):
    card = ask(world)
    with pytest.raises(ValueError):
        actions.confirm(ME, card["actionId"], meals)
    with pytest.raises(actions.ActionGone):
        actions.confirm(OTHER, card["actionId"], {"LUNCH": [20, 3]})
    assert world.rows["MealLog"] == {}


@pytest.fixture
def lunch(world):
    world.rows["MealLog"]["l1"] = {"id": "l1", "ownerId": ME, "date": "2026-12-20", "mealType": "LUNCH", "items": [
        {"kind": "FOOD", "name": "Rotis", "quantity": 2, "unit": "PIECE"}], "totals": {"calories": 162}}
    return world


def test_logged_meals_are_shown_and_never_offered_again(lunch):
    k = kit()
    out = tools.call(k, "show_logged_meals", {})
    assert k.cards == [{"type": "MEALS_LOGGED", "data": {"date": "2026-12-20", "meals": [
        {"mealType": "LUNCH", "foods": ["2 × Rotis"], "calories": 162}]}}] and "ALREADY" in out["note"]
    for args in ({"meal_type": "LUNCH", "foods": "1 roti"}, {"meal_type": "DINNER", "foods": "2 rotis"}, {"foods": "2 rotis"}):
        assert "Already in their diary" in tools.call(kit(), "propose_meal_log", args)["error"]
    assert "error" not in tools.call(kit(), "propose_meal_log", {"meal_type": "DINNER", "foods": "3 rotis"})
    assert "error" not in tools.call(kit(), "propose_meal_log", {"meal_type": "DINNER", "foods": "2 rotis", "eaten_again": True})


def test_nothing_logged_yet(world):
    k = kit()
    assert tools.call(k, "show_logged_meals", {})["logged"] == "nothing yet" and k.cards[0]["data"]["meals"] == []
