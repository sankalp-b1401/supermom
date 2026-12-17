"""computeNutrition(recipeId) — AppSync Lambda resolver (plan §F2/F4).

Reads the caller's recipe, runs the nutrition engine on its ingredient lines, writes back:
- recipe.nutrition (perServing, total, confidence, method, unmatched)
- recipe.dietFlags
- per ingredient: canonicalName, grams, gramsEstimated, foodItemId (what the app typed is kept as is)
and returns the updated recipe.

Environment: RECIPE_TABLE (DynamoDB table name), AI_PROVIDER (gemini | bedrock | none),
GEMINI_API_KEY (an Amplify secret, read from SSM at cold start via AMPLIFY_SSM_ENV_CONFIG).
"""

from __future__ import annotations

import json
import logging
import os
import time
from decimal import Decimal

import boto3

from services.nutrition.engine import NutritionEngine
from services.nutrition.foods import FoodIndex
from services.shared import llm

log = logging.getLogger()
log.setLevel(logging.INFO)

_engine: NutritionEngine | None = None


def _load_secrets() -> None:
    """Amplify custom functions get secrets as SSM paths in AMPLIFY_SSM_ENV_CONFIG; fetch them once."""
    config = json.loads(os.environ.get("AMPLIFY_SSM_ENV_CONFIG") or "{}")
    if not config:
        return
    paths = [p for v in config.values() for p in (v.get("path"), v.get("sharedPath")) if p]
    res = boto3.client("ssm").get_parameters(Names=paths, WithDecryption=True)
    found = {p["Name"]: p["Value"] for p in res.get("Parameters", [])}
    for key, v in config.items():
        value = found.get(v.get("path")) or found.get(v.get("sharedPath"))
        if value:
            os.environ[key] = value


def engine() -> NutritionEngine:
    global _engine
    if _engine is None:
        _load_secrets()
        emb = llm.embedder()
        index = FoodIndex.load(embed=emb.embed if emb else None, embed_model=getattr(emb, "model_id", None))
        _engine = NutritionEngine(index, llm.llm())
    return _engine


def _to_dynamo(v):
    if isinstance(v, float):
        return Decimal(str(v))
    if isinstance(v, dict):
        return {k: _to_dynamo(x) for k, x in v.items() if x is not None}
    if isinstance(v, list):
        return [_to_dynamo(x) for x in v]
    return v


def _from_dynamo(v):
    if isinstance(v, Decimal):
        return int(v) if v == v.to_integral_value() else float(v)
    if isinstance(v, dict):
        return {k: _from_dynamo(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_from_dynamo(x) for x in v]
    return v


def _facts_for_storage(f: dict) -> dict:
    out = dict(f)
    out["micros"] = json.dumps(f.get("micros") or {})  # AWSJSON fields are stored as JSON strings
    return out


def handler(event, _context):
    t0 = time.time()
    recipe_id = (event.get("arguments") or {}).get("recipeId")
    caller = ((event.get("identity") or {}).get("sub")) or ((event.get("identity") or {}).get("claims") or {}).get("sub")
    if not recipe_id or not caller:
        raise ValueError("recipeId and a signed-in caller are required.")
    table = boto3.resource("dynamodb").Table(os.environ["RECIPE_TABLE"])
    item = table.get_item(Key={"id": recipe_id}).get("Item")
    if not item or item.get("ownerId") != caller:
        raise ValueError("Recipe not found.")  # same message either way: don't reveal other people's ids

    recipe = _from_dynamo(item)
    ingredients = [i for i in (recipe.get("ingredients") or []) if i]
    result = engine().compute_recipe([i.get("raw") or "" for i in ingredients], recipe.get("servings") or 1,
                                     recipe.get("title"))

    enriched = []
    for ing, line in zip(ingredients, result["lines"]):
        ing = dict(ing)
        for key in ("canonicalName", "grams", "gramsEstimated", "foodItemId"):
            ing.pop(key, None)
            if line.get(key) is not None and not line.get("skipped"):
                ing[key] = line[key]
        enriched.append(ing)

    n = result["nutrition"]
    nutrition = {
        "perServing": _facts_for_storage(n["perServing"]),
        "total": _facts_for_storage(n["total"]),
        "confidence": n["confidence"],
        "method": n["method"],
        "unmatched": n["unmatched"],
    }
    updated = table.update_item(
        Key={"id": recipe_id},
        UpdateExpression="SET nutrition = :n, dietFlags = :d, ingredients = :i",
        ConditionExpression="ownerId = :o",
        ExpressionAttributeValues={":n": _to_dynamo(nutrition), ":d": result["dietFlags"],
                                   ":i": _to_dynamo(enriched), ":o": caller},
        ReturnValues="ALL_NEW",
    )["Attributes"]
    usage = getattr(engine().llm, "usage", None)
    log.info(json.dumps({"recipeId": recipe_id, "ms": int((time.time() - t0) * 1000), "method": n["method"],
                         "confidence": n["confidence"], "unmatched": len(n["unmatched"]), "aiUsage": usage}))
    return _from_dynamo(updated)
