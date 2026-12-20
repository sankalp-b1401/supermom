"""Readers for the raw nutrition datasets in data/raw/ (see data/README.md).

Each reader returns {source_id: {"name": str, "per100g": {nutrient_key: float}, "portions": [(desc, grams)]}}.
Nutrient keys follow plan appendix B (services/shared/nutrients.py).
"""

from __future__ import annotations

import csv
import functools
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
RAW = ROOT / "data" / "raw"
SR = RAW / "usda" / "sr" / "FoodData_Central_sr_legacy_food_csv_2018-04"

# USDA nutrient ids → our keys. Energy falls back to Atwater (2047/2048) when 1008 is missing.
USDA_NUTRIENTS = {
    "1008": "calories", "1003": "proteinG", "1005": "carbsG", "1004": "fatG", "1079": "fiberG",
    "2000": "sugarG", "1093": "sodiumMg", "1106": "vitA_mcg", "1162": "vitC_mg", "1114": "vitD_mcg",
    "1178": "vitB12_mcg", "1177": "folate_mcg", "1089": "iron_mg", "1087": "calcium_mg",
    "1092": "potassium_mg", "1090": "magnesium_mg", "1095": "zinc_mg",
}


def _num(v) -> float | None:
    """Dataset cells: numbers, '', 'N' (not measured), 'Tr' (trace = 0)."""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return None if isinstance(v, float) and math.isnan(v) else float(v)
    s = str(v).strip()
    if s in ("", "N", "n/a", "NA"):
        return None
    if s.lower() in ("tr", "trace"):
        return 0.0
    s = s.strip("()[]~*")
    try:
        return float(s)
    except ValueError:
        return None


@functools.cache
def usda() -> dict[str, dict]:
    foods: dict[str, dict] = {}
    with open(SR / "food.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            foods[r["fdc_id"]] = {"name": r["description"], "per100g": {}, "portions": []}
    with open(SR / "food_nutrient.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            key = USDA_NUTRIENTS.get(r["nutrient_id"])
            food = foods.get(r["fdc_id"])
            if key and food is not None:
                v = _num(r["amount"])
                if v is not None:
                    food["per100g"][key] = v
    units = {}
    with open(SR / "measure_unit.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            units[r["id"]] = r["name"]
    with open(SR / "food_portion.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            food = foods.get(r["fdc_id"])
            grams = _num(r["gram_weight"])
            amount = _num(r["amount"]) or 1.0
            if food is None or not grams:
                continue
            unit = units.get(r["measure_unit_id"], "")
            desc = " ".join(x for x in (unit if unit != "undetermined" else "", r["modifier"]) if x).strip()
            food["portions"].append((desc.lower(), grams / amount))
    return foods


def _sheet_rows(path: Path, sheet: str):
    import openpyxl  # only needed when building the seed

    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws = wb[sheet]
    rows = ws.iter_rows(values_only=True)
    header = next(rows)
    return header, rows


@functools.cache
def cofid() -> dict[str, dict]:
    path = RAW / "cofid" / "McCance_Widdowsons_CoFID_2021.xlsx"
    foods: dict[str, dict] = {}
    cols = {
        "1.3 Proximates": {"Protein (g)": "proteinG", "Fat (g)": "fatG", "Carbohydrate (g)": "carbsG",
                           "Energy (kcal) (kcal)": "calories", "Total sugars (g)": "sugarG",
                           "AOAC fibre (g)": "fiberG", "NSP (g)": "_nsp"},
        "1.4 Inorganics": {"Sodium (mg)": "sodiumMg", "Potassium (mg)": "potassium_mg", "Calcium (mg)": "calcium_mg",
                           "Magnesium (mg)": "magnesium_mg", "Iron (mg)": "iron_mg", "Zinc (mg)": "zinc_mg"},
        "1.5 Vitamins": {"Retinol Equivalent (µg)": "vitA_mcg", "Vitamin D (µg)": "vitD_mcg",
                         "Vitamin B12 (µg)": "vitB12_mcg", "Folate (µg)": "folate_mcg", "Vitamin C (mg)": "vitC_mg"},
    }
    for sheet, mapping in cols.items():
        header, rows = _sheet_rows(path, sheet)
        idx = {mapping[h]: i for i, h in enumerate(header) if h in mapping}
        for r in rows:
            code = r[0]
            if not code or not isinstance(code, str) or "-" not in code:
                continue
            food = foods.setdefault(code, {"name": r[1], "per100g": {}, "portions": []})
            for key, i in idx.items():
                v = _num(r[i])
                if v is not None:
                    food["per100g"][key] = v
    for food in foods.values():
        p = food["per100g"]
        nsp = p.pop("_nsp", None)
        if "fiberG" not in p and nsp is not None:
            p["fiberG"] = round(nsp * 1.33, 2)  # AOAC ≈ 1.33 × NSP (CoFID user guide)
        if p.get("carbsG") is not None:  # CoFID lists available carbohydrate; count fibre in, as USDA does
            p["carbsG"] = round(p["carbsG"] + (p.get("fiberG") or 0), 2)
    return foods


INDB_COLS = {
    "energy_kcal": "calories", "protein_g": "proteinG", "carb_g": "carbsG", "fat_g": "fatG", "fibre_g": "fiberG",
    "freesugar_g": "sugarG", "sodium_mg": "sodiumMg", "vita_ug": "vitA_mcg", "vitc_mg": "vitC_mg",
    "vitd2_ug": "_d2", "vitd3_ug": "_d3", "vitb12_ug": "vitB12_mcg", "folate_ug": "folate_mcg", "iron_mg": "iron_mg",
    "calcium_mg": "calcium_mg", "potassium_mg": "potassium_mg", "magnesium_mg": "magnesium_mg", "zinc_mg": "zinc_mg",
}


@functools.cache
def indb() -> dict[str, dict]:
    header, rows = _sheet_rows(RAW / "indb" / "Anuvaad_INDB_2024.11.xlsx", "Sheet1")
    h = {name: i for i, name in enumerate(header)}
    foods: dict[str, dict] = {}
    for r in rows:
        code = r[h["food_code"]]
        if not code:
            continue
        per = {}
        for col, key in INDB_COLS.items():
            if col in h:
                v = _num(r[h[col]])
                if v is not None:
                    per[key] = round(v, 3)
        d = (per.pop("_d2", 0) or 0) + (per.pop("_d3", 0) or 0)
        if d:
            per["vitD_mcg"] = round(d, 3)
        food = {"name": str(r[h["food_name"]]).strip(), "per100g": per, "portions": []}
        unit = r[h["servings_unit"]] if "servings_unit" in h else None
        grams = _num(r[h["unit_serving_energy_kcal"]]) if "unit_serving_energy_kcal" in h else None
        if unit and grams and per.get("calories"):
            food["portions"].append((str(unit).lower(), round(grams / per["calories"] * 100, 1)))
        foods[str(code)] = food
    return foods


# IFCT columns → our keys, with what turns their grams into our units.
IFCT_COLS = {
    "protcnt": ("proteinG", 1), "fatce": ("fatG", 1), "fsugar": ("sugarG", 1), "fibtg": ("fiberG", 1),
    "na": ("sodiumMg", 1e3), "vitc": ("vitC_mg", 1e3), "folsum": ("folate_mcg", 1e6), "fe": ("iron_mg", 1e3),
    "ca": ("calcium_mg", 1e3), "k": ("potassium_mg", 1e3), "mg": ("magnesium_mg", 1e3), "zn": ("zinc_mg", 1e3),
}
# An empty cell means "below detection" (0), except in a table the food's group was left out of: there it is unknown.
# Groups are the first letter of the code: L milk, M egg, N poultry, O meat, P–S fish and shellfish.
IFCT_NOT_MEASURED = {"vitC_mg": "MNOPQRS", "folate_mcg": "OPQRS", "vitA_mcg": "L"}
# Where the digital copy differs from NIN's printed book (Table 1), the book wins.
IFCT_FIXES = {"L003": {"fatce": 24.78, "choavldf": 2.41, "enerc": 1278}}
KJ = 4.184


def local_names(text: str) -> dict[str, list[str]]:
    """"H. Bhindi; E. Okra, Okro" → {"H": ["bhindi"], "E": ["okra", "okro"]}."""
    out: dict[str, list[str]] = {}
    for part in text.split(";"):
        m = re.match(r"\s*((?:[A-Z][a-z]*\.,?\s*)+)(.*)", part)
        if not m:
            continue
        names = [re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", n.lower())).strip()
                 for n in re.split(r"[,/]", re.sub(r"\([^)]*\)", " ", m.group(2)))]
        for lang in re.findall(r"[A-Z][a-z]*", m.group(1)):
            out.setdefault(lang, []).extend(n for n in names if len(n) > 2)
    return out


@functools.cache
def ifct() -> dict[str, dict]:
    """Indian Food Composition Tables 2017, per 100 g edible portion. No vitamin B12; its vitamin D is left out (plant
    foods carry implausibly high values). Carbohydrate is available carbohydrate plus fibre, as USDA counts it."""
    foods: dict[str, dict] = {}
    with open(RAW / "ifct" / "compositions.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            code = r["code"]
            v = {k: _num(r[k]) or 0.0 for k in [*IFCT_COLS, "choavldf", "enerc", "retol", "cartb", "carta", "crypxb"]}
            v.update(IFCT_FIXES.get(code, {}))
            if code[0] == "T":  # oils: the book lists only their fat
                per = {"calories": v["fatce"] * 37 / KJ, "fatG": v["fatce"], "proteinG": 0.0, "carbsG": 0.0,
                       "fiberG": 0.0, "sugarG": 0.0}
            else:
                per = {key: v[col] * scale for col, (key, scale) in IFCT_COLS.items()}
                per["calories"] = v["enerc"] / KJ
                per["carbsG"] = v["choavldf"] + v["fibtg"]
                per["vitA_mcg"] = (v["retol"] + v["cartb"] / 12 + (v["carta"] + v["crypxb"]) / 24) * 1e6  # RAE
                for key, groups in IFCT_NOT_MEASURED.items():
                    if code[0] in groups:
                        per.pop(key, None)
            foods[code] = {"name": r["name"], "per100g": per, "portions": [], "local": local_names(r["lang"])}
    return foods
