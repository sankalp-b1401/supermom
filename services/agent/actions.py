"""What the agent may write, and only these two things (plan §F5 "human in the loop"):

- A meal log is only proposed. The agent saves a PendingAction and shows a card; the meal is logged when the cook taps
  Confirm, which calls POST /actions/{id}/confirm. Single use, and it expires after 30 minutes.
- A recipe the cook asked to keep is saved as a DRAFT, which they review in their book.

The logged meal takes the action's id, so confirming twice (a retry, a double tap) can never log it twice.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone
from functools import lru_cache

from services.agent import store
from services.goals.values import FACTS
from services.importer import draft as drafts
from services.meals import quick
from services.meals.daily import add_up, micros_of
from services.nutrition.foods import FoodIndex
from services.nutrition.recipe import add_nutrition
from services.shared import llm
from services.shared.appsync import gql
from services.shared.nutrients import MACROS

log = logging.getLogger("agent")

EXPIRES = timedelta(minutes=30)
BACK_DAYS = 30
USUAL_HOUR = {"BREAKFAST": 9, "LUNCH": 13, "SNACK": 17, "DINNER": 20}  # as in src/lib/meals.ts
LOG_FIELDS = "id ownerId date mealType"


class ActionGone(Exception):
    """The card can't be used any more. The message is safe to show."""


def _utc(d: datetime) -> str:
    return d.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


@lru_cache(maxsize=1)
def foods() -> FoodIndex:
    return FoodIndex.load()


# ───────────── food text → items ─────────────

def read_foods(text: str) -> list[dict]:
    """"2 rotis, 1 katori dal" → meal items with nutrition. Raises ValueError with a message."""
    try:
        return quick.parse(text, foods(), llm.llm())["items"]
    except llm.LlmError as e:
        log.warning("reading foods failed: %s", e)
        raise ValueError("The nutrition lookup is busy. Tell the cook to try again in a minute.") from None


def recipe_item(user_id: str, recipe_id: str, servings: float) -> dict:
    """Servings of a recipe from their book, with a copy of its nutrition."""
    r = gql(f"""query R($id: ID!) {{ getRecipe(id: $id) {{ id ownerId title
            nutrition {{ perServing {{ {FACTS} }} }} }} }}""", {"id": recipe_id})["getRecipe"]
    if not r or r.get("ownerId") != user_id:
        raise ValueError("No recipe with that id in their book. Put the dish in `foods` instead.")
    if not 0 < servings <= 20:
        raise ValueError("Servings must be between 0 and 20.")
    per = (r.get("nutrition") or {}).get("perServing")
    item = {"kind": "RECIPE", "recipeId": r["id"], "name": r["title"], "servings": round(servings, 2)}
    if per:
        item["nutrition"] = {
            **{k: round(per[k] * servings, 0 if k in ("calories", "sodiumMg") else 1) for k in MACROS
               if isinstance(per.get(k), (int, float))},
            "micros": {k: round(v * servings, 2) for k, v in micros_of(per.get("micros")).items()
                       if isinstance(v, (int, float))}}
    return item


# ───────────── meal log: propose, confirm, cancel ─────────────

def eaten_at(day: str, meal: str, now: datetime) -> datetime:
    """Now for the meal of the moment, its usual hour for an earlier one. Never in the future."""
    d = datetime.fromisoformat(day)
    usual = now.replace(year=d.year, month=d.month, day=d.day, hour=USUAL_HOUR[meal], minute=0, second=0, microsecond=0)
    h = now.hour
    current = "BREAKFAST" if h < 11 else "LUNCH" if h < 16 else "SNACK" if h < 19 else "DINNER"
    return now if day == now.date().isoformat() and (meal == current or usual > now) else usual


def propose_meal(user_id: str, conversation_id: str, now: datetime, meal: str, day: str | None, foods_text: str | None,
                 recipes: list[dict] | None) -> dict:
    """Saves the proposal → the MEAL_LOG_CONFIRM card. Raises ValueError."""
    if meal not in USUAL_HOUR:
        raise ValueError("meal_type must be BREAKFAST, LUNCH, SNACK or DINNER.")
    try:
        when = datetime.fromisoformat(day).date() if day else now.date()
    except ValueError:
        raise ValueError("Give the date as YYYY-MM-DD.") from None
    if not now.date() - timedelta(days=BACK_DAYS) <= when <= now.date():
        raise ValueError("Only meals already eaten, from the last 30 days, can be logged.")
    items = []
    for r in recipes or []:
        if isinstance(r, dict) and r.get("recipe_id"):
            items.append(recipe_item(user_id, str(r["recipe_id"]), float(r.get("servings") or 1)))
    if (foods_text or "").strip():
        items += read_foods(foods_text)
    if not items:
        raise ValueError("Say what they ate: `foods` as text, or `recipes` from their book.")
    totals = add_up([{"items": items}])
    stored = [{**i, "nutrition": {**i["nutrition"], "micros": json.dumps(i["nutrition"].get("micros") or {})}}
              if i.get("nutrition") else i for i in items]
    expires = datetime.now(timezone.utc) + EXPIRES
    payload = {
        "conversationId": conversation_id,
        "log": {"date": when.isoformat(), "mealType": meal, "eatenAt": _utc(eaten_at(when.isoformat(), meal, now)),
                "items": stored, "totals": {**totals, "micros": json.dumps(totals["micros"])}, "source": "AGENT"},
    }
    made = gql("mutation A($in: CreatePendingActionInput!) { createPendingAction(input: $in) { id } }",
               {"in": {"ownerId": user_id, "type": "LOG_MEAL", "payload": json.dumps(payload),
                       "expiresAt": _utc(expires), "ttl": int(expires.timestamp())}})["createPendingAction"]
    return {
        "type": "MEAL_LOG_CONFIRM", "actionId": made["id"], "state": "PENDING",
        "data": {"date": when.isoformat(), "mealType": meal, "expiresAt": _utc(expires),
                 "items": [{**{k: v for k, v in i.items() if k != "nutrition"},
                            "calories": (i.get("nutrition") or {}).get("calories")} for i in items],
                 "totals": {k: totals[k] for k in ("calories", "proteinG", "carbsG", "fatG")}},
    }


def _payload(v) -> dict:
    for _ in range(2):  # AWSJSON may come back encoded twice
        if isinstance(v, str):
            v = json.loads(v)
    return v


def _load(user_id: str, action_id: str) -> dict | None:
    a = gql("query A($id: ID!) { getPendingAction(id: $id) { id ownerId type payload expiresAt } }",
            {"id": action_id})["getPendingAction"]
    return a if a and a.get("ownerId") == user_id else None


def _logged(user_id: str, action_id: str) -> dict | None:
    m = gql(f"query L($id: ID!) {{ getMealLog(id: $id) {{ {LOG_FIELDS} }} }}", {"id": action_id})["getMealLog"]
    return m if m and m.get("ownerId") == user_id else None


def _finish(action: dict, state: str) -> None:
    """Marks the card in the saved message and drops the action. Never undoes what was already done."""
    try:
        store.mark_card(action["ownerId"], _payload(action["payload"]).get("conversationId"), action["id"], state)
        gql("mutation D($in: DeletePendingActionInput!) { deletePendingAction(input: $in) { id } }",
            {"in": {"id": action["id"]}})
    except Exception:  # noqa: BLE001
        log.exception("could not tidy up action %s", action["id"])


def confirm(user_id: str, action_id: str) -> dict:
    """Runs the action → {"state", "log"}. Raises ActionGone."""
    action = _load(user_id, action_id)
    done = _logged(user_id, action_id)
    if done:
        if action:
            _finish(action, "CONFIRMED")
        return {"state": "CONFIRMED", "log": done}
    if not action or action.get("type") != "LOG_MEAL":
        raise ActionGone("This card has expired. Ask me to log it again.")
    if datetime.fromisoformat(action["expiresAt"].replace("Z", "+00:00")) < datetime.now(timezone.utc):
        _finish(action, "EXPIRED")
        raise ActionGone("This card has expired. Ask me to log it again.")
    entry = {**_payload(action["payload"])["log"], "id": action_id, "ownerId": user_id}
    try:
        # The whole record is asked back so screens that listen for meals get all of it.
        made = gql(f"""mutation L($in: CreateMealLogInput!) {{ createMealLog(input: $in) {{ {LOG_FIELDS} eatenAt source
                   totals {{ {FACTS} }} items {{ kind recipeId name servings quantity unit grams nutrition {{ {FACTS} }} }}
                   createdAt updatedAt }} }}""", {"in": entry})["createMealLog"]
    except RuntimeError:
        made = _logged(user_id, action_id)  # a second tap at the same moment got there first
        if not made:
            raise
    _finish(action, "CONFIRMED")
    return {"state": "CONFIRMED", "log": {k: made[k] for k in ("id", "date", "mealType")}}


def cancel(user_id: str, action_id: str) -> dict:
    if _logged(user_id, action_id):
        raise ActionGone("That meal is already logged. You can delete it in your log.")
    action = _load(user_id, action_id)
    if action:
        _finish(action, "CANCELLED")
    return {"state": "CANCELLED"}


# ───────────── save a recipe as a draft ─────────────

def save_draft(user_id: str, recipe: dict) -> dict:
    """The agent's recipe → a DRAFT in the cook's book → the created record's fields for the card. Raises ValueError."""
    lines, steps = recipe.get("ingredients") or [], recipe.get("steps") or []
    draft = drafts.clean({
        "isRecipe": True, "title": recipe.get("title"), "description": recipe.get("description"),
        "cuisine": recipe.get("cuisine"), "course": [str(c).capitalize() for c in recipe.get("course") or []],
        "servings": recipe.get("servings"), "prepTimeMin": recipe.get("prep_min"), "cookTimeMin": recipe.get("cook_min"),
        "tags": recipe.get("tags"), "missingFields": [],
        "ingredients": [{"raw": i.get("line"), "name": i.get("name") or i.get("line"), "quantity": i.get("quantity"),
                         "unit": i.get("unit"), "preparation": i.get("preparation"), "group": i.get("group"),
                         "optional": bool(i.get("optional"))} for i in lines if isinstance(i, dict)],
        "steps": [{"text": s.get("text"), "durationMin": s.get("duration_min"), "resource": s.get("resource"),
                   "handsOn": bool(s.get("hands_on"))} for s in steps if isinstance(s, dict)],
    })
    if not draft["isRecipe"] or not draft["steps"] or not draft["servings"]:
        raise ValueError("A recipe needs a title, servings, ingredients and steps.")
    item = drafts.to_recipe(draft, owner_id=user_id, source={"type": "AGENT"},
                            creator={"type": "AI", "name": "Supermom"})
    try:
        add_nutrition(item)
    except Exception as e:  # noqa: BLE001 - still worth saving; the app works it out again on save
        log.warning("nutrition for a saved idea failed: %s", e)
    made = gql("mutation C($in: CreateRecipeInput!) { createRecipe(input: $in) { id title } }",
               {"in": {k: v for k, v in item.items() if v is not None}})["createRecipe"]
    per = (item.get("nutrition") or {}).get("perServing") or {}
    return {"recipeId": made["id"], "title": made["title"], "totalTimeMin": item.get("totalTimeMin"),
            "servings": item["servings"], "kcal": round(per["calories"]) if per.get("calories") else None,
            "proteinG": round(per["proteinG"], 1) if per.get("proteinG") else None, "course": item["course"],
            "ingredients": len(item["ingredients"]), "steps": len(item["steps"])}
