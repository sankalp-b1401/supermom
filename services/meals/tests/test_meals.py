"""Quick meal text and the daily totals aggregator, with no AWS and no AI."""

import json

import pytest

from services.meals import daily, handler, quick
from services.nutrition.foods import FoodIndex
from services.shared.llm import FakeLlm, LlmError


@pytest.fixture(scope="module")
def index():
    return FoodIndex.load()


def ai(*items, meal=None):
    return FakeLlm(default={"items": list(items), "meal": meal})


def food(name, grams, kcal=120, qty=1, unit="KATORI", lookup=None, **per):
    return {"name": name, "food": lookup or name, "quantity": qty, "unit": unit, "grams": grams,
            "per100g": {"calories": kcal, "proteinG": 6, "carbsG": 15, "fatG": 4, "fiberG": 3, "vitC_mg": 2,
                        "iron_mg": 1.5, "calcium_mg": 30, **per}}


class NoAi:
    def structured(self, *_, **__):
        raise AssertionError("the AI should not be called")


def test_foods_with_known_weights_need_no_ai(index):
    out = quick.parse("2 rotis, 1 medium banana", index, NoAi())
    assert [(i["name"], i["grams"]) for i in out["items"]] == [("Rotis", 80), ("Banana", 118)]
    assert out["items"][0]["nutrition"]["calories"] == 162
    assert out["items"][1]["nutrition"]["micros"]["vitC_mg"] > 5


def test_cooked_food_is_never_read_as_the_raw_ingredient(index):
    """The table's "rajma" is the dry bean (337 kcal / 100 g); on a plate it is the curry."""
    out = quick.parse("1 katori rajma", index, ai(food("Rajma", 160, 125, lookup="rajma")))
    assert out["usedAi"] and out["items"][0]["nutrition"]["calories"] == 200


def test_known_foods_keep_the_tables_numbers_inside_an_ai_answer(index):
    out = quick.parse("dal, 1 katori dahi", index,
                      ai(food("Dal", 150), food("Dahi", 999, 400, lookup="curd"), meal="LUNCH"))
    dahi = out["items"][1]
    assert (dahi["grams"], dahi["nutrition"]["calories"]) == (150, 92)  # 61 kcal / 100 g
    assert out["mealType"] == "LUNCH"


def test_impossible_answers_are_dropped(index):
    bad = [food("Dal", 90000), food("Ghee", 10, 5000), food("Roti", 40, 200, carbsG=300), food("", 10)]
    out = quick.parse("thali", index, ai(*bad, food("Sabzi", 150)))
    assert [i["name"] for i in out["items"]] == ["Sabzi"]
    with pytest.raises(ValueError, match="couldn't find any food"):
        quick.parse("asdf qwer", index, ai())


@pytest.mark.parametrize("text,why", [("  ", "Type what you ate"), ("x" * 501, "one meal at a time")])
def test_bad_text_is_refused_before_the_ai(index, text, why):
    with pytest.raises(ValueError, match=why):
        quick.parse(text, index, NoAi())


def test_resolver_counts_use_and_hides_ai_errors(monkeypatch):
    monkeypatch.setattr(handler, "load_secrets", lambda: None)
    monkeypatch.setattr(handler, "count_use", lambda *a: True)
    monkeypatch.setattr(handler.llm, "llm", lambda: ai(food("Dal", 150)))
    event = {"arguments": {"text": "dal"}, "identity": {"sub": "u1"}}
    out = handler.handler(event, None)
    assert json.loads(out["items"][0]["nutrition"]["micros"])["iron_mg"] == 2.25

    class Busy:
        def structured(self, *_, **__):
            raise LlmError("429 quota")

    monkeypatch.setattr(handler.llm, "llm", Busy)
    with pytest.raises(ValueError, match="a little busy"):
        handler.handler(event, None)
    monkeypatch.setattr(handler, "count_use", lambda *a: False)
    with pytest.raises(ValueError, match="60 meals today"):
        handler.handler(event, None)
    with pytest.raises(ValueError, match="Sign in"):
        handler.handler({"arguments": {"text": "dal"}}, None)


# ───────────── daily totals ─────────────

class Api:
    """AppSync with a MealLog index that can lag and a DailyNutrition table."""

    def __init__(self, logs, reads=None):
        self.logs, self.reads, self.days, self.writes = logs, reads or [], {}, 0

    def __call__(self, query, variables):
        if "mealLogsByOwnerDate" in query:
            logs = self.reads.pop(0) if self.reads else self.logs
            return {"mealLogsByOwnerDate": {"items": [dict(x) for x in logs], "nextToken": None}}
        if "getDailyNutrition" in query:
            return {"getDailyNutrition": self.days.get(variables["id"])}
        row = variables["input"]
        assert ("createDaily" in query) == (row["id"] not in self.days)
        self.days[row["id"]] = row
        self.writes += 1
        return {}


def meal(id_, kcal, date="2026-12-18", owner="u1", micros='{"iron_mg": 2}'):
    return {"id": id_, "ownerId": owner, "date": date, "items": [{"nutrition": {"calories": kcal, "micros": micros}}]}


@pytest.fixture
def api(monkeypatch):
    def use(*a, **k):
        x = Api(*a, **k)
        monkeypatch.setattr(daily, "gql", x)
        monkeypatch.setattr(daily.time, "sleep", lambda s: None)
        return x
    return use


def ddb(v):
    if isinstance(v, dict):
        return {"M": {k: ddb(x) for k, x in v.items()}}
    if isinstance(v, list):
        return {"L": [ddb(x) for x in v]}
    return {"N": str(v)} if isinstance(v, (int, float)) else {"S": v}


def record(new=None, old=None):
    return {"dynamodb": {k: ddb(v)["M"] for k, v in (("NewImage", new), ("OldImage", old)) if v}}


def test_a_new_meal_counts_even_before_the_index_shows_it(api):
    a, b = meal("a", 300), meal("b", 450, micros={"iron_mg": 3})
    x = api([a, b], reads=[[a]])
    daily.handler({"Records": [record(new=b)]}, None)
    day = x.days["u1#2026-12-18"]
    assert (day["totals"]["calories"], day["mealCount"], json.loads(day["totals"]["micros"])) == (750, 2, {"iron_mg": 5})
    assert x.writes == 1  # the second read agreed


def test_moving_a_meal_updates_both_days_and_deleting_the_last_one_leaves_zero(api):
    moved = meal("a", 300, date="2026-12-17")
    x = api([moved])
    daily.handler({"Records": [record(new=moved, old=meal("a", 300))]}, None)
    assert x.days["u1#2026-12-18"]["mealCount"] == 0 and x.days["u1#2026-12-18"]["totals"]["calories"] == 0
    assert x.days["u1#2026-12-17"]["totals"]["calories"] == 300
    x.logs = []
    daily.handler({"Records": [record(old=moved)]}, None)
    assert x.days["u1#2026-12-17"]["mealCount"] == 0


def test_a_meal_saved_at_the_same_time_is_picked_up_on_the_second_read(api):
    a, b = meal("a", 300), meal("b", 200)
    x = api([a, b], reads=[[a]])
    daily.recompute("u1", "2026-12-18", {"a": a})
    assert x.days["u1#2026-12-18"]["totals"]["calories"] == 500 and x.writes == 2
