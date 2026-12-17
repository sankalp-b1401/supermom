"""F4 nutrition engine: ingredient lines → nutrition per serving, with an honest confidence score.

Per line:
1. Rules first (parse.py): amount, unit and name. If the name matches the food table and the amount converts
   to grams, the line is done without any AI call ("1 cup water", "2 tbsp ghee").
2. Lines the rules can't settle ("2-3 hari mirch", "1 katori dal", "oil for tempering") go to the AI
   normaliser in ONE call per recipe. It returns a plain food name, amount, unit, grams, and a per-100 g estimate
   that is used only if the food still can't be found in the table.
3. Grams × per-100 g values, summed, divided by servings.

Kitchen rules (plan F4): salt counts 0 kcal (its sodium still counts, at ~1 g per serving when "to taste");
oil "for frying" counts 15 % of the oil as absorbed, or 1 tbsp per serving when no amount is given, flagged as
estimated. Values are for raw ingredients. Optional ingredients are left out.

Confidence = share of the recipe's weight (ignoring zero-calorie water and salt) backed by reference data,
discounted for estimated weights and fuzzy matches. Method: REFERENCE (every food from the table), ESTIMATED
(none), MIXED (some).
"""

from __future__ import annotations

import logging
from dataclasses import asdict, dataclass, field

from services.nutrition.foods import FoodIndex, FoodMatch
from services.nutrition.measures import grams_for
from services.nutrition.parse import ParsedLine, parse_line
from services.shared.llm import LlmClient, LlmError
from services.shared.nutrients import ALL, MACROS, MICROS

log = logging.getLogger(__name__)

UNIT_ENUM = {"G", "KG", "ML", "L", "TSP", "TBSP", "CUP", "PIECE", "PIECE_SMALL", "PIECE_MEDIUM", "PIECE_LARGE",
             "PINCH", "HANDFUL", "BUNCH", "CLOVE", "INCH", "SLICE", "PACKET", "TO_TASTE"}
AI_UNITS = sorted(UNIT_ENUM | {"KATORI", "BOWL", "GLASS", "SPRIG", "PLATE"})
DIET_FLAGS = ["VEGETARIAN", "VEGAN", "EGG", "GLUTEN_FREE", "DAIRY_FREE", "JAIN", "NUT_FREE"]
MATCH_TRUST = {"EXACT": 1.0, "ALIAS": 1.0, "FUZZY": 0.9, "SEMANTIC": 0.85}
FRYING_ABSORBED = 0.15
FRYING_OIL_PER_SERVING_G = 13.6
TO_TASTE_PER_SERVING_G = {"salt": 1.0, "sugar": 2.0}


@dataclass
class LineResult:
    index: int
    raw: str
    name: str | None = None
    canonicalName: str | None = None
    foodItemId: str | None = None
    quantity: float | None = None
    unit: str | None = None
    grams: float | None = None
    gramsEstimated: bool = True
    matchType: str | None = None  # EXACT | ALIAS | FUZZY | SEMANTIC | ESTIMATED | NONE
    matchScore: float | None = None
    usedAi: bool = False
    skipped: str | None = None  # optional | header | not a food
    notes: list[str] = field(default_factory=list)
    per100g: dict | None = None  # the values used (table row or AI estimate)
    dietFlags: list[str] | None = None
    allergens: list[str] | None = None


SYSTEM = """You read ingredient lines from home recipes, many of them Indian, written in English, Hinglish or \
regional words. For each line return:
- food: the plain English name of the ingredient as sold raw (e.g. "green chilli", "toor dal", "whole wheat flour", \
"mustard oil"). Translate Hindi or regional names. Never return a dish name for a basic ingredient.
- quantity and unit as written (unit from the list; use PIECE for countable things). If no amount is written, \
give the amount a typical home cook would use for the recipe's servings and set amountGuessed true.
- grams: your best estimate of the weight of that amount, raw.
- isFood: false for lines that are not ingredients (headings, instructions, "for the tadka:").
- If one line names several foods ("haldi, mirch, dhania powder - half tsp each", "kaju badam"), return one \
entry per food, all with the same index, each with its own amount.
- Keep the form the cook wrote: kasuri methi is dried fenugreek leaves, sukhi lal mirch is dried red chilli, \
dhania powder is coriander powder.
- per100g: typical nutrition per 100 g of the raw food (calories kcal, proteinG, carbsG, fatG, fiberG, sugarG, \
sodiumMg).
- dietFlags: which apply to the food itself: VEGETARIAN, VEGAN, EGG (is egg), GLUTEN_FREE, DAIRY_FREE, \
JAIN (no root vegetables, onion, garlic, meat, egg or honey), NUT_FREE.
Answer by calling the tool once with every line."""

SCHEMA = {
    "type": "object",
    "properties": {
        "lines": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "index": {"type": "integer"},
                    "isFood": {"type": "boolean"},
                    "food": {"type": "string"},
                    "quantity": {"type": ["number", "null"]},
                    "unit": {"type": ["string", "null"], "enum": [*AI_UNITS, None]},
                    "amountGuessed": {"type": "boolean"},
                    "grams": {"type": ["number", "null"]},
                    "per100g": {
                        "type": "object",
                        "properties": {k: {"type": ["number", "null"]} for k in MACROS},
                        "required": ["calories", "proteinG", "carbsG", "fatG"],
                    },
                    "dietFlags": {"type": "array", "items": {"type": "string", "enum": DIET_FLAGS}},
                },
                "required": ["index", "isFood", "food", "quantity", "unit", "grams", "per100g"],
            },
        }
    },
    "required": ["lines"],
}


class NutritionEngine:
    def __init__(self, index: FoodIndex, llm: LlmClient | None = None):
        self.index = index
        self.llm = llm

    # ---------- public ----------
    def compute_recipe(self, lines: list[str], servings: int, title: str | None = None) -> dict:
        servings = max(1, int(servings or 1))
        results = [self._rules(i, raw, servings) for i, raw in enumerate(lines)]
        pending = [r for r in results if r.skipped is None and r.grams is None]
        if pending and self.llm:
            self._ask_ai(pending, results, lines, servings, title)
        return self._summarise(results, servings)

    # ---------- step 1: rules ----------
    def _rules(self, i: int, raw: str, servings: int) -> LineResult:
        r = LineResult(index=i, raw=raw)
        text = (raw or "").strip()
        if not text or (text.endswith(":") and not any(c.isdigit() for c in text)):
            r.skipped = "header"
            return r
        p = parse_line(text)
        r.name, r.quantity, r.unit = p.name, p.quantity, p.unit
        if p.optional:
            r.skipped = "optional"
            r.notes.append("optional, left out")
            return r
        hit = self.index.match(p.name) if p.name else None
        if hit:
            self._use_food(r, hit)
        if p.frying and hit and hit.food.get("category") == "fat":
            self._frying(r, p, hit, servings)
            return r
        if p.to_taste and hit and p.quantity is None:
            per = TO_TASTE_PER_SERVING_G.get(hit.food["canonicalName"], 0.5)
            r.grams, r.gramsEstimated, r.unit = per * servings, True, "TO_TASTE"
            r.notes.append(f"to taste: about {per:g} g per serving")
            return r
        if hit and p.clean and not (p.unit == "PACKET" and "PACKET" not in (hit.food.get("householdMeasures") or {})):
            grams, est = grams_for(hit.food, p.quantity, p.unit)
            if grams is not None:
                r.grams, r.gramsEstimated = round(grams, 1), est
                if "range averaged" in p.notes:
                    r.notes.append("range averaged")
        return r

    def _frying(self, r: LineResult, p: ParsedLine, hit: FoodMatch, servings: int) -> None:
        grams, _ = grams_for(hit.food, p.quantity, p.unit)
        if grams:
            r.grams = round(grams * FRYING_ABSORBED, 1)
            r.notes.append(f"frying: 15% of {grams:g} g absorbed")
        else:
            r.grams = FRYING_OIL_PER_SERVING_G * servings
            r.notes.append("frying: about 1 tbsp absorbed per serving")
        r.gramsEstimated = True

    def _use_food(self, r: LineResult, hit: FoodMatch) -> None:
        f = hit.food
        r.canonicalName, r.foodItemId = f["canonicalName"], f["id"]
        r.matchType, r.matchScore = hit.match_type, hit.score
        r.per100g, r.dietFlags, r.allergens = f["per100g"], f.get("dietFlags"), f.get("allergens")

    # ---------- step 2: AI for what the rules couldn't settle ----------
    def _ask_ai(self, pending: list[LineResult], results: list[LineResult], lines: list[str], servings: int,
                title: str | None) -> None:
        listing = "\n".join(f"{r.index}. {r.raw}" for r in pending)
        context = "\n".join(f"- {line}" for line in lines)
        prompt = (f"Recipe: {title or 'untitled'}, serves {servings}.\nAll ingredients, for context:\n{context}\n\n"
                  f"Lines to read (index. text):\n{listing}")
        try:
            answer = self.llm.structured(SYSTEM, prompt, SCHEMA, tool_name="ingredient_lines")
        except (LlmError, Exception) as e:  # the recipe still gets numbers from what the rules found
            log.warning("AI normaliser failed: %s", e)
            for r in pending:
                r.notes.append("AI unavailable")
            return
        by_index: dict[int, list[dict]] = {}
        for a in answer.get("lines", []):
            if isinstance(a, dict):
                by_index.setdefault(a.get("index"), []).append(a)
        for r in pending:
            parts = by_index.get(r.index)
            if not parts:
                continue
            if len(parts) > 1:
                self._combine(r, [self._from_ai(LineResult(index=r.index, raw=r.raw, name=r.name), p) for p in parts])
                continue
            self._from_ai(r, parts[0])

    def _combine(self, r: LineResult, parts: list[LineResult]) -> None:
        """One line, several foods ("kaju badam"): the line's nutrients are the sum of its parts."""
        parts = [p for p in parts if p.grams and p.per100g and not p.skipped]
        r.usedAi = True
        if not parts:
            return
        grams = sum(p.grams for p in parts)
        r.grams = round(grams, 2)
        r.per100g = {k: (sum((p.per100g.get(k) or 0) * p.grams for p in parts) / grams
                         if any(p.per100g.get(k) is not None for p in parts) else None) for k in ALL}
        r.canonicalName = " + ".join(p.canonicalName or "?" for p in parts)
        r.foodItemId = None
        r.gramsEstimated = any(p.gramsEstimated for p in parts)
        # The weakest part decides how much we trust the line.
        r.matchType = min((p.matchType for p in parts), key=lambda t: MATCH_TRUST.get(t or "", 0.0))
        r.dietFlags = sorted(set.intersection(*(set(p.dietFlags or []) for p in parts)))
        r.allergens = sorted({a for p in parts for a in (p.allergens or [])})
        r.notes.append(f"{len(parts)} foods in one line")

    def _from_ai(self, r: LineResult, a: dict) -> LineResult:
        r.usedAi = True
        if a.get("isFood") is False:
            r.skipped = "not a food"
            return r
        food_name = (a.get("food") or "").strip()
        unit = (a.get("unit") or "").upper() or None
        qty = a.get("quantity")
        hit = self.index.match(food_name) if food_name else None
        if not hit and r.canonicalName:  # rules found the food but not the amount
            hit = self.index.match(r.canonicalName)
        if hit:
            self._use_food(r, hit)
            grams, est = grams_for(hit.food, qty, unit)
            if (grams is None or est) and a.get("grams"):  # no measure of our own: trust the AI's weight
                grams, est = float(a["grams"]), True
        else:
            r.canonicalName, r.matchType, r.matchScore = food_name or r.name, "ESTIMATED", None
            r.per100g = {k: a.get("per100g", {}).get(k) for k in MACROS}
            r.dietFlags = [f for f in a.get("dietFlags") or [] if f in DIET_FLAGS]
            r.allergens = []
            grams, est = (float(a["grams"]), True) if a.get("grams") else (None, True)
        r.quantity, r.unit = qty, unit
        if grams is not None:
            r.grams = round(grams, 2 if grams < 1 else 1)
            r.gramsEstimated = est or bool(a.get("amountGuessed"))
        if a.get("amountGuessed"):
            r.notes.append("amount guessed")
        return r

    # ---------- step 3: totals ----------
    def _summarise(self, results: list[LineResult], servings: int) -> dict:
        total: dict[str, float | None] = {k: None for k in ALL}
        weight_all = weight_ok = 0.0
        unmatched: list[str] = []
        sources = set()
        for r in results:
            if r.skipped:
                continue
            if r.grams is None or r.per100g is None:
                unmatched.append(r.name or r.raw)
                weight_all += 50  # an unknown amount of an unknown food still makes us less sure
                continue
            for k in ALL:
                v = r.per100g.get(k)
                if v is not None:
                    total[k] = (total[k] or 0.0) + v * r.grams / 100
            kcal = r.per100g.get("calories") or 0
            if kcal < 2:  # water, salt, soda: weight but no energy; leave them out of the confidence
                continue
            trust = MATCH_TRUST.get(r.matchType or "", 0.0)
            if trust and r.gramsEstimated:
                trust *= 0.6
            weight_all += r.grams
            weight_ok += r.grams * trust
            sources.add("REF" if r.matchType in MATCH_TRUST else "EST")
            if r.matchType == "ESTIMATED":
                unmatched.append(r.canonicalName or r.name or r.raw)
        confidence = round(weight_ok / weight_all, 2) if weight_all else 0.0
        if sources == {"REF"} and not unmatched:
            method = "REFERENCE"
        elif "REF" not in sources:
            method = "ESTIMATED"
        else:
            method = "MIXED"

        def facts(scale: float) -> dict:
            out: dict = {}
            micros: dict = {}
            for k in ALL:
                v = total[k]
                if v is not None:
                    v = v * scale
                    v = round(v) if k in ("calories", "sodiumMg") else round(v, 1 if k in MACROS else 2)
                (out if k in MACROS else micros)[k] = v
            out["micros"] = {k: v for k, v in micros.items() if v is not None}
            return out

        return {
            "nutrition": {
                "perServing": facts(1 / servings),
                "total": facts(1.0),
                "confidence": confidence,
                "method": method,
                "unmatched": sorted(set(unmatched)),
            },
            "dietFlags": self._diet(results),
            "allergens": sorted({a for r in results if not r.skipped for a in (r.allergens or [])}),
            "lines": [self._line_out(r) for r in results],
        }

    @staticmethod
    def _diet(results: list[LineResult]) -> list[str]:
        used = [r for r in results if not r.skipped]
        if not used or any(r.dietFlags is None for r in used):
            return []  # an unknown ingredient: claim nothing
        flag_sets = [set(r.dietFlags or []) for r in used]
        out = [f for f in ("VEGETARIAN", "VEGAN", "GLUTEN_FREE", "DAIRY_FREE", "JAIN", "NUT_FREE")
               if all(f in s for s in flag_sets)]
        if "VEGETARIAN" not in out and any("EGG" in s for s in flag_sets) and \
                all("VEGETARIAN" in s or "EGG" in s for s in flag_sets):
            out.insert(0, "EGG")
        return out

    @staticmethod
    def _line_out(r: LineResult) -> dict:
        d = asdict(r)
        d.pop("per100g")
        d["unit"] = r.unit if r.unit in UNIT_ENUM else None  # KATORI etc. live only in grams
        return d
