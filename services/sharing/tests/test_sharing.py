"""F9: share, preview, accept, and who gets the credit."""

from __future__ import annotations

import pytest

from services.sharing import handler as h

A, B, C = "sub-aarav", "sub-bina", "sub-chetan"


class World:
    def __init__(self):
        self.people = {A: ("Aarav Shah", "aarav"), B: ("Bina", "bina"), C: ("Chetan", "chetan")}
        self.recipes = {"r1": self.recipe("r1", A, creator={"type": "SELF", "name": "Aarav Shah", "userId": A})}
        self.links, self.photos, self.counts = {}, [], []

    @staticmethod
    def recipe(id, owner, **more):
        return {"id": id, "ownerId": owner, "status": "SAVED", "title": "Rajma", "servings": 4, "notes": "Less chilli",
                "tags": ["mom's", "sample"], "ingredients": [{"raw": "1 cup rajma", "unit": None}],
                "steps": [{"order": 1, "text": "Cook"}], "imageKey": "recipe-photos/me/a.jpg", "cuisine": None,
                "nutrition": {"perServing": {"calories": 300}}, "creator": None, **more}

    def gql(self, q, v):
        if "getUserProfile" in q:
            name, handle = self.people[v["id"]]
            return {"getUserProfile": {"userId": v["id"], "displayName": name, "handle": handle}}
        if "getRecipe(" in q:
            return {"getRecipe": self.recipes.get(v["id"])}
        if "createShareLink(" in q:
            self.links[v["in"]["code"]] = {**v["in"]}
            return {"createShareLink": {"code": v["in"]["code"]}}
        if "getShareLink(" in q:
            return {"getShareLink": self.links.get(v["c"])}
        if "recipeByOwnerShareCode" in q:
            return {"recipeByOwnerShareCode": {"items": [r for r in self.recipes.values() if r["ownerId"] == v["o"]
                                                         and r.get("sharedFromCode") == v["c"]["eq"]]}}
        if "createRecipe(" in q:
            if v["in"]["id"] in self.recipes:
                raise RuntimeError("AppSync: The conditional request failed")
            self.recipes[v["in"]["id"]] = v["in"]
            return {"createRecipe": {"id": v["in"]["id"]}}
        raise AssertionError(q)

    # boto3
    def client(self, _):
        return self

    resource = client

    def copy_object(self, **kw):
        self.photos.append(kw["Key"])

    def Table(self, _):  # noqa: N802
        return self

    def update_item(self, **kw):
        self.counts.append(kw["Key"]["code"])


@pytest.fixture
def world(monkeypatch):
    w = World()
    monkeypatch.setattr(h, "gql", w.gql)
    monkeypatch.setattr(h, "boto3", w)
    monkeypatch.setenv("MEDIA_BUCKET", "b")
    monkeypatch.setenv("SHARE_TABLE", "t")
    return w


def call(who, field, **args):
    return h.handler({"typeName": "Mutation", "fieldName": field, "identity": {"sub": who}, "arguments": args}, None)


def test_share_then_add(world):
    code = call(A, "shareRecipe", recipeId="r1")["code"]
    assert h.CODE.fullmatch(code)
    seen = call(B, "getSharedRecipe", code=f" {code} ")
    assert seen["creator"] == {"type": "USER", "handle": "aarav", "name": "Aarav Shah"} == seen["sharer"]
    assert seen["mine"] is False and seen["savedRecipeId"] is None and "notes" not in seen["snapshot"]
    got = call(B, "acceptShare", code=code)
    mine = world.recipes[got["recipeId"]]
    assert got["alreadySaved"] is False and mine["ownerId"] == B and mine["status"] == "SAVED"
    assert mine["creator"]["handle"] == "aarav" and mine["sharedBy"]["handle"] == "aarav"
    assert mine["source"] == {"type": "SHARED", "shareCode": code, "originRecipeId": "r1"}
    assert mine["nutrition"]["perServing"]["calories"] == 300 and mine["tags"] == ["mom's"]
    assert mine["imageKey"] == f"recipe-photos/shared/{code}.jpg" == world.photos[0] and world.counts == [code]
    assert "notes" not in mine and "unit" not in mine["ingredients"][0]


def test_adding_twice_opens_the_first_copy(world):
    code = call(A, "shareRecipe", recipeId="r1")["code"]
    first = call(B, "acceptShare", code=code)["recipeId"]
    assert call(B, "acceptShare", code=code) == {"recipeId": first, "alreadySaved": True}
    assert call(B, "getSharedRecipe", code=code)["savedRecipeId"] == first and world.counts == [code]


def test_two_taps_at_once_make_one_copy(world, monkeypatch):
    code = call(A, "shareRecipe", recipeId="r1")["code"]
    call(B, "acceptShare", code=code)
    monkeypatch.setattr(h, "copy_of", lambda *a: None)  # the index hasn't caught up yet
    assert call(B, "acceptShare", code=code)["alreadySaved"] is True and len(world.recipes) == 2


def test_resharing_keeps_the_creator(world):
    copy = call(B, "acceptShare", code=call(A, "shareRecipe", recipeId="r1")["code"])["recipeId"]
    again = call(C, "acceptShare", code=call(B, "shareRecipe", recipeId=copy)["code"])["recipeId"]
    assert world.recipes[again]["creator"]["handle"] == "aarav" and world.recipes[again]["sharedBy"]["handle"] == "bina"


@pytest.mark.parametrize("creator,name", [
    ({"type": "SELF", "name": "Mom"}, "Aarav's Mom"), ({"type": "SELF", "name": "Me"}, "Aarav Shah"), (None, "Aarav Shah"),
    ({"type": "SELF", "name": "Old Name", "userId": A}, "Aarav Shah"), ({"type": "AI", "name": "Supermom"}, "Supermom"),
    ({"type": "EXTERNAL", "name": "Ranveer Brar"}, "Ranveer Brar")])
def test_credit(world, creator, name):
    world.recipes["r1"]["creator"] = creator
    assert call(B, "getSharedRecipe", code=call(A, "shareRecipe", recipeId="r1")["code"])["creator"]["name"] == name


def test_notes_only_when_asked(world):
    code = call(A, "shareRecipe", recipeId="r1", includeNotes=True)["code"]
    assert call(B, "getSharedRecipe", code=code)["snapshot"]["notes"] == "Less chilli"


def test_my_own_link_opens_my_recipe(world):
    code = call(A, "shareRecipe", recipeId="r1")["code"]
    assert call(A, "getSharedRecipe", code=code)["mine"] is True
    assert call(A, "acceptShare", code=code) == {"recipeId": "r1", "alreadySaved": True}


def test_refusals(world):
    world.recipes["d"] = world.recipe("d", A, status="DRAFT")
    for who, field, args, words in (
        (B, "shareRecipe", {"recipeId": "r1"}, "isn't in your book"), (A, "shareRecipe", {"recipeId": "d"}, "draft"),
        (B, "getSharedRecipe", {"code": "abc"}, "isn't right"), (B, "acceptShare", {"code": "1" * 8}, "doesn't work"),
        (None, "acceptShare", {"code": "1" * 8}, "Sign in")):
        with pytest.raises(ValueError, match=words):
            call(who, field, **args)


def test_a_failed_photo_copy_still_shares(world, monkeypatch):
    monkeypatch.delenv("MEDIA_BUCKET")
    code = call(A, "shareRecipe", recipeId="r1")["code"]
    assert "imageKey" not in call(B, "getSharedRecipe", code=code)["snapshot"]


def test_a_made_picture_still_says_so_once_shared(world):
    world.recipes["r1"]["imageKey"] = "recipe-photos/generated/v1/" + "a" * 32 + ".webp"
    code = call(A, "shareRecipe", recipeId="r1")["code"]
    assert world.photos == [f"recipe-photos/shared/generated/{code}.webp"] == [world.links[code]["snapshot"]["imageKey"]]
