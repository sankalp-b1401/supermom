"""The scoring script itself, with the agent and the earlier version faked. No AI."""

from __future__ import annotations

import pytest

pytest.importorskip("strands")

from services.recipe_agent import agent  # noqa: E402
from services.recipe_agent.evals import score  # noqa: E402
from services.recipe_agent.evals.cases import CASES  # noqa: E402
from services.recipe_agent.tests.fakes import ScriptedModel  # noqa: E402
from services.recipe_agent.tools import RecipeTools  # noqa: E402
from services.shared.llm import FakeLlm  # noqa: E402

DRAFT = {"title": "Bhindi fry", "ingredients": [{"raw": "500 g bhindi", "name": "bhindi", "quantity": 0.5, "unit": "KG"}],
         "steps": [{"text": "Fry 15 minutes, add spices, cook 2 more minutes.", "resource": "BURNER", "handsOn": True}]}
CASE = next(c for c in CASES if c["id"] == "gap-servings")


def test_agent_case_passes_and_fails_where_it_should(monkeypatch):
    m = ScriptedModel([
        [("read_source", {})], [("save_draft", {**DRAFT, "otherGaps": []})],
        [("ask_cook", {"message": "How many people does it serve? And how much salt?",
                           "estimates": [{"id": "servings", "quantity": 4}]})],
        [("update_draft", {"servings": 4}), ("finish", {})]])
    monkeypatch.setattr(RecipeTools, "review_first", False)
    monkeypatch.setattr(agent, "build_model", lambda forced=True: m)
    checks, _ = score.play(score.Agent(FakeLlm(default={})), CASE)
    assert [c for c, ok in checks if not ok] == ["doesn't ask: salt"]


def test_classic_case():
    client = FakeLlm({"<content>": {"isRecipe": True, "missingFields": ["How many people does this serve?"], **DRAFT}},
                     default={"answered": True, "reply": "Got it.", "servings": 4})
    checks, _ = score.play(score.Classic(client), CASE)
    assert all(ok for _, ok in checks), checks


def test_values_compare_across_units():
    assert score.same(score.value(DRAFT, "bhindi|okra"), [500, "G"])
    assert score.same([None, None], None) and not score.same("missing line", None)


def test_case_ids_are_unique():
    assert len({c["id"] for c in CASES}) == len(CASES)


def test_pace_never_exceeds_the_limit(monkeypatch):
    clock = [0.0]
    monkeypatch.setattr(score.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(score.time, "sleep", lambda s: clock.__setitem__(0, clock[0] + s))
    p, at = score.Pace(10, 1000, 35), []
    for _ in range(35):
        p.wait()
        at.append(clock[0])
        clock[0] += 0.5
    assert all(b - a >= 60 for a, b in zip(at, at[10:]))
    with pytest.raises(SystemExit):  # the day's limit
        p.wait()
    p, at = score.Pace(10, 1000, 99), []
    for _ in range(6):
        p.wait(chars=1500)  # 500 tokens: two a minute
        at.append(clock[0])
    assert all(b - a >= 60 for a, b in zip(at, at[2:]))
