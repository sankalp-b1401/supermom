"""Keeps every saved recipe translated, so the language switch on its page needs no AI call.

Two ways in, one Lambda:
- The Recipe table's stream: a recipe was saved, or its text changed. Drafts wait until they are saved.
- translateRecipe(recipeId), an AppSync resolver: for a recipe saved before translations existed, or one whose
  translation failed. It answers from the recipe when the translation is already there.

One AI call makes both other languages. They are stored on the recipe as `translations`, with a fingerprint of the text
they were made from, so a recipe is only translated again after its words change.
"""

from __future__ import annotations

import json
import logging
import os
import time

import boto3
from botocore.exceptions import ClientError

from services.agent.quota import count_use
from services.shared import llm
from services.shared.appsync import load_secrets
from services.translate.recipe import LANGUAGES, fingerprint, own_language, translate

log = logging.getLogger()
log.setLevel(logging.INFO)
DAILY_LIMIT = 60  # recipes a person, a day
CLAIM_SECONDS = 120  # how long one run has a recipe to itself
BUSY = "Supermom is a little busy. Try again in a minute."


def _table():
    return boto3.resource("dynamodb").Table(os.environ["RECIPE_TABLE"])


def text_of(item: dict) -> tuple[list[str], list[str], list[str]]:
    """A recipe's words: each ingredient, each ingredient's group ("" for none), each step."""
    lines = [i for i in item.get("ingredients") or [] if i]
    steps = sorted((s for s in item.get("steps") or [] if s), key=lambda s: s.get("order") or 0)
    return [i.get("raw") or "" for i in lines], [i.get("group") or "" for i in lines], [s.get("text") or "" for s in steps]


def ready(item: dict) -> dict | None:
    """The stored translations, if they are of the recipe as it is now."""
    t = item.get("translations") or {}
    return t if t.get("of") == fingerprint(*text_of(item)) else None


def _claim(table, recipe_id: str, of: str) -> bool:
    """Only one run at a time translates a recipe: a tap just after saving waits for the one the save started."""
    now = int(time.time())
    try:
        table.update_item(
            Key={"id": recipe_id}, UpdateExpression="SET translating = :c",
            ConditionExpression="attribute_exists(id) AND (attribute_not_exists(translating) OR translating.#of <> :of "
                                "OR translating.#at < :old)",
            ExpressionAttributeNames={"#of": "of", "#at": "at"},
            ExpressionAttributeValues={":c": {"of": of, "at": now}, ":of": of, ":old": now - CLAIM_SECONDS})
        return True
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise


def make(table, item: dict) -> dict | None:
    """Translates a recipe and stores the result. None: today's limit is reached."""
    t0 = time.time()
    load_secrets()
    client = llm.llm()
    if client is None:
        raise llm.LlmError("AI is switched off.")
    if not count_use(item["ownerId"], "translations", DAILY_LIMIT):
        return None
    raws, groups, steps = text_of(item)
    amounts = [i.get("quantity") is not None and i.get("unit") != "TO_TASTE" for i in item.get("ingredients") or [] if i]
    own, names = own_language(raws, steps), [g for g in dict.fromkeys(groups) if g]
    made = translate(client, item.get("title") or "", raws, amounts, names, steps, [x for x in LANGUAGES if x != own])
    out = {"of": fingerprint(raws, groups, steps), "language": own, "versions": [
        {"language": language, "ingredients": v["ingredients"], "steps": v["steps"],
         "groups": [dict(zip(names, v["groups"])).get(g, "") for g in groups]} for language, v in made.items()]}
    table.update_item(Key={"id": item["id"]}, UpdateExpression="SET translations = :t REMOVE translating",
                      ConditionExpression="attribute_exists(id)", ExpressionAttributeValues={":t": out})
    log.info(json.dumps({"recipeId": item["id"], "from": own, "lines": len(raws) + len(steps),
                         "ms": int((time.time() - t0) * 1000), "aiUsage": getattr(client, "usage", None)}))
    return out


def _release(table, recipe_id: str) -> None:
    try:
        table.update_item(Key={"id": recipe_id}, UpdateExpression="REMOVE translating",
                          ConditionExpression="attribute_exists(id)")
    except ClientError as e:
        log.warning("claim not released: %s", e)


def saved(record: dict) -> None:
    """One change to a recipe. Raising has the stream try it again."""
    from boto3.dynamodb.types import TypeDeserializer

    read = TypeDeserializer().deserialize
    images = record.get("dynamodb") or {}
    new, old = ({k: read(v) for k, v in (images.get(x) or {}).items()} for x in ("NewImage", "OldImage"))
    if new.get("status") != "SAVED" or (old.get("status") == "SAVED" and text_of(old) == text_of(new)):
        return  # a favourite, new nutrition, or our own update
    table = _table()
    item = table.get_item(Key={"id": new["id"]}, ConsistentRead=True).get("Item")  # it may have changed since
    if not item or item.get("status") != "SAVED" or not any(map(len, text_of(item))) or ready(item):
        return
    if not _claim(table, item["id"], fingerprint(*text_of(item))):
        return
    try:
        if make(table, item) is None:
            _release(table, item["id"])
            log.info("daily limit reached; left for later")
    except Exception:
        _release(table, item["id"])
        raise


def asked(event: dict) -> dict:
    identity = event.get("identity") or {}
    caller = identity.get("sub") or (identity.get("claims") or {}).get("sub")
    recipe_id = (event.get("arguments") or {}).get("recipeId")
    if not caller or not recipe_id:
        raise ValueError("Sign in to translate recipes.")
    table = _table()
    until = time.time() + 22  # AppSync gives up at 30 seconds
    while True:
        item = table.get_item(Key={"id": recipe_id}, ConsistentRead=True).get("Item")
        if not item or item.get("ownerId") != caller:
            raise ValueError("Recipe not found.")  # same message either way: don't reveal other people's ids
        if out := ready(item):
            return out
        if _claim(table, recipe_id, fingerprint(*text_of(item))):
            break
        if time.time() > until:
            raise ValueError("Still translating this one. Try again in a minute.")
        time.sleep(1)
    try:
        out = make(table, item)
    except Exception as e:
        _release(table, recipe_id)
        if isinstance(e, llm.LlmError):
            log.warning("translation failed: %s", e)
            raise ValueError(BUSY) from None
        raise
    if out is None:
        _release(table, recipe_id)
        raise ValueError(f"That's {DAILY_LIMIT} recipes translated today. Try again tomorrow.")
    return out


def handler(event, _context):
    if "Records" in event:
        for record in event["Records"]:
            saved(record)
        return None
    return asked(event)
