"""parseQuickLog(text) — AppSync Lambda resolver (plan §F6). Reads the text; saves nothing: the app shows the items,
the eater corrects them, and the app creates the MealLog."""

from __future__ import annotations

import json
import logging
import time

from services.agent.quota import count_use
from services.meals import quick
from services.nutrition.foods import FoodIndex
from services.shared import llm
from services.shared.appsync import load_secrets

log = logging.getLogger()
log.setLevel(logging.INFO)
DAILY_LIMIT = 60

_index: FoodIndex | None = None


def index() -> FoodIndex:
    global _index
    if _index is None:
        _index = FoodIndex.load()
    return _index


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
        out = quick.parse((event.get("arguments") or {}).get("text"), index(), client)
    except llm.LlmError as e:
        log.warning("quick log AI failed: %s", e)
        raise ValueError("Supermom is a little busy. Try again in a minute.") from None
    log.info(json.dumps({"ms": int((time.time() - t0) * 1000), "items": len(out["items"]), "usedAi": out["usedAi"],
                         "aiUsage": getattr(client, "usage", None)}))
    for i in out["items"]:
        i["nutrition"]["micros"] = json.dumps(i["nutrition"]["micros"])  # AWSJSON
    return {"items": out["items"], "mealType": out["mealType"]}
