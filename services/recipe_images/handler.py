"""A picture for a recipe whose cook skipped the photo, made in the background after the save.

It runs from the Recipe table's stream, so a save that failed or was never made can't start it, and the save never waits
for it. Only one change counts: a recipe becoming SAVED with photoChoice SKIPPED and no photo. Drafts, edits, later
saves and recipes already in the book never do, and there is no API that starts it.

The work is recorded on the recipe as `imageJob` {id, key, of, status, reason, at}, which the app can't write:
  GENERATING → PUTTING → READY | CANCELLED | FAILED, or UNRESOLVED when storage didn't confirm the file.
Claiming it, going from one state to the next and setting imageKey are conditional updates of that one record, so two
runs can't both make one, and a photo the cook adds always wins. A recipe gets one go, so the free daily allowance
(render.py) isn't spent twice on it.

When a recipe with a made picture is deleted or gets another one, the old file is removed here too (the app can't).
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import time
import uuid

import boto3
from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

from services.agent.quota import count_use
from services.recipe_images.prompt import dish_of
from services.recipe_images.render import Superseded, render
from services.shared.appsync import load_secrets

log = logging.getLogger()
log.setLevel(logging.INFO)

PREFIX = "recipe-photos/generated/v1/"  # under the app's photo folder: signed-in people can view, nobody can write
KEY = re.compile(re.escape(PREFIX) + r"[0-9a-f]{32}\.webp")
DAILY_PER_COOK = 10
DAILY_TOTAL = 80  # everyone together: inside Cloudflare's free daily allowance


class Unresolved(Exception):
    """The file may or may not be stored. The stream delivers the change again, and it is looked up then."""


def _table():
    return boto3.resource("dynamodb").Table(os.environ["RECIPE_TABLE"])


# ───── the recipe's record ─────

def wants(item: dict | None) -> bool:
    return bool(item) and item.get("status") == "SAVED" and item.get("photoChoice") == "SKIPPED" and not item.get("imageKey")


def _wanted():
    return (Attr("id").exists() & Attr("status").eq("SAVED") & Attr("photoChoice").eq("SKIPPED")
            & (Attr("imageKey").not_exists() | Attr("imageKey").eq(None)))


def _read(table, recipe_id: str) -> dict | None:
    return table.get_item(Key={"id": recipe_id}, ConsistentRead=True).get("Item")


def _update(table, recipe_id: str, condition, job: dict, image_key: str | None = None) -> bool:
    try:
        table.update_item(
            Key={"id": recipe_id}, ConditionExpression=condition,
            UpdateExpression="SET imageJob = :job" + (", imageKey = :key" if image_key else ""),
            ExpressionAttributeValues={":job": job, **({":key": image_key} if image_key else {})})
        return True
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise


def _move(table, recipe_id: str, job: dict, status: str, reason: str | None = None, also=None) -> bool:
    """The job's next state, only if it is still in the one `job` says."""
    now = Attr("imageJob.id").eq(job["id"]) & Attr("imageJob.status").eq(job["status"])
    after = {"id": job["id"], "key": job["key"], "of": job["of"], "status": status, "at": int(time.time()),
             **({"reason": reason} if reason else {})}
    if not _update(table, recipe_id, now & also if also else now, after):
        return False
    log.info(json.dumps({"recipeId": recipe_id, "job": job["id"], "status": status, "reason": reason}))
    job.update(after)
    return True


def _same_dish(table, recipe_id: str, job: dict, do) -> bool:
    """Runs `do(condition)` while the recipe still wants a picture of this very dish. The nutrition engine writes to the
    ingredients just after a save, so a lost race is looked at again rather than taken for an edit."""
    for _ in range(5):
        item = _read(table, recipe_id)
        if not _still(item, job):
            return False
        if do(_wanted() & Attr("imageJob.id").eq(job["id"]) & Attr("title").eq(item["title"]) & Attr("ingredients").eq(item.get("ingredients"))
              & Attr("steps").eq(item.get("steps"))):
            return True
    return False


def _dish(item: dict) -> str:
    """A fingerprint of what the picture shows. Without the diet flags, which the backend works out after the save."""
    dish = {k: v for k, v in dish_of(item).items() if k != "dietary_characteristics"}
    return hashlib.sha256(json.dumps(dish, sort_keys=True).encode()).hexdigest()[:32]


def _still(item: dict | None, job: dict) -> bool:
    """The recipe still wants this job's picture: no photo, not edited, not deleted."""
    return wants(item) and (item.get("imageJob") or {}).get("id") == job["id"] and _dish(item) == job["of"]


# ───── the file ─────

def _where(key: str) -> dict:
    if not KEY.fullmatch(key or ""):
        raise ValueError("Not a picture made here.")
    return {"Bucket": os.environ["MEDIA_BUCKET"], "Key": key}


def _store(s3, job: dict, recipe_id: str, image: bytes) -> None:
    s3.put_object(**_where(job["key"]), Body=image, ContentType="image/webp", IfNoneMatch="*",
                  CacheControl="private, max-age=3600", Metadata={"job": job["id"], "recipe": recipe_id})


def _stored(s3, job: dict, recipe_id: str) -> bool:
    try:
        head = s3.head_object(**_where(job["key"]))
    except ClientError:
        return False
    return (head.get("Metadata") == {"job": job["id"], "recipe": recipe_id} and head.get("ContentType") == "image/webp"
            and head.get("ContentLength", 0) > 0)


# ───── the work ─────

def _attach(table, s3, recipe_id: str, job: dict) -> str:
    """The file is stored: put it on the recipe, or remove it if the recipe moved on meanwhile."""
    def link(condition):
        now = Attr("imageJob.status").eq(job["status"])
        return _update(table, recipe_id, condition & now, {**job, "status": "READY", "at": int(time.time())}, job["key"])

    if _same_dish(table, recipe_id, job, link):
        log.info(json.dumps({"recipeId": recipe_id, "job": job["id"], "status": "READY"}))
        return "READY"
    if (_read(table, recipe_id) or {}).get("imageKey") == job["key"]:
        return "READY"  # an earlier try went through without saying so
    s3.delete_object(**_where(job["key"]))
    _move(table, recipe_id, job, "CANCELLED", "changed while storing")
    return "CANCELLED"


def _carry_on(table, s3, item: dict) -> str:
    """The same change delivered again: an earlier run stopped part way. Never asks the model a second time."""
    job = dict(item["imageJob"])
    if job["status"] == "GENERATING":
        _move(table, item["id"], job, "FAILED", "stopped while generating")  # it may have been made: don't ask again
        return job["status"]
    if job["status"] not in ("PUTTING", "UNRESOLVED"):
        return job["status"]
    if not _stored(s3, job, item["id"]):
        _move(table, item["id"], job, "UNRESOLVED", "file not found")
        raise Unresolved(job["id"])
    return _attach(table, s3, item["id"], job)


def make(table, s3, recipe_id: str) -> str:
    """→ how it ended."""
    item = _read(table, recipe_id)
    if item and item.get("imageJob"):
        return _carry_on(table, s3, item)
    load_secrets()
    settings = [os.environ.get(k) or "" for k in ("RECIPE_IMAGE_MODEL", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN")]
    if any(not v or v.startswith("<") for v in settings):  # Amplify leaves "<value will be …>" for a secret nobody set
        log.error("recipe images are on but the model or a Cloudflare secret is missing")
        return "OFF"
    if not wants(item):
        return "CANCELLED"
    new_id = uuid.uuid4().hex
    job = {"id": new_id, "key": f"{PREFIX}{new_id}.webp", "of": _dish(item), "status": "GENERATING", "at": int(time.time())}
    if not _update(table, recipe_id, _wanted() & Attr("imageJob").not_exists(), job):
        return "CANCELLED"

    try:
        if not (count_use(item["ownerId"], "recipeImages", DAILY_PER_COOK)
                and count_use("everyone", "recipeImages", DAILY_TOTAL)):
            _move(table, recipe_id, job, "FAILED", "daily limit")
            return "FAILED"
        image = render(item, *settings, lambda: _still(_read(table, recipe_id), job))
    except Superseded:
        _move(table, recipe_id, job, "CANCELLED", "changed before the request")
        return "CANCELLED"
    except Exception as e:  # noqa: BLE001 - the recipe keeps its drawn handi; see render.py for what is tried again
        code = getattr(e, "code", None)
        _move(table, recipe_id, job, "FAILED", f"{type(e).__name__}{f' {code}' if code else ''}")
        return "FAILED"

    if not _same_dish(table, recipe_id, job, lambda c: _move(table, recipe_id, job, "PUTTING", also=c)):
        _move(table, recipe_id, job, "CANCELLED", "changed while generating")
        return "CANCELLED"
    try:
        _store(s3, job, recipe_id, image)
    except Exception as e:  # noqa: BLE001 - it may have been stored all the same
        _move(table, recipe_id, job, "UNRESOLVED", type(e).__name__)
        raise Unresolved(job["id"]) from None
    return _attach(table, s3, recipe_id, job)


def just_saved(old: dict, new: dict) -> bool:
    """The one moment that starts a picture: the recipe's first save, with the photo skipped."""
    return wants(new) and old.get("status") != "SAVED"


def dropped(old: dict, new: dict) -> str | None:
    """A picture made here that its recipe no longer shows. The job has to name it too: the app writes imageKey, so on
    its own it could point at someone else's file."""
    key = old.get("imageKey")
    made = (old.get("imageJob") or {}).get("key")
    return key if key and key == made and KEY.fullmatch(key) and new.get("imageKey") != key else None


def changed(record: dict) -> str | None:
    from boto3.dynamodb.types import TypeDeserializer

    read = TypeDeserializer().deserialize
    images = record.get("dynamodb") or {}
    new, old = ({k: read(v) for k, v in (images.get(x) or {}).items()} for x in ("NewImage", "OldImage"))
    if gone := dropped(old, new):
        if (_read(_table(), old["id"]) or {}).get("imageKey") != gone:
            boto3.client("s3").delete_object(**_where(gone))
            return "REMOVED"
        return None
    if not just_saved(old, new) or os.environ.get("RECIPE_IMAGES") != "on":
        return None
    return make(_table(), boto3.client("s3"), new["id"])


def handler(event, _context):
    for record in event.get("Records") or []:
        changed(record)
