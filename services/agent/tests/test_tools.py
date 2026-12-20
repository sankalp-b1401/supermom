"""P5-1: tools v2 (goals, meals, nutrition, scheduler, season), the two writes, and confirming a card."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

import pytest

from services.agent import actions, adding, prompt, store, tools, turn
from services.agent import book as bookmod
from services.agent import day as daymod

ME, OTHER = "user-1", "user-2"
IST = timezone(timedelta(hours=5, minutes=30))
NOW = datetime(2026, 12, 20, 12, 30, tzinfo=IST)
PER = {"calories": 300.0, "proteinG": 12.0, "carbsG": 40.0, "fatG": 8.0, "micros": json.dumps({"iron_mg": 3.0})}


class World:
    """AppSync in memory: just the queries the agent makes."""

    def __init__(self):
        self.rows = {
            "Recipe": {"r1": {"id": "r1", "ownerId": ME, "title": "Mom's Rajma", "status": "SAVED", "servings": 4,
                              "ingredients": [{"raw": "1 cup rajma"}, {"raw": "2 red carrots, grated"}],
                              "nutrition": {"perServing": PER},
                              "steps": [{"order": 1, "text": "Pressure cook", "durationMin": 30,
                                         "resource": "PRESSURE_COOKER", "handsOn": False},
                                        {"order": 2, "text": "Simmer", "durationMin": 15, "resource": "BURNER"}]},
                       "x1": {"id": "x1", "ownerId": OTHER, "title": "Not yours", "status": "SAVED", "ingredients": []}},
            "PendingAction": {}, "MealLog": {}, "ChatMessage": {},
        }
        self.goals = [
            {"id": "g1", "ownerId": ME, "title": "Protein", "kind": "NUTRIENT", "nutrientKey": "proteinG", "target": 60,
             "unit": "g", "comparator": "AT_LEAST", "period": "DAILY", "active": True},
            {"id": "g2", "ownerId": ME, "title": "Water", "kind": "HABIT", "target": 8, "unit": "glasses",
             "comparator": "AT_LEAST", "period": "DAILY", "active": True},
            {"id": "g3", "ownerId": ME, "title": "Old", "kind": "HABIT", "target": 1, "comparator": "AT_LEAST",
             "period": "DAILY", "active": False},
            {"id": "g4", "ownerId": OTHER, "title": "Theirs", "kind": "HABIT", "target": 1, "comparator": "AT_LEAST",
             "period": "DAILY", "active": True}]
        self.daily = [{"ownerId": ME, "date": d, "mealCount": 1, "totals": {"calories": c, "proteinG": p,
                                                                            "micros": json.dumps({"iron_mg": 2})}}
                      for d, c, p in (("2026-12-18", 1500, 40), ("2026-12-20", 900, 38))]
        self.n = 0

    def gql(self, q: str, v: dict) -> dict:
        for model, rows in self.rows.items():
            if f"get{model}(" in q:
                return {f"get{model}": rows.get(v["id"])}
            if f"create{model}(" in q:
                self.n += 1
                row = {**v["in"], "id": v["in"].get("id") or f"{model}-{self.n}"}
                if row["id"] in rows:
                    raise RuntimeError("AppSync: The conditional request failed")
                rows[row["id"]] = row
                return {f"create{model}": row}
            if f"update{model}(" in q:
                rows[v["in"]["id"]].update(v["in"])
                return {f"update{model}": rows[v["in"]["id"]]}
            if f"delete{model}(" in q:
                return {f"delete{model}": rows.pop(v["in"]["id"])}
        if "messagesByConversation" in q:
            return {"messagesByConversation": {"items": [m for m in reversed(self.rows["ChatMessage"].values())
                                                         if m["conversationId"] == v["c"]]}}
        if "goalsByOwner" in q:
            return {"goalsByOwner": {"items": self.goals}}
        if "checkInsByGoalDate" in q:
            return {"checkInsByGoalDate": {"items": [{"ownerId": ME, "date": "2026-12-20", "amount": 3}]}}
        if "recipesByOwner" in q:
            return {"recipesByOwner": {"items": list(self.rows["Recipe"].values()), "nextToken": None}}
        lo, hi = v["d"]["between"]
        if "dailyNutritionByOwnerDate" in q:
            return {"dailyNutritionByOwnerDate": {"items": [r for r in self.daily if lo <= r["date"] <= hi]}}
        if "mealLogsByOwnerDate" in q:
            return {"mealLogsByOwnerDate": {"items": [m for m in self.rows["MealLog"].values() if lo <= m["date"] <= hi]}}
        raise AssertionError(q)


@pytest.fixture
def world(monkeypatch):
    w = World()
    for m in (bookmod, daymod, actions, store):
        monkeypatch.setattr(m, "gql", w.gql)
    monkeypatch.setattr(actions.llm, "llm", lambda *a: None)  # rules only: "2 rotis", "1 banana"
    return w


def kit(**profile):
    p = {"diet": "vegetarian", "homeCuisine": "Punjabi", "kitchen": {"burners": 2, "pressureCooker": True}, **profile}
    return tools.Kit(bookmod.Book(ME), daymod.Day(ME, NOW), p, "c1")


# ───── reads ─────

def test_goal_progress_and_the_gap_card(world):
    k = kit()
    out = tools.call(k, "get_goal_progress", {})
    assert [(g["goal"], g["current"], g["remaining"]) for g in out["goals"]] == [("Protein", 38, 22), ("Water", 3, 5)]
    assert out["eaten_today"]["protein_g"] == 38 and out["eaten_today"]["iron_mg"] == 2
    assert [c["data"]["remaining"] for c in turn.gaps_for_reply("You need 22 g more protein.", k.day)] == [22]
    assert turn.gaps_for_reply("Drink more water!", k.day) == []  # habits have no food to suggest


def test_nutrition_summary_and_dates(world):
    out = tools.call(kit(), "get_nutrition_summary", {"start_date": "2026-12-17", "end_date": "2027-01-30"})
    assert out["to"] == "2026-12-20" and out["days_logged"] == 2 and out["average_per_logged_day"]["calories"] == 1200
    assert "YYYY-MM-DD" in tools.call(kit(), "get_meal_logs", {"start_date": "yesterday"})["error"]


def test_season_and_in_season_search(world):
    out = tools.call(kit(), "get_seasonal_context", {})
    assert out["festivals"][0]["name"] == "Christmas" and out["produce"][0]["local_name"] == "sarson"
    found = tools.call(kit(), "search_recipes", {"in_season": True})["results"]
    assert "in season: Red carrots" in found[0]["match"]


def test_context_lines(world):
    world.rows["MealLog"]["m1"] = {"id": "m1", "ownerId": ME, "date": "2026-12-20", "mealType": "BREAKFAST",
                                   "eatenAt": "x", "totals": {"calories": 250, "proteinG": 8}, "items": [{"name": "Poha"}]}
    lines = kit().day.brief()
    assert "today so far: 250 kcal · protein 8 g" in lines and "already logged: breakfast today: Poha" in lines
    assert "Protein 38 of at least 60 g today (behind)" in lines[-1] or "(on track)" in lines[-1]


def test_context_survives_a_failed_read(world, monkeypatch):
    monkeypatch.setattr(daymod, "gql", lambda q, v: (_ for _ in ()).throw(RuntimeError("down")))
    assert kit().day.brief() == []


# ───── allergies ─────

@pytest.mark.parametrize("allergy,line,bad", [
    ("Dairy", "200 g paneer", True), ("Dairy", "1 cup coconut milk", False), ("Dairy", "2 tbsp ghee", True),
    ("Dairy", "1 tbsp peanut butter", False), ("Gluten", "2 cups atta", True), ("Gluten", "1 cup rice flour", False),
    ("Gluten", "1 cup sooji", True), ("Tree nuts", "10 kaju", True), ("Peanuts", "1/2 cup moongphali", True),
    ("Peanuts", "10 cashews", False), ("Eggs", "1 eggplant", False), ("Eggs", "2 ande", True), ("Soy", "100 g tofu", True),
    ("Shellfish", "250 g prawns", True), ("Sesame", "1 tbsp til", True), ("Sesame", "1 tilapia", False),
    ("kiwi", "2 kiwis", True), ("Dairy", "1 cup coconut milk and 1 cup milk", True)])
def test_allergy_groups(allergy, line, bad):
    assert bookmod.has_allergen(allergy, line) is bad


# ───── the scheduler tool ─────

HAVE = {"burners": 2, "pressure_cookers": 1}  # said in the chat, so no card is needed

def test_schedule_uses_saved_steps_and_the_kitchen(world):
    k = kit()
    out = tools.call(k, "plan_cooking_schedule", {"prerequisites": [], "kitchen": HAVE, "ready_by": "14:00", "dishes": [
        {"name": "Rajma", "recipe_id": "r1"},
        {"name": "Rotis", "best_fresh": True, "steps": [
            {"task": "Knead", "duration_min": 10, "resource": "PARAAT", "hands_on": True},
            {"task": "Cook", "duration_min": 20, "resource": "BURNER", "hands_on": True}]}]})
    assert out["ready"] == "14:00" and out["total_minutes"] == 45 and "assumed" not in out
    assert k.cards[0]["type"] == "COOKING_TIMELINE" and k.cards[0]["data"]["dishes"] == ["Rajma", "Rotis"]
    tools.call(k, "plan_cooking_schedule", {"prerequisites": [], "kitchen": HAVE, "dishes": [{"name": "Rajma", "recipe_id": "r1"}]})
    assert len(k.cards) == 1  # a new plan replaces the old one


def test_schedule_problems_come_back_as_words(world):
    assert "No recipe with id x1" in tools.call(kit(), "plan_cooking_schedule", {"prerequisites": [], "kitchen": HAVE, "dishes": [{"recipe_id": "x1"}]})["error"]
    assert tools.call(kit(), "plan_cooking_schedule", {}) == {"error": "Missing: dishes, prerequisites."}
    out = tools.call(kit(kitchen=None), "plan_cooking_schedule", {"prerequisites": [], "kitchen": HAVE, "dishes": [{"name": "R", "recipe_id": "r1"}]})
    assert "timeline" in out and "assumed" not in out


# ───── logging a meal needs the cook ─────

def propose(world, k=None):
    k = k or kit()
    out = tools.call(k, "propose_meal_log", {"meal_type": "LUNCH", "foods": "2 rotis, 1 banana",
                                             "recipes": [{"recipe_id": "r1", "servings": 1.5}]})
    assert "error" not in out, out
    card = k.cards[0]
    world.rows["ChatMessage"]["m1"] = {"id": "m1", "ownerId": ME, "conversationId": "c1", "role": "ASSISTANT",
                                       "cards": [turn.saved(card)]}
    return card


def test_nothing_is_logged_until_confirm(world):
    card = propose(world)
    assert world.rows["MealLog"] == {} and card["state"] == "PENDING"
    assert [i["name"] for i in card["data"]["items"]] == ["Mom's Rajma", "Rotis", "Banana"]
    got = actions.confirm(ME, card["actionId"])
    log = world.rows["MealLog"][card["actionId"]]
    assert got["state"] == "CONFIRMED" and log["mealType"] == "LUNCH" and log["source"] == "AGENT"
    assert log["eatenAt"] == "2026-12-20T07:00:00.000Z"  # now, for the meal of the moment
    assert log["items"][0]["nutrition"]["calories"] == 450 and log["totals"]["calories"] > 600
    assert isinstance(log["totals"]["micros"], str) and isinstance(log["items"][0]["nutrition"]["micros"], str)
    assert world.rows["ChatMessage"]["m1"]["cards"][0]["state"] == "CONFIRMED" and world.rows["PendingAction"] == {}
    assert actions.confirm(ME, card["actionId"])["state"] == "CONFIRMED"  # a second tap
    assert len(world.rows["MealLog"]) == 1
    with pytest.raises(actions.ActionGone, match="already logged"):
        actions.cancel(ME, card["actionId"])


def test_only_the_owner_can_confirm(world):
    card = propose(world)
    with pytest.raises(actions.ActionGone):
        actions.confirm(OTHER, card["actionId"])
    assert world.rows["MealLog"] == {} and len(world.rows["PendingAction"]) == 1


def test_cancel_and_expiry(world):
    card = propose(world)
    assert actions.cancel(ME, card["actionId"]) == {"state": "CANCELLED"}
    with pytest.raises(actions.ActionGone):
        actions.confirm(ME, card["actionId"])
    card = propose(world)
    world.rows["PendingAction"][card["actionId"]]["expiresAt"] = "2020-01-01T00:00:00.000Z"
    with pytest.raises(actions.ActionGone, match="expired"):
        actions.confirm(ME, card["actionId"])
    assert world.rows["MealLog"] == {} and world.rows["ChatMessage"]["m1"]["cards"][0]["state"] == "EXPIRED"


def test_bad_meals_are_refused(world):
    k = kit()
    for args, words in (({"meal_type": "LUNCH"}, "what they ate"), ({"meal_type": "BRUNCH", "foods": "1 banana"}, "meal_type"),
                        ({"meal_type": "LUNCH", "foods": "1 banana", "date": "2026-12-25"}, "already eaten"),
                        ({"meal_type": "LUNCH", "recipes": [{"recipe_id": "x1", "servings": 1}]}, "No recipe")):
        assert words in tools.call(k, "propose_meal_log", args)["error"]
    assert k.cards == [] and world.rows["PendingAction"] == {}


def test_a_correction_replaces_the_card_of_the_same_turn(world):
    k = kit()
    tools.call(k, "propose_meal_log", {"meal_type": "LUNCH", "foods": "1 banana"})
    tools.call(k, "propose_meal_log", {"meal_type": "LUNCH", "foods": "2 rotis"})
    tools.call(k, "propose_meal_log", {"meal_type": "BREAKFAST", "foods": "1 banana"})
    assert [c["data"]["mealType"] for c in k.cards] == ["LUNCH", "BREAKFAST"]


# ───── saving a recipe ─────

IDEA = {"title": "Gajar Halwa", "servings": 4, "course": ["Sweet"], "prep_min": 10, "cook_min": 40,
        "ingredients": [{"line": "500 g red carrots, grated", "name": "carrot", "quantity": 500, "unit": "G"},
                        {"line": "2 cups milk", "name": "milk", "quantity": 2, "unit": "CUP"}],
        "steps": [{"text": "Simmer carrots in milk", "duration_min": 30, "resource": "BURNER", "hands_on": True}]}


def test_save_recipe_is_a_draft_credited_to_supermom(world, monkeypatch):
    monkeypatch.setattr(actions, "add_nutrition", lambda r: r.update(nutrition={"perServing": {"calories": 280.4}}))
    k = kit()
    out = tools.call(k, "save_recipe_draft", IDEA)
    made = world.rows["Recipe"][k.cards[0]["data"]["recipeId"]]
    assert out["saved_as_draft"] == "Gajar Halwa" and out["kcal_per_serving"] == 280
    assert made["status"] == "DRAFT" and made["creator"] == {"type": "AI", "name": "Supermom"}
    assert made["source"] == {"type": "AGENT"} and made["ownerId"] == ME and made["totalTimeMin"] == 50
    assert "Already saved" in tools.call(k, "save_recipe_draft", IDEA)["error"]


def test_save_refuses_allergens_and_half_recipes(world):
    k = kit(allergies=["Dairy"])
    assert "allergic" in tools.call(k, "save_recipe_draft", IDEA)["error"]
    assert "needs a title" in tools.call(kit(), "save_recipe_draft", {**IDEA, "steps": []})["error"]
    assert len(world.rows["Recipe"]) == 2


# ───── what the model is told ─────

def test_cards_so_far(world):
    card = turn.saved(propose(world))
    line = prompt.cards_so_far([{"cards": [card]}])[0]
    assert "lunch 2026-12-20" in line and "NOT logged" in line
    assert "→ logged" in prompt.cards_so_far([{"cards": [{**card, "state": "CONFIRMED"}]}])[0]
    assert prompt.cards_so_far([{"cards": None}, {}]) == []


def test_every_tool_has_a_status_and_a_plain_schema():
    assert set(tools.STATUS) == set(tools.SPECS)

    def walk(s):
        if isinstance(s, dict):
            assert not isinstance(s.get("type"), list) and "$ref" not in s and "anyOf" not in s
            for v in s.values():
                walk(v)
        elif isinstance(s, list):
            for v in s:
                walk(v)

    for _, description, schema in tools.SPECS.values():
        walk(schema)
        assert "user" not in json.dumps(list(schema["properties"])).lower() and description
    assert len(tools.build(kit())) == len(tools.SPECS)


# ───── the cook's own recipe goes to the add-recipe agent ─────

@pytest.fixture
def jobs(monkeypatch):
    """The add-recipe function: what it was asked, and what it says back."""
    asked = []
    reply = {"id": "job-1", "status": "QUEUED"}
    monkeypatch.setattr(adding, "_call", lambda user, field, args: asked.append((user, field, args)) or dict(reply))
    return asked, reply


def test_their_recipe_is_added_in_the_background_in_their_words(world, jobs):
    asked, _ = jobs
    said = "Add my nani's aloo methi: 4 potatoes, 2 bunches methi. Fry 10 minutes."
    k = kit()
    k.said = ["hello", said]
    out = tools.call(k, "add_recipe", {"recipe_text": "4 potatoes, 2 bunches methi, 1 tsp salt. Fry 10 minutes."})
    assert asked == [(k.book.user_id, "startImport", {"sourceType": "TEXT", "text": said, "force": False})]
    assert k.cards == [{"type": "ADD_RECIPE", "data": {"jobId": "job-1"}}] and "NOT saved" in out["note"]
    assert "error" in tools.call(k, "add_recipe", {"recipe_text": said}) and len(asked) == 1  # once a turn


def test_a_video_goes_along_with_what_the_phone_read(world, jobs):
    asked, reply = jobs
    k = kit()
    k.said, k.page = ["save https://youtu.be/abcdefghijk"], '{"description": "1 cup besan"}'
    tools.call(k, "add_recipe", {"recipe_text": "https://youtu.be/abcdefghijk"})
    assert asked[0][2] == {"sourceType": "ARTICLE", "url": "https://youtu.be/abcdefghijk", "text": k.page, "force": False}
    k.cards, k.said = [], [*k.said, "yes, a second copy"]
    reply.update(id="duplicate-r1", recipeId="r1", progressMessage="You imported it.")
    out = tools.call(k, "add_recipe", {"recipe_text": "https://youtu.be/abcdefghijk", "again": True})
    assert asked[1][2]["force"] is True and asked[1][2]["text"] is None
    assert k.cards == [] and "Nothing was added" in out["note"]


def test_with_no_recipe_yet_it_is_asked_for_here(world, jobs):
    k = kit()
    k.said = ["I want to add my recipe"]
    out = tools.call(k, "add_recipe", {})
    assert jobs[0] == [] and k.cards == [] and "send it here" in out["note"]


def test_an_answer_goes_back_to_the_recipe_being_added(world, jobs):
    asked, _ = jobs
    k = kit()
    k.said = ["add it", "[voice note] potatoes and peas"]
    assert "error" in tools.call(k, "answer_recipe_question", {}) and asked == []
    k.adding = {"id": "job-1", "status": "NEEDS_INPUT", "agentTurn": 2, "agentMessage": "Which vegetables?"}
    tools.call(k, "answer_recipe_question", {})
    assert asked[0][1:] == ("replyToImport", {"jobId": "job-1", "turn": 2, "text": "potatoes and peas"})
    assert k.cards == [{"type": "ADD_RECIPE", "data": {"jobId": "job-1", "turn": 2, "question": "Which vegetables?"}}]


def test_the_chat_knows_how_the_recipe_is_going(monkeypatch):
    job = {"id": "job-1", "ownerId": "me", "status": "NEEDS_INPUT", "agentMessage": "How much?",
           "agentForm": json.dumps([{"id": "a", "label": "Besan"}])}
    monkeypatch.setattr(adding, "gql", lambda q, v: {"getImportJob": job if v["id"] == "job-1" else None})
    past = [{"role": "ASSISTANT", "cards": [{"type": "ADD_RECIPE", "data": json.dumps(json.dumps({"jobId": "job-1"}))}]}]
    assert adding.in_chat("me", past) == job and adding.in_chat("other", past) is None and adding.in_chat("me", []) is None
    assert "How much?" in adding.note(job)[0] and "Besan" in adding.note(job)[0]
    assert "not added" in adding.note({**job, "status": "FAILED", "error": "x"})[0] and adding.note(None) == []


def test_problems_the_cook_can_fix_are_told(monkeypatch):
    import io

    import boto3

    body = {"errorType": "ValueError", "errorMessage": "That's too short."}
    fake = type("L", (), {"invoke": lambda self, **k: {"FunctionError": "Unhandled", "Payload": io.BytesIO(json.dumps(body).encode())}})
    monkeypatch.setattr(boto3, "client", lambda *a, **k: fake())
    monkeypatch.setenv("IMPORT_FUNCTION", "f")
    with pytest.raises(ValueError, match="too short"):
        adding.start("me", text="dal")
    body["errorType"] = "KeyError"
    with pytest.raises(RuntimeError):
        adding.start("me", text="dal")


# ───── logging what they said, no more ─────

def test_amounts_are_asked_never_guessed(world):
    k = kit()
    k.said = ["log rajma chawal for lunch"]
    assert "how much" in tools.call(k, "propose_meal_log", {"meal_type": "LUNCH", "foods": "1 banana"})["error"] and k.cards == []
    k.said.append("2 rotis")
    assert tools.call(k, "propose_meal_log", {"meal_type": "LUNCH", "foods": "2 rotis"})["card_shown"]


def test_meals_they_named_get_a_card_each(world):
    k = kit()
    k.said = ["1 banana in the morning and 2 rotis at lunch"]
    assert "each meal" in tools.call(k, "propose_meal_log", {"foods": "1 banana, 2 rotis", "several_meals": True})["error"]
    for meal, food in (("BREAKFAST", "1 banana"), ("LUNCH", "2 rotis")):
        tools.call(k, "propose_meal_log", {"meal_type": meal, "foods": food})
    assert [c["data"]["mealType"] for c in k.cards] == ["BREAKFAST", "LUNCH"]


def test_a_dish_from_their_book_keeps_its_nutrition(world):
    k = kit()
    tools.call(k, "propose_meal_log", {"meal_type": "DINNER", "foods": "2 katori Mom's Rajma, 3 rotis"})
    assert [(i["kind"], i["name"]) for i in k.cards[0]["data"]["items"]] == [("RECIPE", "Mom's Rajma"), ("FOOD", "Rotis")]
    assert k.cards[0]["data"]["items"][0]["calories"] == 600
