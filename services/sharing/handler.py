"""shareRecipe, getSharedRecipe and acceptShare: AppSync Lambda resolvers (plan §F9).

A share is a snapshot: the recipe as it was, under a random 8-character code. Anyone signed in who has the code can see
it and add a copy to their own book; the sharer's recipe is never touched, and later edits to it don't reach copies.

Credit: `creator` is who made the recipe and survives any number of re-shares; `sharedBy` is whoever sent this link.
The app can't write ShareLink itself, so neither can be forged.
"""

from __future__ import annotations

import json
import logging
import os
import re
import secrets
import uuid

import boto3

from services.shared.appsync import gql

log = logging.getLogger()
log.setLevel(logging.INFO)

ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"  # base58: no 0, O, I or l
CODE = re.compile(rf"[{ALPHABET}]{{8}}")
PHOTOS = "recipe-photos/"
GONE = "This link doesn't work any more. Ask for a new one."

PERSON = "type userId handle name"
FACTS = "calories proteinG carbsG fatG fiberG sugarG sodiumMg micros"
VERSIONS = "translations { of language versions { language ingredients groups steps } }"
CONTENT = (
    "title description cuisine servings totalTimeMin tags dietFlags imageKey "
    "ingredients { raw name canonicalName quantity unit grams gramsEstimated preparation group optional foodItemId } "
    "steps { order text durationMin resource handsOn dependsOn } "
    f"nutrition {{ perServing {{ {FACTS} }} total {{ {FACTS} }} confidence method unmatched }} {VERSIONS}"
)
LINK = (f"code ownerId sourceRecipeId includesNotes sharer {{ {PERSON} }} originalCreator {{ {PERSON} }} "
        f"snapshot {{ {CONTENT} course prepTimeMin cookTimeMin notes }}")


def tidy(v):
    """Without nulls: AppSync inputs take a missing field, not always an empty one."""
    if isinstance(v, dict):
        return {k: tidy(x) for k, x in v.items() if x is not None}
    return [tidy(x) for x in v if x is not None] if isinstance(v, list) else v


def person(caller: str) -> dict:
    p = gql("query P($id: ID!) { getUserProfile(userId: $id) { userId displayName handle } }",
            {"id": caller})["getUserProfile"] or {}
    name = (p.get("displayName") or "").strip() or p.get("handle") or "A friend"
    return tidy({"type": "USER", "userId": caller, "handle": p.get("handle"), "name": name})


def creator_of(recipe: dict, sharer: dict) -> dict:
    """Who gets the credit. The sharer's own recipe names them; a name they typed ("Mom") becomes "Aarav's Mom"."""
    c = recipe.get("creator") or {}
    if c.get("type") in ("USER", "EXTERNAL", "AI"):
        return tidy(c)
    name = (c.get("name") or "").strip()
    if not name or name in ("Me", sharer["name"]) or c.get("userId") == sharer["userId"]:
        return sharer
    return {**sharer, "name": f"{sharer['name'].split()[0]}'s {name}"}


def copy_photo(key: str | None, code: str) -> str | None:
    """The cover under a name of its own, so it survives the sharer changing or deleting theirs. Sample pictures ship
    with the app and need no copy. A share without a photo beats no share."""
    if not key or not key.startswith(PHOTOS):
        return key
    made = "generated/" if "/generated/" in key else ""  # so the copy still says it was made by AI
    to = f"{PHOTOS}shared/{made}{code}{os.path.splitext(key)[1][:5] or '.jpg'}"
    try:
        bucket = os.environ["MEDIA_BUCKET"]
        boto3.client("s3").copy_object(Bucket=bucket, Key=to, CopySource={"Bucket": bucket, "Key": key})
        return to
    except Exception as e:  # noqa: BLE001
        log.warning("cover photo not copied: %s", e)
        return None


def create(caller: str, a: dict) -> dict:
    r = gql(f"""query R($id: ID!) {{ getRecipe(id: $id) {{ id ownerId status notes course prepTimeMin cookTimeMin
            creator {{ {PERSON} }} {CONTENT} }} }}""", {"id": a["recipeId"]})["getRecipe"]
    if not r or r.get("ownerId") != caller:
        raise ValueError("That recipe isn't in your book any more.")
    if r.get("status") == "DRAFT":
        raise ValueError("Save this draft to your book first, then share it.")
    sharer, code = person(caller), "".join(secrets.choice(ALPHABET) for _ in range(8))
    snapshot = {k: v for k, v in r.items() if k not in ("id", "ownerId", "status", "creator", "notes")}
    snapshot["tags"] = [t for t in r.get("tags") or [] if t and t != "sample"]
    snapshot["imageKey"] = copy_photo(r.get("imageKey"), code)
    with_notes = bool(a.get("includeNotes")) and bool((r.get("notes") or "").strip())
    if with_notes:
        snapshot["notes"] = r["notes"]
    made = gql("mutation C($in: CreateShareLinkInput!) { createShareLink(input: $in) { code } }",
               {"in": {"code": code, "ownerId": caller, "sharer": sharer, "sourceRecipeId": r["id"],
                       "snapshot": tidy(snapshot), "originalCreator": creator_of(r, sharer), "includesNotes": with_notes,
                       "addCount": 0}})["createShareLink"]
    return {"code": made["code"]}


def load(code: str | None) -> dict:
    code = (code or "").strip()
    if not CODE.fullmatch(code):
        raise ValueError("That code isn't right. It has 8 letters and numbers, and capitals matter.")
    link = gql(f"query S($c: ID!) {{ getShareLink(code: $c) {{ {LINK} }} }}", {"c": code})["getShareLink"]
    if not link:
        raise ValueError(GONE)
    return link


def copy_of(caller: str, link: dict) -> str | None:
    """The caller's own recipe behind this link: theirs if they shared it, or the copy they already added."""
    if link["ownerId"] == caller:
        r = gql("query R($id: ID!) { getRecipe(id: $id) { id ownerId } }", {"id": link["sourceRecipeId"]})["getRecipe"]
        if r and r.get("ownerId") == caller:
            return r["id"]
    found = gql("""query C($o: String!, $c: ModelStringKeyConditionInput) { recipeByOwnerShareCode(ownerId: $o,
                sharedFromCode: $c, limit: 5) { items { id ownerId } } }""",
                {"o": caller, "c": {"eq": link["code"]}})["recipeByOwnerShareCode"]["items"]
    return next((r["id"] for r in found if r and r.get("ownerId") == caller), None)


def public(p: dict) -> dict:
    """A person as shown to others: no account id."""
    return {k: v for k, v in p.items() if k != "userId"}


def preview(caller: str, a: dict) -> dict:
    link = load(a.get("code"))
    return {"code": link["code"], "snapshot": link["snapshot"], "creator": public(link["originalCreator"]),
            "sharer": public(link["sharer"] or {"type": "USER", "name": "A friend"}), "mine": link["ownerId"] == caller,
            "savedRecipeId": copy_of(caller, link)}


def accept(caller: str, a: dict) -> dict:
    link = load(a.get("code"))
    have = copy_of(caller, link)
    if have:
        return {"recipeId": have, "alreadySaved": True}
    # The same id every time for this person and code, so two quick taps can't make two copies.
    new_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"supermom-share:{link['code']}:{caller}"))
    recipe = tidy({
        **link["snapshot"], "id": new_id, "ownerId": caller, "status": "SAVED", "creator": link["originalCreator"],
        "sharedBy": link["sharer"], "sharedFromCode": link["code"], "isFavorite": False, "timesCooked": 0,
        "source": {"type": "SHARED", "shareCode": link["code"], "originRecipeId": link["sourceRecipeId"]},
    })
    try:
        gql("mutation C($in: CreateRecipeInput!) { createRecipe(input: $in) { id } }", {"in": recipe})
    except RuntimeError:
        r = gql("query R($id: ID!) { getRecipe(id: $id) { ownerId } }", {"id": new_id})["getRecipe"]
        if not r or r.get("ownerId") != caller:
            raise
        return {"recipeId": new_id, "alreadySaved": True}
    try:
        boto3.resource("dynamodb").Table(os.environ["SHARE_TABLE"]).update_item(
            Key={"code": link["code"]}, UpdateExpression="ADD addCount :one",
            ConditionExpression="attribute_exists(code)", ExpressionAttributeValues={":one": 1})
    except Exception as e:  # noqa: BLE001 - only a counter; the copy is already in their book
        log.warning("addCount: %s", e)
    return {"recipeId": new_id, "alreadySaved": False}


FIELDS = {"shareRecipe": create, "getSharedRecipe": preview, "acceptShare": accept}


def handler(event, _context):
    identity = event.get("identity") or {}
    caller = identity.get("sub") or (identity.get("claims") or {}).get("sub")
    if not caller:
        raise ValueError("Sign in to share recipes.")
    field = event.get("fieldName") or (event.get("info") or {}).get("fieldName")  # Amplify sends it at the top level
    out = FIELDS[field](caller, event.get("arguments") or {})
    log.info(json.dumps({"field": field, "ok": True}))
    return out
