"""Plans ask first (kitchen card, what had to be done earlier), and only the cook changes the kitchen."""

from __future__ import annotations

import json

import pytest

from services.agent import actions, kitchen, private, prompt, store, tools, turn
from services.agent.tests.test_tools import HAVE, ME, OTHER, kit, world  # noqa: F401

RAJMA = [{"name": "Rajma", "recipe_id": "r1"}]


def plan(k, **more):
    return tools.call(k, "plan_cooking_schedule", {"dishes": RAJMA, "prerequisites": [], **more})


def test_a_kitchen_that_is_filled_in_and_enough_is_not_asked_about(world):
    k = kit()
    assert "timeline" in plan(k) and [c["type"] for c in k.cards] == ["COOKING_TIMELINE"]
    k = kit()
    assert "No kitchen card" in tools.call(k, "get_kitchen", {"needs": ["burners", "pressureCooker"]})["now"] and k.cards == []


@pytest.mark.parametrize("kitchen_", [
    {"burners": 2},  # not filled in
    {"burners": 2, "pressureCooker": False},  # says they have none, and rajma needs one
    {"pressureCooker": True},
    {"cooktop": "none", "burners": 0, "pressureCooker": True},
])
def test_doubt_brings_up_the_one_kitchen_card(world, kitchen_):
    k = kit(kitchen=kitchen_)
    assert "no_timeline_yet" in plan(k) and k.cards[0]["data"] == {"ask": kitchen.FIELDS, "kitchen": kitchen_}


def test_a_plan_waits_for_what_is_in_doubt(world):
    k = kit(kitchen=None)
    out = plan(k)
    assert "no_timeline_yet" in out and [c["type"] for c in k.cards] == ["KITCHEN_CHECK"]
    assert k.cards[0]["data"] == {"ask": kitchen.FIELDS, "kitchen": {}}
    assert "no_timeline_yet" in plan(k) and len(k.cards) == 1  # trying again in the same turn changes nothing
    k = kit(kitchen=None)
    k.kitchen_shown = set(kitchen.FIELDS)
    assert "timeline" in plan(k) and k.cards[0]["type"] == "COOKING_TIMELINE"


def test_unmet_prerequisites_are_asked_then_respected(world):
    need = {"need": "Rajma soaked", "time_needed": "6 to 8 hours"}
    k = kit()
    out = plan(k, kitchen=HAVE, prerequisites=[{**need, "status": "NOT_ASKED"}])
    assert "prerequisites_card_shown" in out and "kitchen_card_shown" not in out
    assert k.cards[0]["type"] == "PREREQUISITES"
    assert k.cards[0]["data"] == {"items": [{"need": "Rajma soaked", "time": "6 to 8 hours"}]}
    k = kit()
    k.needs = {"Rajma soaked": True}  # answered on the card: never asked twice, however it is worded
    assert "timeline" in plan(k, prerequisites=[{"need": "Soaked rajma", "status": "NOT_ASKED"}])
    k.needs = {"Rajma soaked": False}
    assert "Replace" in plan(k, prerequisites=[{**need, "status": "NOT_ASKED"}])["error"]
    assert "Replace" in plan(kit(), kitchen=HAVE, prerequisites=[{**need, "status": "NOT_AVAILABLE"}])["error"]
    assert "timeline" in plan(kit(), kitchen=HAVE, prerequisites=[{**need, "status": "CONFIRMED"}])
    both = plan(kit(kitchen=None), prerequisites=[{**need, "status": "NOT_ASKED"}])
    assert "prerequisites_card_shown" in both and "kitchen_card_shown" in both


def test_an_impossible_plan_shows_no_timeline(world):
    k = kit()
    out = plan(k, kitchen=HAVE, ready_by="12:40")
    assert out["possible"] is False and out["minutes_needed"] == 45 and k.cards == []


def test_no_cooktop_means_no_burners():
    have, _ = tools.equipment({"kitchen": {"cooktop": "none", "burners": 0, "pressureCooker": False}}, None)
    assert have["BURNER"] == 0


def test_asked_once_per_chat_unless_it_changed(world):
    k = kit()
    k.kitchen_shown = set(kitchen.FIELDS)
    tools.call(k, "get_kitchen", {"needs": ["oven"]})
    assert k.cards == []
    assert "kitchen_card_shown" in tools.call(k, "get_kitchen", {"changed": True}) and len(k.cards) == 1


def test_a_menu_comes_with_its_cards(world):
    k = kit(kitchen=None)
    out = tools.call(k, "check_menu", {"dishes": ["Paneer bhurji"], "why": "GUESTS", "people": 6, "serve_at": "21:30", "needs": ["burners"],
                                       "prerequisites": [{"need": "Paneer at home", "status": "NOT_ASKED"}]})
    assert {c["type"] for c in k.cards} == {"PREREQUISITES", "KITCHEN_CHECK"} and "menu" in out
    assert "no_timeline_yet" in plan(k) and len(k.cards) == 2
    k = kit()
    assert "no card" in tools.call(k, "check_menu", {"dishes": ["Toast"], "why": "SET_TIME", "prerequisites": []})["now"] and k.cards == []


def test_a_promised_kitchen_card_is_recognised():
    assert turn.PROMISED.search("Please check the kitchen card below") and not turn.PROMISED.search("Clean the kitchen")


def test_prerequisite_answers_lock_the_card(asked):
    world, _, _ = asked
    card = kitchen.needs_card([{"need": "Paneer"}, {"need": "Ready-made naan"}])
    world.rows["ChatMessage"]["m1"]["cards"] = [turn.saved(card)]
    with pytest.raises(ValueError):
        kitchen.answer_needs(ME, "c1", card["actionId"], [True])
    kitchen.answer_needs(ME, "c1", card["actionId"], [True, False])
    with pytest.raises(actions.ActionGone):
        kitchen.answer_needs(ME, "c1", card["actionId"], [True, True])
    history = store.history("c1")
    assert kitchen.needs_in_chat(history) == {"Paneer": True, "Ready-made naan": False}
    assert "Paneer: ready; Ready-made naan: they DON'T have it" in prompt.cards_so_far(history)[0]


@pytest.fixture
def asked(world, monkeypatch):
    """A saved reply with a kitchen card waiting for the cook → (world, their profile, the card's id)."""
    world.rows["Conversation"] = {"c1": {"id": "c1", "ownerId": ME}}
    profile = {"userId": ME, "kitchen": {"burners": 2, "oven": True, "mixer": None}}

    def gql(q, v):
        if "getUserProfile" in q:
            return {"getUserProfile": profile}
        if "updateUserProfile" in q:
            profile.update(v["in"])
            return {"updateUserProfile": profile}
        return world.gql(q, v)

    monkeypatch.setattr(kitchen, "gql", gql)
    card = kitchen.card(profile)
    card["data"]["ask"] = ["cooktop", "burners", "pressureCooker"]
    world.rows["ChatMessage"]["m1"] = {"id": "m1", "ownerId": ME, "conversationId": "c1", "role": "ASSISTANT",
                                       "cards": [turn.saved(card)]}
    return world, profile, card["actionId"]


def test_confirm_saves_what_the_cook_set_and_locks(asked):
    world, profile, cid = asked
    out = kitchen.confirm(ME, "c1", cid, {"cooktop": "gas", "burners": 4, "pressureCooker": True, "oven": False})
    # The oven wasn't on the card, so it stays as it was.
    assert profile["kitchen"] == out["kitchen"] == {"burners": 4, "oven": True, "cooktop": "gas", "pressureCooker": True}
    saved = world.rows["ChatMessage"]["m1"]["cards"][0]
    assert saved["state"] == "CONFIRMED" and json.loads(saved["data"])["kitchen"]["burners"] == 4
    with pytest.raises(actions.ActionGone):
        kitchen.confirm(ME, "c1", cid, {"burners": 1})
    assert profile["kitchen"]["burners"] == 4
    history = store.history("c1")
    assert kitchen.in_chat(history)[0] == {"cooktop", "burners", "pressureCooker"}
    assert "kitchen confirmed by the cook: 4 gas burners, pressure cooker" in prompt.cards_so_far(history)[0]


def test_confirm_refuses_others_and_bad_values(asked):
    _, profile, cid = asked
    before = dict(profile["kitchen"])
    for user, conv, card in ((OTHER, "c1", cid), (ME, "nope", cid), (ME, "c1", "other")):
        with pytest.raises(actions.ActionGone):
            kitchen.confirm(user, conv, card, {"burners": 1})
    for bad in ({"burners": 40}, {"burners": True}, {"cooktop": "fire"}, {"pressureCooker": "yes"}):
        with pytest.raises(ValueError):
            kitchen.confirm(ME, "c1", cid, bad)
    assert profile["kitchen"] == before


def test_sentences_that_name_tools_are_left_out():
    s = private.Screen(list(tools.SPECS))
    pieces = ["Sure! I'll call `search_", "recipes` now. Here's dal", ", 25 min. Use any kitchen tools you have."]
    assert "".join([s.add(p) for p in pieces] + [s.rest()]) == "Sure! Here's dal, 25 min. Use any kitchen tools you have."
    assert s.hidden == 1


def test_guests_need_a_headcount_and_a_time(world):
    k = kit()
    out = tools.call(k, "check_menu", {"dishes": ["Dal"], "prerequisites": [{"need": "Dal at home", "status": "NOT_ASKED"}], "why": "GUESTS", "people": 6})
    assert "what time" in out["now"] and "how many" not in out["now"] and k.cards == []
    out = tools.call(k, "check_menu", {"dishes": ["Dal"], "prerequisites": [{"need": "Dal at home", "status": "NOT_ASKED"}], "why": "NEITHER"})
    assert "No card" in out["now"] and k.cards == []
