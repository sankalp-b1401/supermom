import json
import time
from decimal import Decimal

import pytest
from boto3.dynamodb.types import TypeSerializer
from botocore.exceptions import ClientError

from services.shared.llm import LlmError
from services.translate import handler as h
from services.translate.recipe import fingerprint, own_language, translate, wrong

ING = ["2 tbsp ghee", "1½ cups rice", "salt, to taste"]
STEPS = ["Heat the ghee in a pan and add the rice.", "Cook for 5-7 minutes on low flame, then rest."]
HI = ["2 बड़े चम्मच घी", "1½ कप चावल", "नमक, स्वादानुसार"], ["पैन में घी गरम करें और चावल डालें।", "धीमी आंच पर 5-7 मिनट पकाएं, फिर रहने दें।"]
HL = ["2 tbsp ghee", "1½ cup chawal", "namak, swaad anusaar"], ["Pan mein ghee garam karo aur chawal daalo.", "5-7 minute dheemi aanch par pakao, phir rakh do."]


class Llm:
    def __init__(self, *answers):
        self.answers, self.prompts, self.usage = list(answers), [], {}

    def structured(self, system, prompt, schema, tool_name="answer", max_tokens=4000, media=None):
        self.prompts.append(prompt)
        a = self.answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return a


def answer(hindi=None, hinglish=None, skip=()):
    hi, hl = hindi or [*HI[0], *HI[1]], hinglish or [*HL[0], *HL[1]]
    return {"lines": [{"n": i + 1, "HINDI": a, "HINGLISH": b} for i, (a, b) in enumerate(zip(hi, hl)) if i not in skip]}


def run(client):
    return translate(client, "Rice", ING, [True, True, False], [], STEPS, ["HINDI", "HINGLISH"])


def test_both_languages_in_one_call():
    client = Llm(answer())
    out = run(client)
    assert len(client.prompts) == 1
    assert out["HINDI"] == {"ingredients": HI[0], "groups": [], "steps": HI[1]}
    assert out["HINGLISH"]["steps"] == HL[1]


def test_only_the_bad_lines_are_asked_for_again():
    changed = [HI[0][0].replace("2", "3"), *HI[0][1:], *HI[1]]
    client = Llm(answer(changed, skip=(4,)), answer())
    assert run(client)["HINDI"]["ingredients"] == HI[0]
    assert "1. 2 tbsp ghee" in client.prompts[1] and "5. Cook" in client.prompts[1] and "1½ cups" not in client.prompts[1]


def test_a_line_that_stays_wrong_keeps_its_own_words():
    changed = [HI[0][0].replace("2", "3"), *HI[0][1:], *HI[1]]
    assert run(Llm(answer(changed), answer(changed)))["HINDI"]["ingredients"] == [ING[0], *HI[0][1:]]


def test_mostly_wrong_is_no_translation():
    english = [*ING, *STEPS]
    with pytest.raises(LlmError):
        run(Llm(answer(english), answer(english)))


@pytest.mark.parametrize("source, text, language, first, ok", [
    ("a pinch of salt", "1 चुटकी नमक", "HINDI", True, True),
    ("a pinch of salt", "एक चुटकी नमक", "HINDI", True, False),
    ("2 onions", "2 प्याज", "HINGLISH", True, False),
    ("250 g paneer", "250 ग्राम पनीर", "HINDI", True, True),
    ("250 g paneer", "0.25 किलो पनीर", "HINDI", True, False),
    ("1/2 cup dahi", "½ cup curd", "ENGLISH", True, True),
    ("Salt", "Namak 2", "HINGLISH", False, False),
    ("Bake at 180°C", "180°C पर बेक करें", "HINDI", False, True),
    ("Pyaaz ko dheemi aanch par bhuno aur phir masala daalo", "Pyaaz ko dheemi aanch par bhuno aur phir masala daalo",
     "ENGLISH", False, False),
    ("Sauté the onions on low flame until they turn golden", "Sauté the onions on low flame until they turn golden",
     "HINGLISH", False, False),
])
def test_checks(source, text, language, first, ok):
    assert (wrong(source, text, language, first) is None) is ok


def test_own_language():
    assert own_language(ING, STEPS) == "ENGLISH"
    assert own_language(*HI) == "HINDI"
    assert own_language(*HL) == "HINGLISH"


def test_fingerprint_is_the_one_the_app_works_out():
    assert fingerprint(["2 प्याज", "½ cup दही"], ["", "तड़का"], ["Bhuno 🍳"]) == "fa60a0f1"


# ───────────── the Lambda ─────────────


class Table:
    """The three updates the handler makes, on one recipe."""

    def __init__(self, item):
        self.item, self.claimed = item, 0

    def get_item(self, Key, ConsistentRead=False):
        return {"Item": dict(self.item)} if self.item and self.item["id"] == Key["id"] else {}

    def update_item(self, Key, UpdateExpression, ConditionExpression, ExpressionAttributeValues=None, **_):
        v = ExpressionAttributeValues or {}
        if ":c" in v:
            held = self.item.get("translating")
            if held and held["of"] == v[":of"] and held["at"] >= v[":old"]:
                raise ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "UpdateItem")
            self.item["translating"] = v[":c"]
            self.claimed += 1
            return
        if ":t" in v:
            self.item["translations"] = v[":t"]
        self.item.pop("translating", None)


def recipe(**more):
    return {"id": "r1", "ownerId": "me", "status": "SAVED", "title": "Rice", "servings": Decimal(2),
            "ingredients": [{"raw": r, "quantity": Decimal(1) if i < 2 else None, "unit": "CUP"} for i, r in enumerate(ING)],
            "steps": [{"order": Decimal(2), "text": STEPS[1]}, {"order": Decimal(1), "text": STEPS[0]}], **more}


def change(new, old=None):
    image = lambda x: {k: TypeSerializer().serialize(v) for k, v in x.items()}  # noqa: E731
    return {"Records": [{"dynamodb": {"NewImage": image(new), **({"OldImage": image(old)} if old else {})}}]}


@pytest.fixture
def world(monkeypatch):
    def make(item, *answers, allowed=True):
        table, client = Table(item), Llm(*answers)
        monkeypatch.setattr(h, "_table", lambda: table)
        monkeypatch.setattr(h, "load_secrets", lambda: None)
        monkeypatch.setattr(h.llm, "llm", lambda: client)
        monkeypatch.setattr(h, "count_use", lambda *a: allowed)
        monkeypatch.setattr(time, "sleep", lambda s: None)
        return table, client
    return make


def ask(caller="me"):
    return h.handler({"identity": {"sub": caller}, "arguments": {"recipeId": "r1"}}, None)


def test_saving_a_draft_translates_it_once(world):
    table, client = world(recipe(), answer())
    h.handler(change(recipe(), recipe(status="DRAFT")), None)
    t = table.item["translations"]
    assert t["language"] == "ENGLISH" and [v["language"] for v in t["versions"]] == ["HINDI", "HINGLISH"]
    assert t["versions"][0]["steps"] == HI[1] and "translating" not in table.item
    h.handler(change(table.item, recipe()), None)  # our own update comes back through the stream
    assert ask() == t and len(client.prompts) == 1
    json.dumps(t)


@pytest.mark.parametrize("new, old", [
    (recipe(status="DRAFT"), None),
    (recipe(isFavorite=True), recipe()),
])
def test_drafts_and_other_changes_are_left_alone(world, new, old):
    _, client = world(new)
    h.handler(change(new, old), None)
    assert not client.prompts


def test_edited_steps_are_translated_again(world):
    table, client = world(recipe(), answer(), answer())
    h.handler(change(recipe()), None)
    old = dict(table.item)
    table.item["ingredients"][2]["raw"] = "black salt, to taste"
    assert h.ready(table.item) is None
    h.handler(change(table.item, recipe()), None)
    assert h.ready(table.item) and len(client.prompts) == 2 and old["translations"]["of"] != table.item["translations"]["of"]


def test_a_failure_is_tried_again(world):
    table, _ = world(recipe(), LlmError("429"), answer())
    with pytest.raises(LlmError):
        h.handler(change(recipe()), None)
    assert "translating" not in table.item
    h.handler(change(recipe()), None)
    assert h.ready(table.item)


def test_a_tap_waits_for_the_one_being_made(world, monkeypatch):
    raws, groups, steps = h.text_of(recipe())
    of = fingerprint(raws, groups, steps)
    table, client = world(recipe(translating={"of": of, "at": int(time.time())}))
    done = {"of": of, "language": "ENGLISH", "versions": []}
    monkeypatch.setattr(time, "sleep", lambda s: table.item.update(translations=done))
    assert ask() == done and not client.prompts


def test_only_your_own_and_in_plain_words(world):
    world(recipe(), LlmError("secret detail"))
    with pytest.raises(ValueError, match="not found"):
        ask("someone else")
    with pytest.raises(ValueError, match="busy"):
        ask()


def test_daily_limit(world):
    table, _ = world(recipe(), allowed=False)
    h.handler(change(recipe()), None)
    with pytest.raises(ValueError, match="tomorrow"):
        ask()
    assert "translating" not in table.item
