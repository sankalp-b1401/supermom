"""Builds data/seed/foods.json, the FoodItem reference table, from the raw datasets.

Inputs (all in data/seed/ unless noted):
- ingredients.csv: the curated ingredient list (name, category, source, source_id, aliases, measures).
  Sources: USDA (SR Legacy fdc_id), COFID (food code), INDB (food code), MANUAL (manual_foods.csv),
  MIX (a blend of other ingredients by weight, e.g. garam masala).
- manual_foods.csv: hand-entered values for foods no dataset has (jaggery, poha, ajwain…).
- data/raw/: USDA SR Legacy, CoFID 2021, INDB 2024.11 (see data/README.md).
Every INDB dish is added as well (source INDB, category "dish"), for quick meal logging.

Run: python -m services.nutrition.seed.build_foods   (from the repo root; needs openpyxl)
"""

from __future__ import annotations

import csv
import json
import re
import sys
from pathlib import Path

from services.nutrition.seed import sources
from services.shared.nutrients import ALL, MACROS

SEED = sources.ROOT / "data" / "seed"

# Which foods are not vegetarian / vegan / Jain / gluten-free / dairy-free / nut-free, and their allergens.
NON_VEG_CATEGORIES = {"meat", "fish"}
DAIRY = {"ghee", "butter", "khoya", "paneer", "cheese", "mozzarella", "milk", "toned milk", "skimmed milk", "curd",
         "hung curd", "buttermilk", "fresh cream", "low fat cream", "condensed milk", "milk powder", "paratha"}
NOT_VEGAN_EXTRA = {"honey"}
NOT_JAIN = {"onion", "spring onion", "shallot", "potato", "sweet potato", "carrot", "beetroot", "radish", "garlic",
            "ginger", "ginger garlic paste", "garlic powder", "yam", "colocasia", "mushroom", "honey"}
GLUTEN = {"whole wheat flour", "refined flour", "semolina", "bread", "brown bread", "roti", "paratha", "pasta",
          "vermicelli", "broken wheat", "soy sauce", "asafoetida", "oats", "papad"}
TREE_NUTS = {"almonds", "cashews", "pistachios", "walnuts"}
PEANUT = {"peanuts", "groundnut oil"}
SOY = {"soy chunks", "soybean", "tofu", "soy sauce"}
SESAME = {"sesame seeds", "sesame oil"}
MUSTARD = {"mustard seeds", "mustard oil", "mustard greens"}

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


def clean(per: dict) -> dict:
    """Keep known keys, round, fill missing macros with None so 'unknown' differs from 0."""
    out = {k: (round(per[k], 3) if per.get(k) is not None else None) for k in ALL}
    # Energy from macros (Atwater) when a dataset has the macros but no energy value.
    if out["calories"] is None and all(out[k] is not None for k in ("proteinG", "carbsG", "fatG")):
        out["calories"] = round(4 * out["proteinG"] + 4 * out["carbsG"] + 9 * out["fatG"], 1)
    return out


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
        allergens.append("shellfish" if name == "prawns" else "fish")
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


def build() -> list[dict]:
    usda, cofid, indb = sources.usda(), sources.cofid(), sources.indb()
    manual = {r["name"]: r for r in csv.DictReader(open(SEED / "manual_foods.csv", encoding="utf-8"))}
    rows = list(csv.DictReader(open(SEED / "ingredients.csv", encoding="utf-8")))
    by_name: dict[str, dict] = {}
    pending_mix = []

    for r in rows:
        name, cat, src, sid = r["name"], r["category"], r["source"], r["source_id"]
        measures, ref_name = {}, None
        if src == "USDA":
            f = usda[sid]
            per, measures, ref_name = f["per100g"], portion_measures(f["portions"]), f["name"]
        elif src == "COFID":
            f = cofid[sid]
            per, ref_name = f["per100g"], f["name"]
        elif src == "INDB":
            f = indb[sid]
            per, ref_name = f["per100g"], f["name"]
        elif src == "MANUAL":
            m = manual[name]
            per = {k: float(v) for k, v in m.items() if k in ALL and v not in ("", None)}
            ref_name = m["reference"]
        elif src == "MIX":
            pending_mix.append(r)
            continue
        else:
            raise SystemExit(f"{name}: unknown source {src}")
        measures.update(parse_measures(r["measures"]))
        flags, allergens = diet_flags(name, cat)
        by_name[name] = {
            "id": f"ing-{slug(name)}",
            "canonicalName": name,
            "aliases": [norm_name(a) for a in r["aliases"].split(",") if norm_name(a) and norm_name(a) != name],
            "category": cat,
            "per100g": clean(per),
            "householdMeasures": measures,
            "dietFlags": flags,
            "allergens": allergens,
            "dataSource": src,
            "sourceRef": f"{src}:{sid}" if sid else src,
            "sourceName": ref_name,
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
                known = [(v, w) for v, w in vals if v is not None]
                per[key] = round(sum(v * w for v, w in known) / total, 3) if known else None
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

    foods = list(by_name.values())
    taken = {n for f in foods for n in [f["canonicalName"], *f["aliases"]]}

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
            "per100g": clean(f["per100g"]),
            "householdMeasures": measures,
            "dietFlags": [],
            "allergens": [],
            "dataSource": "INDB",
            "sourceRef": f"INDB:{code}",
            "sourceName": f["name"],
        })
    return foods


def check(foods: list[dict]) -> list[str]:
    problems = []
    seen: dict[str, str] = {}
    for f in foods:
        for n in [f["canonicalName"], *f["aliases"]]:
            if n in seen and seen[n] != f["id"]:
                problems.append(f"name '{n}' used by {seen[n]} and {f['id']}")
            seen.setdefault(n, f["id"])
        p = f["per100g"]
        if f["category"] != "dish" and p["calories"] is None:
            problems.append(f"{f['id']}: no energy value")
        if f["category"] != "dish" and any(p[k] is None for k in MACROS[:4]):
            problems.append(f"{f['id']}: missing a main macro {[k for k in MACROS[:4] if p[k] is None]}")
    return problems


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    foods = build()
    problems = check(foods)
    out = SEED / "foods.json"
    out.write_text(json.dumps(foods, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    n_ing = sum(1 for f in foods if f["category"] != "dish")
    print(f"wrote {out.relative_to(sources.ROOT)}: {n_ing} ingredients + {len(foods) - n_ing} INDB dishes")
    for p in problems:
        print("  !", p)


if __name__ == "__main__":
    main()
