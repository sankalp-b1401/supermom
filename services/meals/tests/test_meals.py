"""Quick meal text and the daily totals aggregator, with no AWS and no AI."""

import io
import json
import re

import pytest

from services.meals import daily, handler, quick
from services.nutrition.foods import FoodIndex
from services.shared.llm import FakeLlm, LlmError


@pytest.fixture(scope="module")
def index():
    return FoodIndex.load()


NOT_FOOD = "|".join(re.escape(m) for m in quick.NOT_FOOD)


def ai(*items, **more):
    return FakeLlm(default={"items": list(items), **more})


def food(name, grams, qty=1, unit="KATORI", lookup=None):
    return {"name": name, "food": lookup or name, "quantity": qty, "unit": unit, "grams": grams}


class NoAi:
    def structured(self, *_, **__):
        raise AssertionError("the AI should not be called")


def test_foods_with_known_weights_need_no_ai(index):
    out = quick.parse("2 rotis, 1 medium banana", index, NoAi())
    assert [(i["name"], i["grams"]) for i in out["items"]] == [("Rotis", 80), ("Banana", 118)]
    assert out["items"][0]["nutrition"]["calories"] == 162
    assert out["items"][1]["nutrition"]["micros"]["vitC_mg"] > 5


def test_cooked_food_is_never_read_as_the_raw_ingredient(index):
    """The table's "rajma" is the dry bean; on a plate it is the curry."""
    curry = index.names["kidney bean curry"][0]["per100g"]["calories"]
    out = quick.parse("1 katori rajma", index, ai(food("Rajma", 160, lookup="kidney bean curry")))
    assert out["usedAi"] and out["items"][0]["nutrition"]["calories"] == round(curry * 1.6)
    assert quick.parse("1 katori rajma", index, ai(food("Rajma", 160, lookup="rajma")))["items"][0]["nutrition"] is None


def test_the_ai_never_supplies_a_nutrition_value(index):
    """Numbers it sends anyway are ignored; a food the table lacks, or has no values for, stays blank."""
    sneaky = {**food("Maggi", 200, lookup="maggi masala noodles"), "per100g": {"calories": 400, "proteinG": 9}}
    out = quick.parse("maggi, dal", index, ai(sneaky, food("Poori", 50, lookup="poori (dish)"),
                                               food("Boiled egg", 999, qty=2, unit="PIECE", lookup="boiled egg")))
    assert [i["nutrition"] and i["nutrition"]["calories"] for i in out["items"]] == [None, None, 148]
    assert "per100g" not in json.dumps(quick.SCHEMA) and "kidney bean curry" in quick._system(index)


def test_known_foods_keep_the_tables_numbers_inside_an_ai_answer(index):
    out = quick.parse("dal, 1 katori dahi", index,
                      ai(food("Dal", 150), food("Dahi", 999, lookup="curd"), meal="LUNCH"))
    dahi = out["items"][1]
    assert (dahi["grams"], dahi["nutrition"]["calories"]) == (150, 92)  # 61 kcal / 100 g
    assert out["mealType"] == "LUNCH"


def test_impossible_answers_are_dropped(index):
    bad = [food("Ghee", 0), food("Roti", -5), food("", 10)]
    out = quick.parse("thali", index, ai(*bad, food("Sabzi", 150)))
    assert [i["name"] for i in out["items"]] == ["Sabzi"]
    with pytest.raises(ValueError, match=NOT_FOOD):
        quick.parse("asdf qwer", index, ai())


@pytest.mark.parametrize("text,meal,days", [
    ("I had 2 rotis in dinner", "DINNER", None), ("2 rotis for lunch yesterday", "LUNCH", 1),
    ("For breakfast, I ate 2 rotis today.", "BREAKFAST", 0), ("Last night we had 2 rotis", None, 1),
    ("had 2 rotis day before yesterday as a snack", "SNACK", 2), ("2 rotis", None, None),
])
def test_the_meal_and_day_around_the_food_are_read_without_ai(index, text, meal, days):
    out = quick.parse(text, index, NoAi())
    assert [(i["name"], i["quantity"]) for i in out["items"]] == [("Rotis", 2)]
    assert (out["mealType"], out["daysAgo"]) == (meal, days)


def test_a_whole_sentence_keeps_the_meal_it_names(index):
    out = quick.parse("I had 2 rotis and 1 katori daal in dinner", index,
                      ai(food("Rotis", 80, qty=2, unit="PIECE", lookup="roti"), food("Daal", 150), meal=None, daysAgo=None))
    assert [(i["name"], i["quantity"], i["unit"]) for i in out["items"]] == [("Rotis", 2, "PIECE"), ("Daal", 1, "KATORI")]
    assert (out["mealType"], out["daysAgo"]) == ("DINNER", None)
    assert quick.parse("kal raat dal", index, ai(food("Dal", 150), meal="DINNER", daysAgo=1))["daysAgo"] == 1
    assert quick.parse("dal", index, ai(food("Dal", 150), daysAgo=-3))["daysAgo"] is None


@pytest.mark.parametrize("problem,why", [("NOT_FOOD", NOT_FOOD), ("UNCLEAR", "real name"),
                                         ("NOT_EATEN", "once you've eaten"), ("MANY_MEALS", "One meal at a time")])
def test_the_reason_nothing_was_read_is_said(index, problem, why):
    with pytest.raises(ValueError, match=why):
        quick.parse("what is the weather", index, ai(problem=problem))


def test_huge_amounts_are_refused_not_left_out(index):
    for text, llm in [("500 rotis", NoAi()), ("dal and sabzi", ai(food("Sabzi", 150), food("Dal", 90000)))]:
        with pytest.raises(ValueError, match="Check that number"):
            quick.parse(text, index, llm)


@pytest.mark.parametrize("text,why", [("  ", NOT_FOOD), ("x" * 501, "a novel"),
                                      ("12345 !!", NOT_FOOD),
                                      ("2 rotis for lunch and 1 banana for dinner", "One meal at a time")])
def test_bad_text_is_refused_before_the_ai(index, text, why):
    with pytest.raises(ValueError, match=why):
        quick.parse(text, index, NoAi())


def test_a_recording_is_read_in_one_call(index, monkeypatch):
    class S3:
        def client(self, _):
            return self

        def get_object(self, **kw):
            return {"ContentLength": 3, "Body": io.BytesIO(b"abc")}

    monkeypatch.setattr(handler, "boto3", S3())
    monkeypatch.setenv("IMPORT_BUCKET", "b")
    audio = handler.recording("imports/me/a.webm")
    assert (audio["kind"], audio["mime"], audio["data"]) == ("audio", "audio/webm", b"abc")
    with pytest.raises(ValueError, match="couldn't open"):
        handler.recording("recipe-photos/me/a.jpg")
    llm = ai(food("Dal", 150), heard="I had one katori dal in dinner yesterday")
    out = quick.listen(audio, index, llm)
    assert (out["items"][0]["name"], out["mealType"], out["daysAgo"]) == ("Dal", "DINNER", 1)
    assert llm.media == [[audio]]
    with pytest.raises(ValueError, match="silence"):
        quick.listen(audio, index, ai(heard=""))
    with pytest.raises(ValueError, match=NOT_FOOD):
        quick.listen(audio, index, ai(heard="hello hello", problem="NOT_FOOD"))


def test_resolver_counts_use_and_hides_ai_errors(monkeypatch):
    monkeypatch.setattr(handler, "load_secrets", lambda: None)
    monkeypatch.setattr(handler, "count_use", lambda *a: True)
    monkeypatch.setattr(handler.llm, "llm", lambda: ai(food("Dal", 150, lookup="washed moong dal"), food("Maggi", 100)))
    event = {"arguments": {"text": "dal"}, "identity": {"sub": "u1"}}
    out = handler.handler(event, None)
    iron = FoodIndex.load().names["washed moong dal"][0]["per100g"]["iron_mg"]
    assert json.loads(out["items"][0]["nutrition"]["micros"])["iron_mg"] == round(iron * 1.5, 2)
    assert out["items"][1]["nutrition"] is None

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
