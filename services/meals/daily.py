"""F6 aggregator: MealLog stream → DailyNutrition (plan §F6).

Any insert, edit or delete of a meal recomputes that person's whole day from its logs, so it is safe to retry and
never drifts. Reads and writes go through AppSync, so a screen subscribed to DailyNutrition refreshes by itself.

The day is read through an index that can lag the stream by a moment, and two meals saved together may be handled at
the same time. So after writing, the day is read again and rewritten until two reads agree.
"""

from __future__ import annotations

import json
import logging
import time

from services.shared.appsync import gql
from services.shared.nutrients import MACROS

log = logging.getLogger()
log.setLevel(logging.INFO)

FACTS = "calories proteinG carbsG fatG fiberG sugarG sodiumMg micros"
DAY = f"id ownerId date mealCount totals {{ {FACTS} }} createdAt updatedAt"
SETTLE_S = 0.4
MAX_PASSES = 4


def micros_of(v) -> dict:
    """AWSJSON arrives as a JSON string (sometimes encoded twice) or already as a map."""
    for _ in range(3):
        if not isinstance(v, str):
            break
        try:
            v = json.loads(v)
        except ValueError:
            return {}
    return v if isinstance(v, dict) else {}


def add_up(logs: list[dict]) -> dict:
    """The day's totals from its logs' items. Items carry their own nutrition copy; `totals` is the fallback."""
    total: dict[str, float] = {}
    micros: dict[str, float] = {}
    for entry in logs:
        sources = [i.get("nutrition") for i in entry.get("items") or [] if i and i.get("nutrition")]
        for f in sources or [entry.get("totals") or {}]:
            for k in MACROS:
                if isinstance(f.get(k), (int, float)):
                    total[k] = total.get(k, 0.0) + f[k]
            for k, v in micros_of(f.get("micros")).items():
                if isinstance(v, (int, float)):
                    micros[k] = micros.get(k, 0.0) + v
    out: dict = {k: round(total.get(k, 0.0), 1) for k in MACROS}
    out["micros"] = {k: round(v, 2) for k, v in sorted(micros.items())}
    return out


def logs_for(owner: str, date: str) -> list[dict]:
    items, token = [], None
    while True:
        page = gql(
            f"""query Q($o: String!, $d: String!, $t: String) {{ mealLogsByOwnerDate(ownerId: $o, date: {{eq: $d}},
                  limit: 100, nextToken: $t) {{ items {{ id ownerId date totals {{ {FACTS} }}
                  items {{ nutrition {{ {FACTS} }} }} }} nextToken }} }}""",
            {"o": owner, "d": date, "t": token})["mealLogsByOwnerDate"]
        items += [i for i in page["items"] if i and i.get("ownerId") == owner and i.get("date") == date]
        token = page.get("nextToken")
        if not token:
            return items


def save_day(owner: str, date: str, totals: dict, count: int) -> None:
    row = {"id": f"{owner}#{date}", "ownerId": owner, "date": date, "mealCount": count,
           "totals": {**totals, "micros": json.dumps(totals["micros"])}}
    found = gql("query G($id: ID!) { getDailyNutrition(id: $id) { id } }", {"id": row["id"]})["getDailyNutrition"]
    ops = ["update", "create"] if found else ["create", "update"]
    for i, op in enumerate(ops):  # the other one covers a day created or removed in between
        name = op.capitalize()
        try:
            gql(f"mutation M($input: {name}DailyNutritionInput!) {{ {op}DailyNutrition(input: $input) {{ {DAY} }} }}",
                {"input": row})
            return
        except RuntimeError:
            if i:
                raise


def recompute(owner: str, date: str, changed: dict[str, dict | None] | None = None) -> dict:
    """`changed`: this batch's latest image per log id (None = deleted), applied over the first read only, because the
    index may not show them yet."""
    last = None
    for n in range(MAX_PASSES):
        if n:
            time.sleep(SETTLE_S)
        logs = {i["id"]: i for i in logs_for(owner, date)}
        if n == 0:
            for id_, image in (changed or {}).items():
                if image is None or image.get("date") != date:
                    logs.pop(id_, None)
                else:
                    logs[id_] = image
        now = (add_up(list(logs.values())), len(logs))
        if now == last:
            break
        save_day(owner, date, *now)
        last = now
    return last[0]


def from_stream(image: dict | None) -> dict | None:
    """A DynamoDB stream image as plain Python values."""
    if not image:
        return None

    def plain(v: dict):
        (kind, x), = v.items()
        if kind == "N":
            return float(x)
        if kind == "M":
            return {k: plain(y) for k, y in x.items()}
        if kind == "L":
            return [plain(y) for y in x]
        return None if kind == "NULL" else x

    return {k: plain(v) for k, v in image.items()}


def handler(event, _context):
    days: dict[tuple[str, str], dict[str, dict | None]] = {}
    for rec in event.get("Records") or []:
        new = from_stream(rec["dynamodb"].get("NewImage"))
        old = from_stream(rec["dynamodb"].get("OldImage"))
        for image in (old, new):  # both: an edit can move a meal to another day
            if image and image.get("ownerId") and image.get("date"):
                days.setdefault((image["ownerId"], image["date"]), {})[image["id"]] = new
    for (owner, date), changed in days.items():
        recompute(owner, date, changed)
    log.info(json.dumps({"records": len(event.get("Records") or []), "days": len(days)}))
