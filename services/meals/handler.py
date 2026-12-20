"""parseQuickLog(text | s3Key) — AppSync Lambda resolver (plan §F6). Reads the text or recording; saves nothing: the app shows the items,
the eater corrects them, and the app creates the MealLog."""

from __future__ import annotations

import json
import logging
import os
import time

import boto3

from services.agent.quota import count_use
from services.meals import quick
from services.nutrition.foods import FoodIndex
from services.shared import llm
from services.shared.appsync import load_secrets

log = logging.getLogger()
log.setLevel(logging.INFO)
DAILY_LIMIT = 60
MAX_AUDIO = 5 * 1024 * 1024  # the app stops at a minute
MIME = {"webm": "audio/webm", "wav": "audio/wav", "ogg": "audio/ogg", "mp3": "audio/mpeg", "aac": "audio/aac", "3gp": "audio/3gpp"}

_index: FoodIndex | None = None


def index() -> FoodIndex:
    global _index
    if _index is None:
        _index = FoodIndex.load()
    return _index


def recording(key: str) -> llm.Media:
    if not key.startswith("imports/") or ".." in key:
        raise ValueError("I couldn't open that recording. Try again.")
    obj = boto3.client("s3").get_object(Bucket=os.environ["IMPORT_BUCKET"], Key=key)
    if obj["ContentLength"] > MAX_AUDIO:
        raise ValueError(quick.TOO_LONG)
    return llm.Media("audio", mime=MIME.get(key.rsplit(".", 1)[-1].lower(), "audio/mp4"), data=obj["Body"].read())


def handler(event, _context):
    t0 = time.time()
    identity = event.get("identity") or {}
    caller = identity.get("sub") or (identity.get("claims") or {}).get("sub")
    if not caller:
        raise ValueError("Sign in to log a meal.")
    load_secrets()
    if not count_use(caller, "quickLogs", DAILY_LIMIT):
        raise ValueError(f"You've typed {DAILY_LIMIT} meals today. You can still log from your recipes.")
    client = llm.llm()
    try:
        args = event.get("arguments") or {}
        if args.get("s3Key"):
            out = quick.listen(recording(args["s3Key"]), index(), client)
        else:
            out = quick.parse(args.get("text"), index(), client)
    except llm.LlmError as e:
        log.warning("quick log AI failed: %s", e)
        raise ValueError("Supermom is a little busy. Try again in a minute.") from None
    log.info(json.dumps({"ms": int((time.time() - t0) * 1000), "items": len(out["items"]), "usedAi": out["usedAi"],
                         "aiUsage": getattr(client, "usage", None)}))
    for i in out["items"]:
        if i["nutrition"]:
            i["nutrition"]["micros"] = json.dumps(i["nutrition"]["micros"])  # AWSJSON
    return {"items": out["items"], "mealType": out["mealType"], "daysAgo": out["daysAgo"]}
