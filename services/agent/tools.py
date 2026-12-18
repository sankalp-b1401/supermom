"""Agent tools (plan §F5 "Tools"). v1: profile and recipe book. v2: goals, nutrition, meals, the kitchen scheduler, the
season, and two writes (propose a meal log, save a recipe draft).

Built per request around one Kit for the verified user, so the user id is bound server-side and never an argument the
model could change. Each tool has a friendly status line the app shows while it runs. Tools that make a card add it to
`kit.cards`; the turn sends those after the reply.

Schemas are written out by hand with optional values simply left out: the providers differ on unions with null and on
nested references, and this form works with both.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field

from services.agent import actions, schedule
from services.agent.book import Book, has_allergen
from services.agent.day import Day, meal_text, rounded
from services.importer.draft import COURSES, RESOURCES, UNITS
from services.seasonal import calendar

log = logging.getLogger("agent")

STATUS = {
    "get_profile": "Checking your preferences…",
    "search_recipes": "Checking your recipe book…",
    "get_recipe": "Opening the recipe…",
    "get_goal_progress": "Checking your goals…",
    "get_nutrition_summary": "Adding up your nutrition…",
    "get_meal_logs": "Looking at what you ate…",
    "estimate_nutrition": "Working out the nutrition…",
    "propose_meal_log": "Writing down your meal…",
    "save_recipe_draft": "Saving it to your book…",
    "plan_cooking_schedule": "Planning your kitchen…",
    "get_seasonal_context": "Checking what's in season…",
}


@dataclass
class Kit:
    """Everything one turn's tools work with."""

    book: Book
    day: Day
    profile: dict
    conversation_id: str
    cards: list[dict] = field(default_factory=list)
    saved: set[str] = field(default_factory=set)  # titles saved this turn

    @property
    def allergies(self) -> list[str]:
        return [a for a in self.profile.get("allergies") or [] if a]

    def put(self, card: dict, replaces=lambda old: False) -> None:
        self.cards = [c for c in self.cards if not (c["type"] == card["type"] and replaces(c))] + [card]


# ───────────── what each tool does ─────────────

def get_profile(kit: Kit) -> dict:
    return kit.book.profile()


def search_recipes(kit: Kit, query=None, max_total_minutes=None, include_ingredients=None, exclude_ingredients=None,
                   tags=None, course=None, diet=None, in_season=False, limit=5) -> dict:
    season = (kit.day.today, calendar.region(kit.profile.get("homeCuisine"))) if in_season else None
    found = kit.book.search(query, max_total_minutes, include_ingredients, exclude_ingredients, tags, course, diet,
                            limit, allergies=kit.allergies, season=season)
    if not found:
        return {"results": [], "note": f"No match in their book of {len(kit.book.recipes())} recipes. "
                                       "Suggest your own idea and mark it as new."}
    return {"results": found}


def get_recipe(kit: Kit, recipe_id: str) -> dict:
    return kit.book.recipe(recipe_id) or {"error": "No recipe with that id in their book."}


def get_goal_progress(kit: Kit) -> dict:
    goals = kit.day.goals()
    today = kit.day.nutrition()
    out = {"goals": goals, "eaten_today": rounded(today[-1]["totals"]) if today else "nothing logged today"}
    if not goals:
        out["note"] = "They have no active goals. They can set one in the Goals tab."
    return out


def get_nutrition_summary(kit: Kit, start_date=None, end_date=None) -> dict:
    first, last = kit.day.span(start_date, end_date)
    rows = kit.day.nutrition(start_date, end_date)
    if not rows:
        return {"from": first, "to": last, "days": [], "note": "Nothing was logged in these days."}
    total: dict[str, float] = {}
    days = [{"date": r["date"], "meals": r["mealCount"], **rounded(r["totals"])} for r in rows]
    for d in days:
        for k, v in d.items():
            if k not in ("date", "meals"):
                total[k] = total.get(k, 0) + v
    return {"from": first, "to": last, "days": days, "days_logged": len(days),
            "average_per_logged_day": {k: round(v / len(days), 1) for k, v in total.items()}}


def get_meal_logs(kit: Kit, start_date=None, end_date=None) -> dict:
    rows = kit.day.meals(start_date, end_date)
    return {"meals": [{"date": m["date"], "meal": m["mealType"].lower(),
                       "items": [meal_text(i) for i in m.get("items") or [] if i],
                       "kcal": round((m.get("totals") or {}).get("calories") or 0),
                       "protein_g": round((m.get("totals") or {}).get("proteinG") or 0, 1)} for m in rows[-40:]]}


def estimate_nutrition(kit: Kit, foods: str) -> dict:
    items = actions.read_foods(foods)
    total = actions.add_up([{"items": items}])
    return {"items": [{"food": meal_text(i), "grams": i.get("grams"), **rounded(i.get("nutrition"))} for i in items],
            "total": rounded(total), "note": "Estimates. Say about or ≈."}


def propose_meal_log(kit: Kit, meal_type: str, date=None, foods=None, recipes=None) -> dict:
    card = actions.propose_meal(kit.book.user_id, kit.conversation_id, kit.day.now, meal_type, date, foods, recipes)
    d = card["data"]
    kit.put(card, lambda old: (old["data"]["date"], old["data"]["mealType"]) == (d["date"], d["mealType"]))
    return {"card_shown": True, "items": [meal_text(i) for i in d["items"]], "totals": d["totals"],
            "note": "NOT logged yet. The app shows a card with Confirm: ask them to check it and tap Confirm. Never say "
                    "it is logged."}


def save_recipe_draft(kit: Kit, **recipe) -> dict:
    title = str(recipe.get("title") or "").strip()
    if title.lower() in kit.saved:
        return {"error": "Already saved this turn."}
    text = " ".join([title] + [str(i.get("line") or "") for i in recipe.get("ingredients") or [] if isinstance(i, dict)])
    clash = [a for a in kit.allergies if has_allergen(a, text)]
    if clash:
        return {"error": f"Not saved: it contains {', '.join(clash)}, which the cook is allergic to. Change the recipe "
                         "first and tell them what you swapped."}
    data = actions.save_draft(kit.book.user_id, recipe)
    kit.saved.add(title.lower())
    kit.put({"type": "RECIPE_SAVED", "data": data})
    return {"saved_as_draft": data["title"], "kcal_per_serving": data["kcal"], "protein_g_per_serving": data["proteinG"],
            "note": "A card with Review is shown. Tell them it's in their book as a draft to look over."}


def equipment(profile: dict, given: dict | None) -> tuple[dict[str, int], list[str]]:
    """The kitchen from the profile, changed by what the cook said this time → (equipment, what was assumed)."""
    k, assumed = profile.get("kitchen") or {}, []
    if not k.get("burners"):
        assumed.append("2 burners")
    if k.get("pressureCooker") is None:
        assumed.append("1 pressure cooker")
    have = {"BURNER": k.get("burners") or 2, "PRESSURE_COOKER": 0 if k.get("pressureCooker") is False else 1,
            "PARAAT": 1, "OVEN": int(bool(k.get("oven"))), "MICROWAVE": int(bool(k.get("microwave")))}
    said = {"burners": "BURNER", "pressure_cookers": "PRESSURE_COOKER", "paraats": "PARAAT", "ovens": "OVEN",
            "microwaves": "MICROWAVE"}
    for name, kind in said.items():
        n = (given or {}).get(name)
        if isinstance(n, (int, float)) and not isinstance(n, bool) and 0 <= n <= 12:
            have[kind] = int(n)
            assumed = [a for a in assumed if name.rstrip("s").replace("_", " ") not in a]
    return have, assumed


def plan_cooking_schedule(kit: Kit, dishes: list[dict], kitchen=None, cooks=1, start_at=None, ready_by=None) -> dict:
    full = []
    for d in dishes or []:
        if not isinstance(d, dict):
            continue
        if not d.get("steps") and d.get("recipe_id"):
            r = kit.book.recipe(str(d["recipe_id"]))
            if not r:
                raise ValueError(f"No recipe with id {d['recipe_id']} in their book. Give that dish's steps instead.")
            steps = r.get("steps") or []
            place = {s.get("order"): n for n, s in enumerate(steps, 1)}
            d = {**d, "name": d.get("name") or r["title"], "steps": [
                {"task": s["text"], "duration_min": s.get("durationMin"), "resource": s.get("resource"),
                 "hands_on": s.get("handsOn", False) if s.get("resource") else None,
                 **({"depends_on": [place[o] for o in s["dependsOn"] if o in place]} if s.get("dependsOn") else {})}
                for s in steps]}
        full.append(d)
    have, assumed = equipment(kit.profile, kitchen)
    p = schedule.plan(full, have, int(cooks or 1))
    t = schedule.when(p["minutes"], kit.day.now, start_at, ready_by)
    kit.put({"type": "COOKING_TIMELINE", "data": schedule.card(p, t)}, lambda old: True)
    out = schedule.result(p, t)
    if assumed:
        out["assumed"] = f"Their kitchen isn't filled in, so this assumes {' and '.join(assumed)}. Say so."
    return out


def get_seasonal_context(kit: Kit) -> dict:
    return calendar.context(kit.day.today, kit.profile.get("homeCuisine"))


# ───────────── how the model sees them ─────────────

def _obj(props: dict, required: list[str] | None = None) -> dict:
    return {"type": "object", "properties": props, "required": required or []}


def _s(description: str, **more) -> dict:
    return {"type": "string", "description": description, **more}


def _list(description: str) -> dict:
    return {"type": "array", "items": {"type": "string"}, "description": description}


_FROM = {"start_date": _s("First day, YYYY-MM-DD. Leave out for today."),
         "end_date": _s("Last day, YYYY-MM-DD. Leave out for today.")}

_STEP = _obj({
    "task": _s("A few words: 'Pressure cook rajma', 'Knead dough'."),
    "duration_min": {"type": "integer"},
    "resource": _s("What it occupies for that whole time. PRESSURE_COOKER already includes a burner. NONE for "
                   "chopping, soaking and resting.", enum=RESOURCES),
    "hands_on": {"type": "boolean", "description": "True if the cook must be there the whole time (rolling, stirring, "
                                                   "chopping). False for soaking, whistles, simmering, resting."},
    "depends_on": {"type": "array", "items": {"type": "integer"},
                   "description": "Numbers (from 1) of this dish's steps that must finish first. Leave out when it simply "
                                  "follows the step before; [] when it can start at any time."},
}, ["task", "duration_min", "resource", "hands_on"])

SPECS: dict[str, tuple] = {
    "get_profile": (get_profile, "The cook's profile: name, diet, allergies, dislikes, home cuisine, household size and "
                    "kitchen equipment. Fields they skipped are missing.", _obj({})),
    "search_recipes": (
        search_recipes,
        "Search the cook's own recipe book. Returns ranked summaries (recipe_id, title, total minutes, servings, kcal and "
        "protein per serving, course, tags, how often cooked, why it matched). Recipes containing their allergens are "
        "always left out.",
        _obj({
            "query": _s("Words to match in the title, tags, cuisine, description or ingredients ('dal', 'punjabi "
                        "lunch'). Leave out to list recipes that pass the other filters."),
            "max_total_minutes": {"type": "integer"},
            "include_ingredients": _list("Only recipes that use all of these."),
            "exclude_ingredients": _list("Leave out recipes that use any of these."),
            "tags": _list("Only recipes with at least one of these tags (\"mom's\", 'sunday')."),
            "course": _s("breakfast, lunch, dinner, main, side, snack, sweet, drink or soup."),
            "diet": _s("vegetarian, eggetarian, vegan or jain."),
            "in_season": {"type": "boolean", "description": "True for only recipes that use produce in season now."},
            "limit": {"type": "integer", "description": "1 to 10, normally 5."},
        })),
    "get_recipe": (get_recipe, "One recipe from the cook's book in full: ingredients with amounts, steps with durations "
                   "and equipment, notes.", _obj({"recipe_id": _s("From search_recipes.")}, ["recipe_id"])),
    "get_goal_progress": (
        get_goal_progress,
        "Where each of their goals stands right now (current, target, remaining, expected by now, status) and everything "
        "eaten today. Use it for 'am I short on protein?', 'what should I eat to hit my goal?'.", _obj({})),
    "get_nutrition_summary": (get_nutrition_summary, "Daily nutrition totals over a range of days, with the average. For "
                              "'how was my week?'. At most 31 days.", _obj(_FROM)),
    "get_meal_logs": (get_meal_logs, "The meals they logged, with items. Use it to avoid suggesting what they just ate.",
                      _obj(_FROM)),
    "estimate_nutrition": (
        estimate_nutrition,
        "Nutrition for foods that aren't recipes in their book, from the food table. Use it for numbers instead of "
        "guessing.",
        _obj({"foods": _s("Foods with amounts, separated by commas: '100 g paneer, 1 glass milk, 2 rotis'.")}, ["foods"])),
    "propose_meal_log": (
        propose_meal_log,
        "Prepare a meal log for something they have eaten. Shows a card; nothing is logged until they tap Confirm. Call "
        "it when they say what they ate and want it logged, also to correct an earlier card.",
        _obj({
            "meal_type": _s("Which meal. Pick from what they said, or the time of day.",
                            enum=["BREAKFAST", "LUNCH", "SNACK", "DINNER"]),
            "date": _s("YYYY-MM-DD. Leave out for today."),
            "foods": _s("What they ate with amounts, separated by commas, in their words: '1 plate poha, 1 cup chai'."),
            "recipes": {"type": "array", "description": "Dishes that are recipes in their book.", "items": _obj(
                {"recipe_id": _s("From search_recipes."), "servings": {"type": "number"}}, ["recipe_id", "servings"])},
        }, ["meal_type"])),
    "save_recipe_draft": (
        save_recipe_draft,
        "Save a recipe you wrote to their book, as a draft they review. Only when they ask to save it or say yes to your "
        "offer. Give the complete recipe as discussed, for the servings discussed.",
        _obj({
            "title": _s("The dish name only."),
            "description": _s("One sentence."),
            "cuisine": _s("'Punjabi', 'Indo-Chinese'."),
            "course": {"type": "array", "items": {"type": "string", "enum": COURSES}},
            "servings": {"type": "integer"},
            "prep_min": {"type": "integer"},
            "cook_min": {"type": "integer"},
            "ingredients": {"type": "array", "items": _obj({
                "line": _s("As a cook writes it: '2 medium onions, finely chopped'."),
                "name": _s("'onion'"),
                "quantity": {"type": "number"},
                "unit": _s("Leave out for 'to taste'.", enum=UNITS),
                "group": _s("Section, such as 'For the tadka'."),
                "optional": {"type": "boolean"},
            }, ["line", "name"])},
            "steps": {"type": "array", "items": _obj({
                "text": _s("One short instruction."),
                "duration_min": {"type": "integer"},
                "resource": {"type": "string", "enum": RESOURCES},
                "hands_on": {"type": "boolean"},
            }, ["text", "duration_min", "resource", "hands_on"])},
            "tags": _list("Up to 4 short lowercase tags."),
        }, ["title", "servings", "ingredients", "steps"])),
    "plan_cooking_schedule": (
        plan_cooking_schedule,
        "Work out exactly when each step of several dishes happens with their burners, vessels and hands, as fast as "
        "possible, and show it as a timeline card. Always use it for two or more dishes with a time limit, limited "
        "equipment, or 'what order?'. Never work out such a timeline yourself.",
        _obj({
            "dishes": {"type": "array", "items": _obj({
                "name": _s("Short dish name."),
                "recipe_id": _s("If it is in their book and you don't need to change it: its saved steps are used, so "
                                "leave `steps` out."),
                "steps": {"type": "array", "items": _STEP,
                          "description": "3 to 6 steps in order, merged where nothing else could happen in between. Times "
                                         "for the number of people cooked for."},
                "best_fresh": {"type": "boolean", "description": "True for things that must come last and hot: rotis, "
                                                                 "puris, pakoras, dosas."},
            }, ["name"])},
            "kitchen": {**_obj({k: {"type": "integer"} for k in ("burners", "pressure_cookers", "paraats", "ovens",
                                                                 "microwaves")}),
                        "description": "Only what they told you in this chat. The rest comes from their profile."},
            "cooks": {"type": "integer", "description": "People cooking. 1 unless they said otherwise."},
            "start_at": _s("HH:MM, 24-hour, if they said when they start. Otherwise it starts now."),
            "ready_by": _s("HH:MM, 24-hour, if there is a deadline ('in 2 hours' → now + 2 h)."),
        }, ["dishes"])),
    "get_seasonal_context": (
        get_seasonal_context,
        "The season, festivals in the next 14 days with their dishes, and produce in season in the cook's part of India. "
        "Use it for menus, 'what's good now', festive food, or when they miss home food.", _obj({})),
}


def call(kit: Kit, name: str, args: dict) -> dict:
    """Runs one tool. Problems come back as {"error"} for the model to fix or explain; none of them end the turn."""
    run, _, schema = SPECS[name]
    known = {k: v for k, v in (args or {}).items() if k in schema["properties"] and v is not None}
    missing = [k for k in schema["required"] if k not in known]
    if missing:
        return {"error": f"Missing: {', '.join(missing)}."}
    try:
        return run(kit, **known)
    except ValueError as e:
        return {"error": str(e)}
    except Exception:  # noqa: BLE001
        log.exception("tool %s failed", name)
        return {"error": "That didn't work just now. Answer without it, and say so if it matters."}


def build(kit: Kit) -> list:
    """The tools as Strands objects."""
    from strands.tools.tools import PythonAgentTool

    def make(name: str, description: str, schema: dict):
        def run(tool_use, **_):
            args = tool_use.get("input")
            out = call(kit, name, args if isinstance(args, dict) else {})
            return {"toolUseId": tool_use["toolUseId"], "status": "error" if "error" in out else "success",
                    "content": [{"text": json.dumps(out, ensure_ascii=False)}]}

        return PythonAgentTool(name, {"name": name, "description": description, "inputSchema": {"json": schema}}, run)

    return [make(n, d, s) for n, (_, d, s) in SPECS.items()]
