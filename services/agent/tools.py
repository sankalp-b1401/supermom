"""Agent tools (plan §F5 "Tools"). v1: profile and recipe book. v2: goals, nutrition, meals, the kitchen scheduler, the
season, and two writes (propose a meal log, save a recipe draft). The kitchen is read here and only ever changed by the
cook (kitchen.py).

Built per request around one Kit for the verified user, so the user id is bound server-side and never an argument the
model could change. Each tool has a friendly status line the app shows while it runs; replies never name a
tool (private.py). Tools that make a card add it to `kit.cards`; the turn sends those after the reply.

Schemas are written out by hand with optional values simply left out: the providers differ on unions with null and on
nested references, and this form works with both.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field

from services.agent import actions, adding, schedule
from services.agent import kitchen as kitchens
from services.agent.book import Book, has_allergen
from services.agent.day import Day, meal_text, rounded
from services.importer.draft import COURSES, RESOURCES, UNITS
from services.importer.sources import first_url, youtube_id
from services.seasonal import calendar

log = logging.getLogger("agent")

STATUS = {
    "get_profile": "Checking your preferences…",
    "get_kitchen": "Checking your kitchen…",
    "check_menu": "Checking what you'll need…",
    "search_recipes": "Checking your recipe book…",
    "get_recipe": "Opening the recipe…",
    "get_goal_progress": "Checking your goals…",
    "get_nutrition_summary": "Adding up your nutrition…",
    "get_meal_logs": "Looking at what you ate…",
    "show_logged_meals": "Looking at what you ate…",
    "estimate_nutrition": "Working out the nutrition…",
    "propose_meal_log": "Writing down your meal…",
    "save_recipe_draft": "Saving it to your book…",
    "add_recipe": "Getting your recipe ready…",
    "answer_recipe_question": "Adding that to your recipe…",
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
    kitchen_confirmed: set[str] = field(default_factory=set)  # what the cook confirmed on a card earlier in this chat
    kitchen_shown: set[str] = field(default_factory=set)  # what those cards asked, answered or not
    adding: dict | None = None  # the recipe of theirs last handed over in this chat (an ImportJob)
    page: str | None = None  # what the app read under the video linked in this message
    needs: dict[str, bool | None] = field(default_factory=dict)  # prerequisites asked earlier → do they have it
    said: list[str] = field(default_factory=list)  # the cook's messages in this chat, oldest first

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
    if not found and (course or tags):  # "dinner" is rarely filled in: look again without it before saying there is none
        found = kit.book.search(query, max_total_minutes, include_ingredients, exclude_ingredients, None, None, diet,
                                limit, allergies=kit.allergies, season=season)
    if not found:
        return {"results": [], "note": f"No match in their book of {len(kit.book.recipes())} recipes. "
                                       "Suggest your own idea and mark it as new."}
    return {"results": found, "note": "If one of these fits, suggest it first, by its exact title. Call any other dish a new idea."}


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
    known = [i for i in items if i.get("nutrition")]
    missing = [i["name"] for i in items if not i.get("nutrition")]
    out = {"items": [{"food": meal_text(i), "grams": i.get("grams"), **rounded(i["nutrition"])} for i in known]}
    if known:
        out["total"] = rounded(actions.add_up([{"items": known}]))
    if missing:
        out["no_data"] = missing
    out["note"] = ("Food table values for approximate weights. Say about or ≈." if known else "") + (
        " No source has values for the foods in no_data: they are not in the total. Say so, and never estimate them."
        if missing else "")
    return out


def show_logged_meals(kit: Kit, date=None) -> dict:
    day = kit.day.span(date, date)[0]
    meals = [{"mealType": m["mealType"], "foods": [meal_text(i) for i in m.get("items") or [] if i],
              "calories": round((m.get("totals") or {}).get("calories") or 0)} for m in kit.day.meals(day, day)]
    order = list(actions.USUAL_HOUR)
    meals.sort(key=lambda m: order.index(m["mealType"]))
    kit.put({"type": "MEALS_LOGGED", "data": {"date": day, "meals": meals}}, lambda old: True)
    return {"card_shown": True, "date": day, "logged": meals or "nothing yet",
            "note": "These are ALREADY in their diary: never propose them again. The card lists them, so don't repeat them. "
                    "Say this is what is logged so far, and ask if they had anything else."}


def _not_again(kit: Kit, day: str, meal: str | None, items: list[dict]) -> None:
    """Refuses food that is already in the diary: the same food in that meal, or the same amount of it in any."""
    def name(i: dict) -> str:
        return str(i.get("recipeId") or i["name"]).strip().lower().rstrip("s")

    try:
        logged = kit.day.meals(day, day)
    except Exception:  # noqa: BLE001
        log.exception("could not look for repeats")
        return
    known = [(m["mealType"], i) for m in logged for i in m.get("items") or [] if i]
    same = [f"{meal_text(i)} ({kind.lower()})" for kind, i in known for new in items
            if name(i) == name(new) and (kind == meal or meal_text(i).lower() == meal_text(new).lower())]
    if same:
        raise ValueError(
            f"No card shown. Already in their diary for {day}: {', '.join(dict.fromkeys(same))}. If the cook's words are "
            "about that, don't log it again: show_logged_meals and ask if they had anything else. Only if they clearly "
            "ate it as well as that, call this again with `eaten_again` true.")


_AMOUNT = re.compile(
    r"\d|½|¼|¾|\b(a|an|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|some|few|couple|full|ek|do|teen|char|chaar|"
    r"paanch|panch|aadha|aadhi|adha|thoda|thodi|usual|normal|regular|same|plates?|bowls?|katoris?|cups?|glass(es)?|pieces?|"
    r"servings?|spoons?)\b|[०-९]|एक|दो|तीन|चार|पांच|पाँच|आधा|आधी|थोड़|कटोरी|प्लेट|कप|गिलास", re.I)


_MEAL_WORDS = {"BREAKFAST": r"breakfast|morning|subah|nashta|naashta|सुबह|नाश्त", "LUNCH": r"lunch|noon|dopahar|दोपहर",
               "SNACK": r"snack|evening|tea ?time|shaam|शाम", "DINNER": r"dinner|night|raat|रात"}


def _book_dishes(kit: Kit, foods: str | None, recipes: list | None) -> tuple[str | None, list]:
    """Foods that are recipes in their book become those recipes, so they keep their own nutrition: "1 katori paneer bhurji"."""
    rest, found = [], [r for r in recipes or [] if isinstance(r, dict)]
    titles = {r["title"].strip().lower(): r["id"] for r in kit.book.recipes() if r.get("title")}
    for part in re.split(r",|\n|\band\b", foods or ""):
        m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)?\s*(?:katoris?|plates?|bowls?|servings?|portions?)?\s*(?:of\s+)?(.+?)\s*", part, re.I)
        rid = titles.get(m[2].lower()) if m else None
        if rid and not any(r.get("recipe_id") == rid for r in found):
            found.append({"recipe_id": rid, "servings": float(m[1] or 1)})
        elif not rid and part.strip():
            rest.append(part.strip())
    return ", ".join(rest) or None, found


def propose_meal_log(kit: Kit, meal_type=None, date=None, foods=None, recipes=None, one_meal=False, several_meals=False,
                     eaten_again=False) -> dict:
    if kit.said and not any(_AMOUNT.search(s) for s in kit.said[-4:]):
        raise ValueError("No card shown. They haven't said how much they ate, and you must not guess it. Ask how much of each, "
                         "in one short question with an example, like '1 katori rajma and 2 rotis?'.")
    if not meal_type and not one_meal:
        told = [m for m, words in _MEAL_WORDS.items() if re.search(rf"\b(?:{words})", " ".join(kit.said[-3:]), re.I)]
        if len(told) > 1:
            raise ValueError(f"No card shown. They already said what was when ({', '.join(told).lower()}): call this once for "
                             "each meal, with its meal_type and only its foods.")
    foods, recipes = _book_dishes(kit, foods, recipes)
    card = actions.propose_meal(
        kit.book.user_id, kit.conversation_id, kit.day.now, meal_type, date, foods, recipes, one_meal is True,
        several_meals is True, (lambda *a: None) if eaten_again is True else lambda *a: _not_again(kit, *a))
    d = card["data"]
    if card["type"] == "MEAL_SPLIT":
        kit.put(card, lambda old: True)
        return {"card_shown": True, "items": [meal_text(i) for i in d["items"]], "kcal": d["totals"]["calories"],
                "note": "NOT logged. This is a lot for one sitting, so the card lets them choose: all in one meal, or "
                        "split into meals with how much of each. Say kindly that it looks like more than one meal and ask "
                        "which it is. Don't guess the split, and don't list the foods again."}
    kit.put(card, lambda old: (old["data"]["date"], old["data"]["mealType"]) == (d["date"], d["mealType"]))
    return {"card_shown": True, "items": [meal_text(i) for i in d["items"]], "totals": d["totals"], "meal": d["mealType"],
            **({} if meal_type else {"meal_guessed": f"They didn't say which meal, so {d['mealType'].lower()} was taken "
                                                     "from the time. Say so, and that they can correct it."}),
            "note": "NOT logged yet. The app shows a card with Confirm: ask them to check it and tap Confirm, in one "
                    "sentence. Don't say it is logged, added or saved."}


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


def _typed(said: str) -> str:
    return re.sub(r"^\[voice note\]\s*", "", said.strip(), flags=re.M)


def _their_words(kit: Kit, text: str) -> str:
    """The recipe as the cook gave it, with its name: the messages of theirs it came from, never the model's rewording."""
    said = [_typed(s) for s in kit.said if s.strip()]
    words = set(re.findall(r"\w{3,}", text.lower()))
    share = [len(words & set(re.findall(r"\w{3,}", s.lower()))) / max(1, len(words)) for s in said]
    used = [s for s, n in zip(said, share) if n >= 0.25]
    return "\n".join(used) or (said[-1] if said else "")


def add_recipe(kit: Kit, recipe_text=None, again=None) -> dict:
    if any(c["type"] == "ADD_RECIPE" for c in kit.cards):
        return {"error": "Already being added. Just answer them."}
    text = _their_words(kit, str(recipe_text)) if recipe_text else ""
    link = first_url(text)
    if not link and len(text) < 20:
        return {"not_started": True, "note": "They haven't given the recipe yet. Ask them, in one sentence, to send it here: type "
                                             "or say the ingredients and steps, or paste a link."}
    # What their phone read under the video only comes with the message that had the link.
    page = kit.page if link and youtube_id(link) and youtube_id(first_url(kit.said[-1]) or "") == youtube_id(link) else None
    job = adding.start(kit.book.user_id, text=text, link=link, page=page, again=again is True)
    if job["id"].startswith("duplicate-"):
        old = kit.book.recipe(job["recipeId"]) or {}
        return {"already_in_book": old.get("title"), "note": f"{job.get('progressMessage') or ''} Nothing was added. Tell them by its exact "
                                                             "title, and ask if they want a second copy."}
    kit.put({"type": "ADD_RECIPE", "data": {"jobId": job["id"]}})
    return {"started": True, "note": "The recipe is being written out in the background, NOT saved yet. Progress, any questions and "
                                     "the finished draft appear by themselves under your reply. Say in one short sentence that you're "
                                     "on it. Ask nothing about the recipe, don't rewrite it and don't tell them to tap anything."}


def answer_recipe_question(kit: Kit) -> dict:
    if not kit.adding or kit.adding.get("status") != "NEEDS_INPUT":
        return {"error": "No recipe is waiting for an answer."}
    if any(c["type"] == "ADD_RECIPE" for c in kit.cards):
        return {"error": "Already passed on. Just answer them."}
    adding.answer(kit.book.user_id, kit.adding, _typed(kit.said[-1]))
    kit.put({"type": "ADD_RECIPE", "data": {"jobId": kit.adding["id"], "turn": kit.adding.get("agentTurn"),
                                            "question": kit.adding.get("agentMessage")}})
    return {"passed_on": True, "note": "Their answer is being worked into the recipe in the background, and what comes next appears by "
                                       "itself under your reply. Say thanks in a few words. Never say it is saved or done."}


def _ask_kitchen(kit: Kit, needs: set[str], changed: bool = False) -> bool:
    """Puts up the kitchen card if something needed is in doubt (or changed) and they weren't asked yet → is it shown?"""
    if any(c["type"] == "KITCHEN_CHECK" for c in kit.cards):
        return True
    if not changed and not kitchens.unsure(kit.profile, needs) - kit.kitchen_shown:
        return False
    kit.put(kitchens.card(kit.profile), lambda old: True)
    return True


def _ask_needs(kit: Kit, prerequisites: list) -> list[str]:
    """Puts up the prerequisites card for what the cook hasn't answered yet → what it asks. Raises ValueError for what
    they said they don't have."""
    rows = [p for p in prerequisites if isinstance(p, dict) and p.get("need")]
    told = {k.lower(): v for k, v in kit.needs.items()}
    no = [p["need"] for p in rows if p.get("status") == "NOT_AVAILABLE" or told.get(p["need"].lower()) is False]
    if no:
        raise ValueError(f"The cook doesn't have this and it can't be done in time: {'; '.join(no)}. Replace those dishes "
                         "with ones that don't need it.")
    ask = [{"need": str(p["need"]), **({"time": str(p["time_needed"])} if p.get("time_needed") else {})} for p in rows
           if p.get("status") != "CONFIRMED" and p["need"].lower() not in told][:6]
    if ask:
        kit.put(kitchens.needs_card(ask), lambda old: True)
    return [a["need"] for a in ask]


ASKED = {"kitchen_card_shown": "A card below shows their kitchen for them to check and confirm.",
         "prerequisites_card_shown": "A card below lists what must be ready and asks if they have it.",
         "now": "Say in one short sentence, once, that you need them to check the card or cards below. Don't repeat what is "
                "on them and don't ask the same in words. Give no timings or steps yet, then stop."}


def _cards_note(kitchen: bool, needs: list[str]) -> dict:
    drop = [k for k, on in (("kitchen_card_shown", kitchen), ("prerequisites_card_shown", needs)) if not on]
    return {k: v for k, v in ASKED.items() if k not in drop}


def get_kitchen(kit: Kit, needs=None, changed=False) -> dict:
    k = kitchens.answers(kit.profile)
    shown = _ask_kitchen(kit, {str(f) for f in needs or [] if f in kitchens.FIELDS}, changed is True)
    return {"kitchen": kitchens.text(k) or "not filled in", "not_filled_in": [f for f in kitchens.FIELDS if f not in k],
            "people_at_home": kit.profile.get("householdSize"),
            **({**_cards_note(True, []), "not_changed": "Nothing was updated: you can't change their kitchen. Ask them to set it "
                "on the card and tap Confirm. Never say you updated it."} if shown and changed is True else
               _cards_note(True, []) if shown else {"card_shown": False, "now": "No kitchen card is shown, so don't mention "
                                                    "one or ask about their kitchen. Trust this and plan with it."})}


_HEADS = re.compile(r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|char|chaar|paanch|panch|chhe|saat|aath|das|dus)\s+"
                    r"(\w+\s+)?(friends?|guests?|people|persons?|adults?|kids?|log|logon|dost|mehmaan|mehman|of us|members?)\b", re.I)


_TIME = re.compile(r"\b\d{1,2}([:.]\d\d)?\s*(am|pm|baje|o'?clock)\b|\b\d{1,2}:\d\d\b|\b(in|within)\s+(\d+|an?|half an)\s*"
                   r"(min|minutes?|hours?|hrs?)\b", re.I)


def check_menu(kit: Kit, dishes: list[str], prerequisites: list, why: str, people=None, serve_at=None, needs=None) -> dict:
    if why == "NEITHER":
        return {"now": "No card is needed or shown: they have no guests and no set time. Just suggest the dish in a sentence "
                       "or two, with no checks. If you already wrote that in this reply, add nothing."}
    people = people or any(_HEADS.search(s) for s in kit.said)
    serve_at = serve_at or any(_TIME.search(s) for s in kit.said)
    if why == "GUESTS" and not (people and serve_at):
        what = " and ".join(w for w, v in (("how many people are eating", people), ("what time they want to eat", serve_at)) if not v)
        return {"now": f"No card is shown and nothing can be planned yet. Ask only {what}, in one short question. Name no "
                       "dishes and don't ask about ingredients."}
    ask = _ask_needs(kit, prerequisites or [])
    shown = _ask_kitchen(kit, {str(f) for f in needs or [] if f in kitchens.FIELDS})
    out = {"dishes": dishes, "kitchen": kitchens.text(kitchens.answers(kit.profile)) or "not filled in"}
    if not ask and not shown:
        return {**out, "now": "Nothing to ask, and no card is shown. Give the plan."}
    return {**out, **_cards_note(shown, ask), "menu": "Name the dishes in this same reply."}


GIVEN = {"burners": "burners", "pressure_cookers": "pressureCooker", "ovens": "oven", "microwaves": "microwave"}


def _ask_first(kit: Kit, dishes: list[dict], given: dict | None, prerequisites: list) -> dict | None:
    """What the cook must answer before a timeline means anything. None when there is nothing to ask, or they were already
    asked in this chat: nobody who is running late is asked twice."""
    asked = any(c["type"] == "PREREQUISITES" for c in kit.cards)
    ask = _ask_needs(kit, [{**p, "status": "CONFIRMED"} if kit.needs and p.get("status") == "NOT_ASKED" else p
                           for p in prerequisites if isinstance(p, dict)]) if not asked else ["asked"]
    used = {str(s.get("resource")) for d in dishes for s in d.get("steps") or [] if isinstance(s, dict)}
    told = {GIVEN[g] for g, n in (given or {}).items() if g in GIVEN and n is not None}
    shown = _ask_kitchen(kit, {f for r in used for f in kitchens.USES.get(r, [])} - told)
    if not ask and not shown:
        return None
    return {"no_timeline_yet": True, **_cards_note(shown, ask)}


def equipment(profile: dict, given: dict | None) -> tuple[dict[str, int], list[str]]:
    """The kitchen from the profile, changed by what the cook said this time → (equipment, what was assumed)."""
    k, assumed = profile.get("kitchen") or {}, []
    none = k.get("cooktop") == "none"
    if not k.get("burners") and not none:
        assumed.append("2 burners")
    if k.get("pressureCooker") is None:
        assumed.append("1 pressure cooker")
    have = {"BURNER": 0 if none else k.get("burners") or 2, "PRESSURE_COOKER": 0 if k.get("pressureCooker") is False else 1,
            "PARAAT": 1, "OVEN": int(bool(k.get("oven"))), "MICROWAVE": int(bool(k.get("microwave")))}
    said = {"burners": "BURNER", "pressure_cookers": "PRESSURE_COOKER", "paraats": "PARAAT", "ovens": "OVEN",
            "microwaves": "MICROWAVE"}
    for name, kind in said.items():
        n = (given or {}).get(name)
        if isinstance(n, (int, float)) and not isinstance(n, bool) and 0 <= n <= 12:
            have[kind] = int(n)
            assumed = [a for a in assumed if name.rstrip("s").replace("_", " ") not in a]
    return have, assumed


def plan_cooking_schedule(kit: Kit, dishes: list[dict], prerequisites: list, kitchen=None, helpers=None, start_at=None,
                          ready_by=None) -> dict:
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
    if first := _ask_first(kit, full, kitchen, prerequisites or []):
        return first
    have, assumed = equipment(kit.profile, kitchen)
    p = schedule.plan(full, have, helpers)
    t = schedule.when(p["minutes"], kit.day.now, start_at, ready_by)
    out = schedule.result(p, t)
    if t["late"]:  # a plan that can't be kept is never shown
        kit.cards = [c for c in kit.cards if c["type"] != "COOKING_TIMELINE"]
        return {"possible": False, "why": out["deadline"], "minutes_needed": p["minutes"], "earliest_ready": out["ready"],
                "note": "No timeline is shown. Say plainly it can't be done by then and why, then offer what can: fewer "
                        "or quicker dishes, or the later time. Check a new set here before promising it."}
    kit.put({"type": "COOKING_TIMELINE", "data": schedule.card(p, t)}, lambda old: True)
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
    "by": _s("Only if they said who does this: that helper's name, or 'You' for the cook."),
}, ["task", "duration_min", "resource", "hands_on"])

PREREQUISITES = {
    "type": "array",
    "description": "Everything that must be ready before cooking starts for this to finish in time. ALWAYS first one entry "
                   "with the main ingredients of ALL the dishes ('Toor dal, rice, peas, carrots and paneer at home'), unless "
                   "they said they have everything; then beans soaked, batter fermented, meat "
                   "thawed or marinated, things to buy ready-made. At most 5 short entries. [] if there is truly nothing. "
                   "If there is time to do it, make it a step instead.",
    "items": _obj({
        "need": _s("'Rajma soaked', 'Ready-made naan'."),
        "time_needed": _s("If it takes long: '6 to 8 hours'."),
        "status": _s("CONFIRMED only if the cook said in this chat that it is ready. NOT_AVAILABLE if they said no. "
                     "Otherwise NOT_ASKED.", enum=["NOT_ASKED", "CONFIRMED", "NOT_AVAILABLE"]),
    }, ["need", "status"]),
}

SPECS: dict[str, tuple] = {
    "get_profile": (get_profile, "The cook's profile: name, diet, allergies, dislikes, home cuisine, household size and "
                    "kitchen equipment. Fields they skipped are missing.", _obj({})),
    "get_kitchen": (
        get_kitchen,
        "Their kitchen: cooktop, burners, appliances. If something in `needs` is missing from it or in doubt, this also "
        "shows the card where the cook checks and confirms their kitchen. The result says whether a card is shown; only "
        "then may you mention it. You can't change the kitchen yourself.",
        _obj({"needs": {"type": "array", "items": {"type": "string", "enum": kitchens.FIELDS},
                       "description": "Kitchen things the dish or menu can't do without."},
              "changed": {"type": "boolean", "description": "True only if they say their kitchen is different from this."}})),
    "check_menu": (
        check_menu,
        "Call this in the same turn, BEFORE you name any menu or dish for guests or for a time, including a quicker menu you "
        "offer instead of an impossible one. Shows a card asking whether the prerequisites are ready, and the kitchen card "
        "if the kitchen is in doubt, so they can answer straight away. Not for everyday ideas ('what should I cook?', 'what can "
        "I make with…').",
        _obj({"dishes": _list("The dishes you are about to suggest."), "prerequisites": PREREQUISITES,
              "why": _s("GUESTS: cooking for guests. SET_TIME: they gave a time to serve by, or minutes left, for a meal they "
                        "are planning. NEITHER: an everyday idea, also 'something quick'.", enum=["GUESTS", "SET_TIME", "NEITHER"]),
              "people": {"type": "integer", "description": "How many will eat, only if the cook said so in this chat."},
              "serve_at": _s("When they eat, only if the cook said so in this chat: '21:30', 'tomorrow 13:00', 'in 45 min'."),
              "needs": {"type": "array", "items": {"type": "string", "enum": kitchens.FIELDS},
                       "description": "Kitchen things the dish or menu can't do without."}},
             ["dishes", "prerequisites", "why"])),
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
    "show_logged_meals": (
        show_logged_meals,
        "Show a card with what is already in their diary for a day and a button to add more. Use it first whenever they "
        "want to log or go over their day without saying what they ate ('help me log what I ate today').",
        _obj({"date": _s("YYYY-MM-DD. Leave out for today.")})),
    "estimate_nutrition": (
        estimate_nutrition,
        "Nutrition for foods that aren't recipes in their book, from the food table. Use it for numbers instead of "
        "guessing.",
        _obj({"foods": _s("Foods with amounts, separated by commas: '100 g paneer, 1 glass milk, 2 rotis'.")}, ["foods"])),
    "propose_meal_log": (
        propose_meal_log,
        "Prepare a meal log for something they have eaten. Shows a card; nothing is logged until they tap Confirm. Call "
        "it when they say what they ate and want it logged, also to correct an earlier card. Only for food they name in this "
        "chat that isn't in their diary yet. If it looks like more than one meal, the card lets them split it.",
        _obj({
            "meal_type": _s("Which meal, only if they said so or it is plain from their words. Otherwise leave it out.",
                            enum=["BREAKFAST", "LUNCH", "SNACK", "DINNER"]),
            "date": _s("YYYY-MM-DD. Leave out for today."),
            "foods": _s("What they ate with amounts, separated by commas, in their words: '1 plate poha, 1 cup chai'."),
            "recipes": {"type": "array", "description": "Dishes that are recipes in their book.", "items": _obj(
                {"recipe_id": _s("From search_recipes."), "servings": {"type": "number", "description": "1 for one katori, bowl or plate of it."}}, ["recipe_id", "servings"])},
            "one_meal": {"type": "boolean", "description": "True only if they said all of it was one meal ('for lunch I "
                                                           "had…', 'all at once')."},
            "several_meals": {"type": "boolean", "description": "True if it reads like more than one meal and they didn't "
                                                                "say what was when: too much for one person at once, or "
                                                                "breakfast and dinner foods together."},
            "eaten_again": {"type": "boolean", "description": "True only if they clearly ate this on top of the same food "
                                                              "already in their diary."},
        })),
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
    "add_recipe": (
        add_recipe,
        "For a recipe that is THEIRS: they give ingredients or steps, paste a recipe or video link, or say they want to add "
        "or save a recipe of their own. Starts adding it to their book, here in the chat. Never use save_recipe_draft for these.",
        _obj({"recipe_text": _s("Their recipe or link, copied word for word from their messages. Leave out if they haven't "
                                "given it yet."),
              "again": {"type": "boolean", "description": "Only after they were told this link is in their book already and said they "
                                                          "want a second copy."}})),
    "answer_recipe_question": (
        answer_recipe_question,
        "Pass on the cook's last message, word for word, as the answer to the question about the recipe being added (see 'adding "
        "their recipe' in the context). Also when they say to skip, use the estimates or stop.", _obj({})),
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
                          "description": "3 to 6 steps in order, starting with washing and chopping, merged where nothing else could happen in between. Real times "
                                         "for the number of people cooked for."},
                "best_fresh": {"type": "boolean", "description": "True for things that must come last and hot: rotis, "
                                                                 "puris, pakoras, dosas."},
                "by": _s("Only if they said who makes this dish: that helper's name, or 'You' for the cook."),
            }, ["name"])},
            "kitchen": {**_obj({k: {"type": "integer"} for k in ("burners", "pressure_cookers", "paraats", "ovens",
                                                                 "microwaves")}),
                        "description": "Only what they told you in this chat. The rest comes from their profile."},
            "prerequisites": PREREQUISITES,
            "helpers": {
                "type": "array",
                "description": "Everyone cooking besides the cook, whenever they said in this chat that someone else will cook, help "
                               "or be there to help: 'my sister will help', 'we are two', 'mummy rotis bana degi'. Leave out if they "
                               "cook alone. With helpers, give prep (chopping, kneading) as separate steps with depends_on [] so "
                               "people can work side by side.",
                "items": _obj({
                    "name": _s("Their name, or who they are: 'Riya', 'Sister', 'Husband', 'Helper'."),
                    "only_jobs_given": {"type": "boolean", "description": "True if they will only do certain jobs: put their name in "
                                                                          "`by` on those dishes or steps."},
                }, ["name"])},
            "start_at": _s("HH:MM, 24-hour, if they said when they start. Otherwise it starts now."),
            "ready_by": _s("HH:MM, 24-hour, if there is a deadline ('in 2 hours' → now + 2 h)."),
        }, ["dishes", "prerequisites"])),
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
