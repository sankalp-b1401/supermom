"""Builds data/seed/foods.json, the FoodItem reference table, from the raw datasets.

Inputs (all in data/seed/ unless noted):
- ingredients.csv: the curated ingredient list (name, category, source, source_id, fallback, aliases, measures).
  Sources, in the order we prefer them: IFCT (code, or several joined with + and averaged), USDA (SR Legacy fdc_id),
  COFID (food code). INDB (food code) is for cooked food. MIX is a blend of other ingredients by weight. NONE is a food
  no dataset has: the app knows its name and leaves its nutrition blank.
  `fallback` is a second source, used only for nutrients the first one doesn't measure (vitamin B12, say).
- data/raw/: IFCT 2017, USDA SR Legacy, CoFID 2021, INDB 2024.11 (see data/README.md).
Every INDB dish is added as well (source INDB, category "dish"), for quick meal logging.
No value here is ever a guess: what no dataset measured is null.

Run: python -m services.nutrition.seed.build_foods   (from the repo root; needs openpyxl)
"""

from __future__ import annotations

import csv
import json
import re
import sys
from pathlib import Path

from services.nutrition.parse import DESCRIPTORS
from services.nutrition.seed import sources
from services.shared.nutrients import ALL, MACROS

SEED = sources.ROOT / "data" / "seed"

# Which foods are not vegetarian / vegan / Jain / gluten-free / dairy-free / nut-free, and their allergens.
NON_VEG_CATEGORIES = {"meat", "fish"}
DAIRY = {"ghee", "butter", "khoya", "paneer", "cheese", "mozzarella", "milk", "toned milk", "skimmed milk", "curd",
         "hung curd", "buttermilk", "fresh cream", "low fat cream", "condensed milk", "milk powder", "paratha"}
NOT_VEGAN_EXTRA = {"honey"}
NOT_JAIN = {"onion", "spring onion", "shallot", "potato", "sweet potato", "carrot", "beetroot", "radish", "garlic",
            "ginger", "ginger garlic paste", "garlic powder", "yam", "colocasia", "mushroom", "honey", "lotus root",
            "tapioca", "purple yam", "water chestnut", "mango ginger", "shiitake mushroom", "dried oyster mushroom"}
GLUTEN = {"whole wheat flour", "refined flour", "semolina", "bread", "brown bread", "roti", "paratha", "pasta",
          "vermicelli", "broken wheat", "whole wheat", "barley", "soy sauce", "asafoetida", "oats", "papad"}
TREE_NUTS = {"almonds", "cashews", "pistachios", "walnuts", "pine nuts"}
PEANUT = {"peanuts", "groundnut oil"}
SOY = {"soy chunks", "soybean", "tofu", "soy sauce", "soybean oil"}
SESAME = {"sesame seeds", "black sesame seeds", "sesame oil"}
SHELLFISH = {"prawns", "crab", "lobster", "squid", "clams", "octopus"}
MUSTARD = {"mustard seeds", "mustard oil", "mustard greens"}

# Forms and varieties of one food. A regional name that covers several of them means the main one.
MAIN_FOOD = {variant: main for main, variants in {
    "rice": "basmati rice, brown rice, rice flour, parboiled rice", "chana dal": "gram flour",
    "chickpeas": "black chickpeas", "cumin seeds": "cumin powder", "coriander seeds": "coriander powder",
    "bajra": "millet flour", "jowar": "sorghum flour", "sweet corn": "maize on the cob, baby corn",
    "whole maize": "maize flour", "green cardamom": "black cardamom", "green peas": "frozen peas, dry peas",
    "cabbage": "red cabbage", "capsicum": "red bell pepper, yellow bell pepper", "tomato": "green tomato",
    "mushroom": "shiitake mushroom, dried oyster mushroom", "cauliflower": "cauliflower leaves",
    "beetroot": "beet greens", "jackfruit": "jackfruit seeds, ripe jackfruit", "onion": "shallot",
    "raisins": "black raisins", "dates": "dry dates", "coconut fresh": "desiccated coconut",
    "red chilli whole": "red chilli powder", "sesame seeds": "black sesame seeds", "milk": "buffalo milk",
    "egg": "egg white, egg yolk, boiled egg, duck egg, quail egg", "masoor dal": "whole masoor",
    "toor dal": "whole toor, tender toor", "urad dal": "whole urad", "moong dal": "whole moong",
    "whole wheat": "whole wheat flour, refined flour, semolina, broken wheat", "ridge gourd": "smooth gourd",
    "flat green beans": "field beans", "yam": "purple yam", "papaya": "raw papaya", "mango": "raw mango",
    "banana": "raw banana", "colocasia": "colocasia leaves, colocasia stem", "radish": "radish leaves",
    "pumpkin": "pumpkin leaves", "ginger": "mango ginger", "oil": "safflower oil",
}.items() for variant in variants.split(", ")}

# Names IFCT records that mean something else to most cooks ("sev" is the snack, not an apple), so they aren't used.
MISLEADING = {"sev", "kola", "god", "pan", "oat", "mewa", "kachumbar", "ting", "shira", "kala jamun", "horseradish",
              "horseradish leaves", "phool", "gola", "food fish", "masur", "wild cabbage", "tar", "mala", "muth", "maash",
              "mah", "kadu", "sooran", "herring", "tang", "row", "meth", "food of the gods", "sing", "pana", "indu", "tal",
              "marine crustacean", "bivalve", "kuri", "boot", "ray finned bony fish", "carp fish", "broad bean", "beri"}

# USDA portion descriptions → our units (first match wins; manual measures override).
PORTION_UNITS = [
    (r"^cup\b", "CUP"), (r"^tbsp\b|^tablespoon", "TBSP"), (r"^tsp\b|^teaspoon", "TSP"),
    (r"^clove\b", "CLOVE"), (r"^slice\b", "SLICE"), (r"\bmedium\b", "PIECE_MEDIUM"), (r"\blarge\b", "PIECE_LARGE"),
    (r"\bsmall\b", "PIECE_SMALL"),
]


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def norm_name(s: str) -> str:
    """The lookup form of a name: lowercase, single spaces, no punctuation."""
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", s.lower())).strip()


def parse_measures(text: str) -> dict[str, float]:
    out = {}
    for part in filter(None, (p.strip() for p in text.split(";"))):
        k, v = part.split("=")
        out[k.strip().upper()] = float(v)
    return out


def portion_measures(portions) -> dict[str, float]:
    out: dict[str, float] = {}
    for desc, grams in portions:
        for rx, unit in PORTION_UNITS:
            if re.search(rx, desc) and unit not in out:
                out[unit] = round(grams, 1)
                break
    return out


def believable(per: dict) -> bool:
    """INDB works dishes out from recipes: some fried ones count the whole pan of oil (poori at 78 % fat), and some soups'
    energy doesn't fit their own protein, carbs and fat. Those are worse than no value."""
    kcal, fat = per.get("calories") or 0, per.get("fatG") or 0
    from_macros = 4 * (per.get("proteinG") or 0) + 4 * (per.get("carbsG") or 0) + 9 * fat
    return fat <= 35 and abs(kcal - from_macros) <= max(40, 0.25 * kcal)


def clean(per: dict) -> dict:
    """Keep known keys, round, fill missing macros with None so 'unknown' differs from 0."""
    out = {k: (round(per[k], 3) if per.get(k) is not None else None) for k in ALL}
    # Energy from macros (Atwater) when a dataset has the macros but no energy value.
    if out["calories"] is None and all(out[k] is not None for k in ("proteinG", "carbsG", "fatG")):
        out["calories"] = round(4 * out["proteinG"] + 4 * out["carbsG"] + 9 * out["fatG"], 1)
    return out


def from_source(src: str, sid: str) -> dict:
    """The dataset's food; for IFCT codes joined with +, the average of those varieties."""
    if src != "IFCT":
        return {"USDA": sources.usda, "COFID": sources.cofid, "INDB": sources.indb}[src]()[sid]
    parts = [sources.ifct()[c] for c in sid.split("+")]
    keys = set.intersection(*(set(p["per100g"]) for p in parts))
    local: dict[str, list[str]] = {}
    for p in parts:
        for lang, names in p["local"].items():
            local.setdefault(lang, []).extend(names)
    return {"name": " / ".join(p["name"] for p in parts), "portions": [], "local": local,
            "per100g": {k: sum(p["per100g"][k] for p in parts) / len(parts) for k in keys}}


def add_local_names(by_name: dict[str, dict], local: dict[str, dict[str, list[str]]]) -> list[tuple[str, list[str], str]]:
    """Gives each food the names IFCT records for it across India, as `localNames`. A name that is already a food's name
    or alias stays with that food. One that several foods claim goes to the only one that has it in Hindi or English, else
    to none. Forms of one food (cumin seeds and powder) count as one. Returns those clashes: (name, foods that claim it, the food that got it or "")."""
    taken = {n for f in by_name.values() for n in [f["canonicalName"], *f["aliases"]]}
    claims: dict[str, dict[str, set[str]]] = {}
    for food, langs in local.items():
        for lang, names in langs.items():
            for n in names:
                if n not in taken and n not in DESCRIPTORS | MISLEADING:
                    claims.setdefault(n, {}).setdefault(food, set()).add(lang)
    clashes = []
    for n, foods in sorted(claims.items()):
        best = list(foods)
        if len(foods) > 1 and len(main := {MAIN_FOOD.get(f, f) for f in foods}) == 1:
            best = list(main)
        elif len(foods) > 1:
            best = [f for f, langs in foods.items() if langs & {"H", "E"}]
            clashes.append((n, sorted(foods), best[0] if len(best) == 1 else ""))
        if len(best) == 1:
            by_name[best[0]]["localNames"].append(n)
    return clashes


def diet_flags(name: str, category: str) -> tuple[list[str], list[str]]:
    flags, allergens = [], []
    veg = category not in NON_VEG_CATEGORIES and category != "egg"
    dairy = name in DAIRY or category == "dairy"
    if category == "egg":
        flags.append("EGG")
    if veg:
        flags.append("VEGETARIAN")
        if not dairy and name not in NOT_VEGAN_EXTRA:
            flags.append("VEGAN")
        if name not in NOT_JAIN:
            flags.append("JAIN")
    if name not in GLUTEN:
        flags.append("GLUTEN_FREE")
    if not dairy:
        flags.append("DAIRY_FREE")
    if name not in TREE_NUTS | PEANUT:
        flags.append("NUT_FREE")
    if dairy:
        allergens.append("milk")
    if category == "egg":
        allergens.append("egg")
    if name in GLUTEN:
        allergens.append("gluten")
    for group, label in ((TREE_NUTS, "tree nuts"), (PEANUT, "peanut"), (SOY, "soy"), (SESAME, "sesame"),
                         (MUSTARD, "mustard")):
        if name in group:
            allergens.append(label)
    if category == "fish":
        allergens.append("shellfish" if name in SHELLFISH else "fish")
    return flags, allergens


def dish_aliases(name: str) -> tuple[str, list[str]]:
    """'Plain parantha/paratha' → ('plain parantha', ['plain paratha']); keeps the bracketed local names."""
    inner = re.findall(r"\(([^)]*)\)", name)
    outer = re.sub(r"\([^)]*\)", " ", name)
    names: list[str] = []
    for chunk in [outer, *inner]:
        parts = [p.strip() for p in chunk.split("/") if p.strip()]
        if not parts:
            continue
        # "Chapati/Roti" → both; "Plain parantha/paratha" → the last word swapped
        first = parts[0]
        names.append(first)
        for p in parts[1:]:
            if " " not in p and " " in first:
                names.append(first.rsplit(" ", 1)[0] + " " + p)
            else:
                names.append(p)
    names = [norm_name(n) for n in names if norm_name(n)]
    seen: list[str] = []
    for n in names:
        if n not in seen:
            seen.append(n)
    return seen[0], seen[1:]


def build() -> tuple[list[dict], list]:
    indb = sources.indb()
    rows = list(csv.DictReader(open(SEED / "ingredients.csv", encoding="utf-8")))
    by_name: dict[str, dict] = {}
    local: dict[str, dict] = {}
    pending_mix = []

    for r in rows:
        name, cat, src, sid = r["name"], r["category"], r["source"], r["source_id"]
        per, measures, ref_name, filled = {}, {}, None, []
        if src == "MIX":
            pending_mix.append(r)
            continue
        if src != "NONE":
            f = from_source(src, sid)
            per, ref_name, measures = dict(f["per100g"]), f["name"], portion_measures(f["portions"])
            if cat != "meat":  # for meat the local names are of the cut ("raan", "dil"), not the animal
                local[name] = f.get("local") or {}
        if r["fallback"]:
            f = from_source(*r["fallback"].split(":"))
            filled = [k for k in ALL if per.get(k) is None and f["per100g"].get(k) is not None]
            per.update({k: f["per100g"][k] for k in filled})
            measures = {**portion_measures(f["portions"]), **measures}
        measures.update(parse_measures(r["measures"]))
        flags, allergens = diet_flags(name, cat) if cat != "dish" else ([], [])  # a dish's recipe isn't known
        by_name[name] = {
            "id": f"ing-{slug(name)}",
            "canonicalName": name,
            "aliases": [norm_name(a) for a in r["aliases"].split(",") if norm_name(a) and norm_name(a) != name],
            "category": cat,
            "per100g": clean(per),
            "householdMeasures": measures,
            "dietFlags": flags,
            "allergens": allergens,
            "dataSource": src if src != "NONE" else None,
            "sourceRef": f"{src}:{sid}" if sid else src,
            "sourceName": ref_name,
            "localNames": [],
            **({"fallbackRef": r["fallback"], "fallbackKeys": filled} if filled else {}),
        }

    # Blends: weighted average of their parts (parts may themselves be blends, so loop until done).
    while pending_mix:
        progressed = False
        for r in list(pending_mix):
            parts = [(p.split(":")[0].strip(), float(p.split(":")[1])) for p in r["source_id"].split(";")]
            if not all(n in by_name for n, _ in parts):
                continue
            total = sum(w for _, w in parts)
            per = {}
            for key in ALL:
                vals = [(by_name[n]["per100g"][key], w) for n, w in parts]
                known = all(v is not None for v, _ in vals)
                per[key] = round(sum(v * w for v, w in vals) / total, 3) if known else None
            name = r["name"]
            flags = set.intersection(*(set(by_name[n]["dietFlags"]) for n, _ in parts))
            allergens = sorted(set().union(*(by_name[n]["allergens"] for n, _ in parts)))
            by_name[name] = {
                "id": f"ing-{slug(name)}",
                "canonicalName": name,
                "aliases": [norm_name(a) for a in r["aliases"].split(",") if norm_name(a) and norm_name(a) != name],
                "category": r["category"],
                "per100g": per,
                "householdMeasures": parse_measures(r["measures"]),
                "dietFlags": sorted(flags),
                "allergens": allergens,
                "dataSource": "MIX",
                "sourceRef": "MIX:" + r["source_id"],
                "sourceName": "Blend: " + ", ".join(f"{n} {int(w)}%" for n, w in parts),
            }
            pending_mix.remove(r)
            progressed = True
        if not progressed:
            raise SystemExit(f"Blends with unknown parts: {[r['name'] for r in pending_mix]}")

    clashes = add_local_names(by_name, local)
    foods = list(by_name.values())
    taken = {n for f in foods for n in [f["canonicalName"], *f["aliases"], *f.get("localNames", [])]}

    # Every INDB dish, for meal logging ("1 plate rajma chawal") and golden-test cross-checks.
    for code, f in indb.items():
        primary, aliases = dish_aliases(f["name"])
        if not primary or not f["per100g"].get("calories"):
            continue
        if primary in taken:  # an ingredient or another dish already uses this name (e.g. roti)
            primary = f"{primary} (dish)" if f"{primary} (dish)" not in taken else f"{primary} ({code.lower()})"
        aliases = [a for a in aliases if a not in taken]
        taken.update([primary, *aliases])
        measures = {}
        for unit, grams in f["portions"]:
            measures[unit.upper().replace(" ", "_")] = grams
        foods.append({
            "id": f"indb-{code.lower()}",
            "canonicalName": primary,
            "aliases": aliases,
            "category": "dish",
            "per100g": clean(f["per100g"] if believable(f["per100g"]) else {}),
            "householdMeasures": measures,
            "dietFlags": [],
            "allergens": [],
            "dataSource": "INDB",
            "sourceRef": f"INDB:{code}",
            "sourceName": f["name"],
        })
    return foods, clashes


def check(foods: list[dict]) -> list[str]:
    problems = []
    seen: dict[str, str] = {}
    for f in foods:
        for n in [f["canonicalName"], *f["aliases"], *f.get("localNames", [])]:
            if n in seen and seen[n] != f["id"]:
                problems.append(f"name '{n}' used by {seen[n]} and {f['id']}")
            seen.setdefault(n, f["id"])
        p = f["per100g"]
        if f["sourceRef"] == "NONE" or f["dataSource"] == "MIX":
            continue
        if f["category"] != "dish" and p["calories"] is None:
            problems.append(f"{f['id']}: no energy value")
        if f["category"] != "dish" and any(p[k] is None for k in MACROS[:4]):
            problems.append(f"{f['id']}: missing a main macro {[k for k in MACROS[:4] if p[k] is None]}")
    return problems


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    foods, clashes = build()
    problems = check(foods)
    out = SEED / "foods.json"
    out.write_text(json.dumps(foods, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    n_ing = sum(1 for f in foods if f["category"] != "dish")
    print(f"wrote {out.relative_to(sources.ROOT)}: {n_ing} ingredients + {len(foods) - n_ing} dishes")
    print("no nutrition in any dataset:", ", ".join(f["canonicalName"] for f in foods 
                                                     if f["category"] != "dish" and f["per100g"]["calories"] is None))
    print("dishes left blank (implausible in INDB):", ", ".join(f["canonicalName"] for f in foods
                                                                if f["category"] == "dish" and f["per100g"]["calories"] is None))
    for p in problems:
        print("  !", p)
    print(f"{len(clashes)} local names claimed by several foods:")
    for name, claimed, got in clashes:
        print(f"  ? {name}: {', '.join(claimed)} → {got or 'nobody'}")


if __name__ == "__main__":
    main()
