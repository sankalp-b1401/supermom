"""The Lambda handler against an in-memory stand-in for the Recipe table (no AWS, no AI)."""

from decimal import Decimal

import pytest

from services.nutrition import handler


class FakeTable:
    def __init__(self, item):
        self.item = item
        self.updates = []

    def get_item(self, Key):
        return {"Item": self.item} if self.item and self.item["id"] == Key["id"] else {}

    def update_item(self, Key, UpdateExpression, ConditionExpression, ExpressionAttributeValues, ReturnValues):
        assert ExpressionAttributeValues[":o"] == self.item["ownerId"]
        self.updates.append(ExpressionAttributeValues)
        new = dict(self.item, nutrition=ExpressionAttributeValues[":n"], dietFlags=ExpressionAttributeValues[":d"],
                   ingredients=ExpressionAttributeValues[":i"])
        return {"Attributes": new}


@pytest.fixture
def table(monkeypatch):
    item = {"id": "r1", "ownerId": "user-1", "title": "Chai", "servings": Decimal(2), "__typename": "Recipe",
            "ingredients": [{"raw": "1 cup water", "name": "water", "quantity": Decimal(1), "unit": "CUP"},
                            {"raw": "1 cup milk"}, {"raw": "2 tsp sugar"}, {"raw": "2 tsp tea leaves"}]}
    t = FakeTable(item)

    class FakeResource:
        def Table(self, name):
            return t

    monkeypatch.setenv("RECIPE_TABLE", "Recipe-test")
    monkeypatch.setenv("AI_PROVIDER", "none")
    monkeypatch.setattr(handler.boto3, "resource", lambda *_: FakeResource())
    handler._engine = None
    return t


def test_computes_and_saves(table):
    out = handler.handler({"arguments": {"recipeId": "r1"}, "identity": {"sub": "user-1"}}, None)
    n = out["nutrition"]
    assert n["method"] == "REFERENCE"
    assert 60 < n["perServing"]["calories"] < 110  # chai: half a cup of milk + 1 tsp sugar each
    assert isinstance(n["perServing"]["micros"], str)  # AWSJSON stored as a string
    assert out["dietFlags"] and "VEGETARIAN" in out["dietFlags"]
    milk = out["ingredients"][1]
    assert milk["canonicalName"] == "milk" and milk["grams"] == 244 and milk["foodItemId"] == "ing-milk"
    assert out["ingredients"][0]["quantity"] == 1  # what the app wrote is kept


def test_other_users_recipe_is_hidden(table):
    with pytest.raises(ValueError, match="Recipe not found"):
        handler.handler({"arguments": {"recipeId": "r1"}, "identity": {"sub": "someone-else"}}, None)
    assert not table.updates
