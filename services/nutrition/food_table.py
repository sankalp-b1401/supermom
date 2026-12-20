"""Writes data/seed/foods.json into the FoodItem DynamoDB table.

Runs as a deploy-time Lambda (amplify/functions/seed-foods): CDK re-runs it whenever its bundle, and so
foods.json, changes. The local script services/nutrition/seed/load_food_table.py uses the same code.
Idempotent: items are keyed by their stable seed id (ing-onion, indb-ASC096), so a rerun overwrites in place.
"""

from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

from services.shared.nutrients import MACROS

FOODS = Path(__file__).resolve().parents[2] / "data" / "seed" / "foods.json"
log = logging.getLogger()
log.setLevel(logging.INFO)


def to_item(f: dict, now: str) -> dict:
    per = f.get("per100g") or {}
    micros = {k: v for k, v in per.items() if k not in MACROS and v is not None}
    per100g = {k: per.get(k) for k in MACROS if per.get(k) is not None}
    per100g["micros"] = json.dumps(micros)  # AWSJSON fields are stored as JSON strings
    item = {
        "id": f["id"],
        "__typename": "FoodItem",
        "canonicalName": f["canonicalName"],
        "aliases": [*(f.get("aliases") or []), *(f.get("localNames") or [])],
        "per100g": per100g,
        "householdMeasures": json.dumps(f.get("householdMeasures") or {}),
        "dietFlags": f.get("dietFlags") or [],
        "allergens": f.get("allergens") or [],
        "dataSource": f.get("dataSource"),
        "createdAt": now,
        "updatedAt": now,
    }
    return json.loads(json.dumps(item), parse_float=Decimal)  # DynamoDB wants Decimal, not float


def items() -> list[dict]:
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    return [to_item(f, now) for f in json.loads(FOODS.read_text(encoding="utf-8"))]


def write(table_name: str) -> int:
    import boto3

    rows = items()
    with boto3.resource("dynamodb").Table(table_name).batch_writer(overwrite_by_pkeys=["id"]) as batch:
        for it in rows:
            batch.put_item(Item=it)
    return len(rows)


def handler(_event, _context):
    n = write(os.environ["FOOD_TABLE"])
    log.info("wrote %d foods to %s", n, os.environ["FOOD_TABLE"])
    return {"written": n}
