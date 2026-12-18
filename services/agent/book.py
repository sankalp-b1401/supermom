"""The agent's view of the user's data: profile and recipe book, always for one verified user id.

Plain functions (no Strands) so they can be unit tested; tools.py wraps them as agent tools. Reads go through
AppSync with the Lambda's IAM role, and every result is checked to belong to the user, so a recipe id from the
model (or from a prompt injection) can never reach someone else's recipe.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date

from services.seasonal.calendar import in_season
from services.shared.appsync import gql

RECIPE_SUMMARY = (
    "id ownerId title description status cuisine course prepTimeMin cookTimeMin totalTimeMin servings tags "
    "dietFlags isFavorite timesCooked lastCookedAt imageKey creator { type name } "
    "nutrition { perServing { calories proteinG carbsG fatG fiberG } } "
    "ingredients { raw name canonicalName optional }"
)
RECIPE_FULL = (
    RECIPE_SUMMARY.replace("ingredients { raw name canonicalName optional }", "")
    + " notes ingredients { raw name canonicalName quantity unit grams preparation group optional }"
    " steps { order text durationMin resource handsOn dependsOn }"
)

# Words that make a recipe not vegetarian, for recipes saved without diet flags.
NON_VEG = re.compile(
    r"\b(chicken|mutton|lamb|goat|beef|pork|bacon|ham|fish|prawns?|shrimps?|crab|lobster|squid|keema|"
    r"salami|sausages?|anchov\w*|tuna|salmon|meat)\b",
    re.I,
)
EGG = re.compile(r"\beggs?\b|\banda\b|\bande\b", re.I)
DAIRY = re.compile(r"\b(milk|paneer|curd|dahi|ghee|butter|cream|cheese|khoya|mawa|malai|yogurt|yoghurt)\b", re.I)
ROOTS = re.compile(r"\b(onions?|garlic|potato(es)?|aloo|carrots?|beetroot|ginger|radish|mooli|pyaaz|lehsun)\b", re.I)

# What the profile's allergy choices mean in an ingredient list, English and Hindi. Anything else they typed is matched
# as written. Leaning towards leaving a recipe out: a false alarm costs a suggestion, a miss could hurt someone.
ALLERGENS = {
    "dairy": r"milk|doodh|paneer|curds?|dahi|ghee|butter|makhan|cream|malai|cheese|khoya|khoa|mawa|yogh?urt|buttermilk|"
             r"chh?aa?ch|chh?ena|rabri|kadhi|lassi|raita|shrikhand|whey|casein|condensed|milkmaid|mozzarella|parmesan",
    "gluten": r"wheat|atta|maida|suji|sooji|rava|rawa|semolina|dalia|daliya|bread|pav|bun|rotis?|chapatis?|naan|kulcha|"
              r"parathas?|puris?|pooris?|bhaturas?|pasta|macaroni|spaghetti|noodles|seviyan|vermicelli|barley|jau|rye|"
              r"couscous|all[- ]purpose flour|plain flour|self[- ]raising flour|biscuits?|rusk|soy sauce|hing|asafoetida",
    "tree nuts": r"almonds?|badam|cashews?|kaju|walnuts?|akhrot|pistachios?|pistas?|hazelnuts?|pecans?|macadamia|"
                 r"chilgoza|pine nuts?|mixed nuts|dry fruits?|marzipan|praline",
    "peanuts": r"peanuts?|groundnuts?|moongphali|mungfali|mungphali|singdana|shengdana|verkadalai",
    "eggs": r"eggs?|anda|ande|mayo|mayonnaise|meringue|albumen",
    "soy": r"soya?|soya ?beans?|tofu|tempeh|miso|edamame|nutrela",
    "shellfish": r"prawns?|shrimps?|jhinga|crabs?|lobsters?|squids?|calamari|clams?|mussels?|oysters?|scallops?|"
                 r"chingri|kolambi",
    "sesame": r"sesame|til|tahini|gingelly|rewri|gajak",
}
ALLERGENS |= {"milk": ALLERGENS["dairy"], "lactose": ALLERGENS["dairy"], "wheat": ALLERGENS["gluten"],
              "nuts": ALLERGENS["tree nuts"] + "|" + ALLERGENS["peanuts"], "peanut": ALLERGENS["peanuts"],
              "egg": ALLERGENS["eggs"], "soya": ALLERGENS["soy"]}
# Foods whose name contains another food's ("coconut milk" is not dairy). Each is dropped only for the allergy named.
NOT_IT = {
    "dairy": r"(coconut|almond|badam|soya?|oat|cashew|rice) (milk|cream|curd|yogh?urt)|(peanut|almond|cashew|cocoa|apple) "
             r"butter|butter ?(beans?|nut squash|fruit)|cream of tartar",
    "gluten": r"(rice|ragi|jowar|bajra|singhara|kuttu|rajgira|makki|corn) (flour|atta|ka atta|ki roti|roti|noodles|"
              r"vermicelli|rava|bread)|gluten[- ]free \w+( \w+)?",
    "eggs": r"egg ?plants?|egg ?less|egg[- ]free",
}
NOT_IT |= {"milk": NOT_IT["dairy"], "lactose": NOT_IT["dairy"], "wheat": NOT_IT["gluten"], "egg": NOT_IT["eggs"]}


def has_allergen(allergy: str, text: str) -> bool:
    """Does this ingredient text contain something the cook is allergic to?"""
    key, low = allergy.lower().strip(), text.lower()
    if key in NOT_IT:
        low = re.sub(rf"\b({NOT_IT[key]})\b", " ", low)
    if key in ALLERGENS:
        return re.search(rf"\b({ALLERGENS[key]})\b", low) is not None
    return _mentions(key, low)


@dataclass
class Book:
    """One user's book for one turn: loaded once, searched many times."""

    user_id: str
    _recipes: list[dict] | None = None
    seen: dict[str, dict] = field(default_factory=dict)  # recipes the tools showed the model (for cards)

    # ───── profile ─────
    def profile(self) -> dict:
        p = gql(
            """query Q($id: ID!) { getUserProfile(userId: $id) { userId displayName diet allergies dislikes homeCuisine
                 favouriteCuisines householdSize timezone
                 kitchen { burners cooktop pressureCooker oven microwave airFryer mixer } } }""",
            {"id": self.user_id},
        )["getUserProfile"]
        if not p or p.get("userId") != self.user_id:
            return {"note": "No profile yet. Ask about diet or allergies only if it matters for the answer."}
        out = {k: v for k, v in p.items() if v not in (None, [], "") and k != "userId"}
        if out.get("kitchen"):
            out["kitchen"] = {k: v for k, v in out["kitchen"].items() if v is not None}
        return out

    # ───── recipes ─────
    def recipes(self) -> list[dict]:
        """Saved recipes (drafts left out), newest first."""
        if self._recipes is None:
            items, token = [], None
            while True:
                page = gql(
                    f"""query Q($o: String!, $t: String) {{ recipesByOwner(ownerId: $o, sortDirection: DESC, limit: 100,
                          nextToken: $t) {{ items {{ {RECIPE_SUMMARY} }} nextToken }} }}""",
                    {"o": self.user_id, "t": token},
                )["recipesByOwner"]
                items += [r for r in page["items"] if r and r.get("ownerId") == self.user_id]
                token = page.get("nextToken")
                if not token or len(items) >= 500:
                    break
            self._recipes = [r for r in items if r.get("status") != "DRAFT"]
        return self._recipes

    def summary(self) -> dict:
        """For the context card: how big the book is and what it's mostly about."""
        rs = self.recipes()
        tags: dict[str, int] = {}
        for r in rs:
            for t in r.get("tags") or []:
                if t:
                    tags[t.lower()] = tags.get(t.lower(), 0) + 1
        top = sorted(tags, key=lambda t: -tags[t])[:5]
        return {"count": len(rs), "top_tags": top}

    def search(
        self,
        query: str | None = None,
        max_total_minutes: int | None = None,
        include_ingredients: list[str] | None = None,
        exclude_ingredients: list[str] | None = None,
        tags: list[str] | None = None,
        course: str | None = None,
        diet: str | None = None,
        limit: int = 5,
        allergies: list[str] | None = None,
        season: tuple[date, str | None] | None = None,  # (today, region): only recipes using produce in season
    ) -> list[dict]:
        limit = max(1, min(int(limit or 5), 10))
        words = _words(query)
        out = []
        for r in self.recipes():
            hay = _haystack(r)
            ings = " ".join(i.get("raw") or "" for i in r.get("ingredients") or [] if i)
            # Allergies are absolute: a recipe that mentions one is never offered, whatever the model asked for.
            if any(has_allergen(a, ings + " " + r["title"]) for a in (allergies or []) if a):
                continue
            if any(_mentions(x, ings) for x in exclude_ingredients or [] if x):
                continue
            if include_ingredients and not all(_mentions(x, ings) for x in include_ingredients if x):
                continue
            total = _total(r)
            if max_total_minutes and (total is None or total > max_total_minutes):
                continue
            if course and course.lower() not in [c.lower() for c in r.get("course") or [] if c]:
                continue
            if tags and not {t.lower() for t in tags} & {t.lower() for t in r.get("tags") or [] if t}:
                continue
            if diet and not fits_diet(r, diet):
                continue
            score, why = _score(words, r, hay)
            if words and score == 0:
                continue
            if season:
                fresh = in_season([i.get("raw") or "" for i in r.get("ingredients") or [] if i], *season)
                if not fresh:
                    continue
                why = ", ".join(filter(None, [why, "in season: " + ", ".join(fresh[:3])]))
            out.append((score + (0.5 if r.get("isFavorite") else 0), why, r))
        out.sort(key=lambda x: (-x[0], _total(x[2]) or 999))
        results = []
        for score, why, r in out[:limit]:
            self.seen[r["id"]] = r
            results.append(_summary(r, why))
        return results

    def recipe(self, recipe_id: str) -> dict | None:
        r = gql(f"query Q($id: ID!) {{ getRecipe(id: $id) {{ {RECIPE_FULL} }} }}", {"id": recipe_id})["getRecipe"]
        if not r or r.get("ownerId") != self.user_id:
            return None
        self.seen[r["id"]] = r
        out = _summary(r, None)
        out.update(
            description=r.get("description"),
            notes=r.get("notes"),
            ingredients=[_clean(i) for i in r.get("ingredients") or [] if i],
            steps=[_clean(s) for s in sorted((s for s in r.get("steps") or [] if s), key=lambda s: s["order"])],
        )
        return {k: v for k, v in out.items() if v not in (None, [], "")}


# ───────────── helpers ─────────────

def _words(q: str | None) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9']+", (q or "").lower()) if len(w) > 1 and w not in STOP]


STOP = {"the", "a", "an", "and", "or", "with", "for", "of", "to", "in", "on", "my", "me", "some", "any", "recipe",
        "recipes", "dish", "dishes", "something", "make", "cook", "food", "quick", "easy"}


def _haystack(r: dict) -> dict[str, str]:
    return {
        "title": r["title"].lower(),
        "tags": " ".join(t.lower() for t in r.get("tags") or [] if t),
        "meta": " ".join(filter(None, [r.get("cuisine"), " ".join(c for c in r.get("course") or [] if c),
                                       r.get("description")])).lower(),
        "ingredients": " ".join((i.get("raw") or "").lower() for i in r.get("ingredients") or [] if i),
    }


def _score(words: list[str], r: dict, hay: dict[str, str]) -> tuple[float, str | None]:
    if not words:
        return 1.0, None
    weights = {"title": 3.0, "tags": 2.0, "meta": 1.5, "ingredients": 1.0}
    score, hits = 0.0, []
    for w in words:
        stem = w.rstrip("s") if len(w) > 3 else w
        for k, wt in weights.items():
            if re.search(rf"\b{re.escape(stem)}", hay[k]):
                score += wt
                hits.append(f"{w} in {k}")
                break
    return score, ", ".join(hits[:3]) or None


def _mentions(term: str, text: str) -> bool:
    t = term.lower().strip()
    if not t:
        return False
    stem = t[:-1] if t.endswith("s") and len(t) > 3 else t
    return re.search(rf"\b{re.escape(stem)}", text.lower()) is not None


def _total(r: dict) -> int | None:
    t = r.get("totalTimeMin")
    if t:
        return t
    parts = [r.get("prepTimeMin") or 0, r.get("cookTimeMin") or 0]
    return sum(parts) or None


def fits_diet(r: dict, diet: str) -> bool:
    d = diet.lower().replace("-", "_").replace(" ", "_")
    flags = {f for f in r.get("dietFlags") or [] if f}
    text = " ".join([r["title"]] + [i.get("raw") or "" for i in r.get("ingredients") or [] if i])
    veg = "VEGETARIAN" in flags or "VEGAN" in flags or "JAIN" in flags or not NON_VEG.search(text)
    if d in ("vegetarian", "veg"):
        return veg and "EGG" not in flags and not EGG.search(text)  # Indian vegetarian: no eggs
    if d == "eggetarian":
        return veg
    if d == "vegan":
        return "VEGAN" in flags or (veg and not EGG.search(text) and not DAIRY.search(text))
    if d == "jain":
        return "JAIN" in flags or (veg and not EGG.search(text) and not ROOTS.search(text))
    return True  # non_vegetarian / unknown: no restriction


def _summary(r: dict, why: str | None) -> dict:
    per = ((r.get("nutrition") or {}).get("perServing")) or {}
    out = {
        "recipe_id": r["id"],
        "title": r["title"],
        "total_minutes": _total(r),
        "servings": r.get("servings"),
        "kcal_per_serving": round(per["calories"]) if per.get("calories") else None,
        "protein_g_per_serving": round(per["proteinG"], 1) if per.get("proteinG") else None,
        "course": [c for c in r.get("course") or [] if c] or None,
        "tags": [t for t in r.get("tags") or [] if t] or None,
        "cuisine": r.get("cuisine"),
        "favourite": True if r.get("isFavorite") else None,
        "times_cooked": r.get("timesCooked") or None,
        "last_cooked": (r.get("lastCookedAt") or "")[:10] or None,
        "match": why,
    }
    return {k: v for k, v in out.items() if v is not None}


def _clean(d: dict) -> dict:
    return {k: v for k, v in d.items() if v not in (None, [], "", False)}


def card_for(r: dict) -> dict:
    """RECIPE_SUGGESTION card data for the app."""
    per = ((r.get("nutrition") or {}).get("perServing")) or {}
    return {
        "recipeId": r["id"],
        "title": r["title"],
        "totalTimeMin": _total(r),
        "servings": r.get("servings"),
        "kcal": round(per["calories"]) if per.get("calories") else None,
        "proteinG": round(per["proteinG"], 1) if per.get("proteinG") else None,
        "imageKey": r.get("imageKey"),
        "course": [c for c in r.get("course") or [] if c],
    }
