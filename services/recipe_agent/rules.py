"""The harness's own checks on a draft: is it in the fixed format, what is still missing, what looks wrong.

Plain code, no AI. The agent decides what matters for this dish; these rules are the safety net under it:
- `validate` tidies a draft and lists what doesn't fit the format, so the agent can correct it.
- `gaps` lists everything that must be settled before the draft is finished. Each gap has a stable id the tools use:
    title · ingredients · steps · servings       the basics
    amount:<ingredient>                          an ingredient line with no amount
    other:<slug>                                 something the agent itself found missing (an oven temperature…)
    check:<what>                                 a value that can't be right ("500 kg bhindi") until confirmed
A gap is settled when the value is filled in, the cook says to leave it blank, or (for a check) the cook confirms it.
"""

from __future__ import annotations

import copy
import re

from services.importer import draft as drafts
from services.importer.draft import RESOURCES, UNITS

HARD = {"title", "ingredients", "steps"}  # can't be left blank: without them it isn't a recipe
# One pinch / handful / bunch is a fine amount without a number.
SELF_COUNTING = {"TO_TASTE", "PINCH", "HANDFUL", "BUNCH"}

# Ingredients whose amount changes the dish or its nutrition. The agent can't wave these away as "not needed" unless
# its reason is one of the small uses below.
STAPLES = re.compile(
    r"\b(paneer|chicken|mutton|lamb|fish|prawns?|shrimps?|eggs?|anda|tofu|soya|rice|chawal|poha|rava|sooji|suji|semolina|"
    r"flour|atta|maida|besan|dal|daal|lentils?|rajma|chole|chana|chickpeas?|beans|potato(?:es)?|aloo|sugar|cheeni|"
    r"jaggery|gud|oil|tel|ghee|butter|makhan|cream|malai|milk|doodh|curd|dahi|yogh?urt|cheese|khoya|mawa|pasta|noodles|"
    r"oats|nuts|cashews?|kaju|almonds?|badam|peanuts?|moongfali)\b", re.I)
SMALL_USE = re.compile(r"garnish|greas|sprinkl|dust|drizzl|brush|to serve|for serving|deep.?fry|to taste|optional", re.I)
SPICE_FORM = re.compile(r"\b(powder|leaves|seeds?|masala|essence|extract|chips?)\b", re.I)

GRAMS = {"G": 1, "ML": 1, "KG": 1000, "L": 1000}
MAX_GRAMS_PER_SERVING = 1500
MAX_PER_SERVING = {"TSP": 20, "TBSP": 15, "CUP": 6, "PIECE": 30, "PIECE_SMALL": 30, "PIECE_MEDIUM": 12,
                   "PIECE_LARGE": 8, "CLOVE": 30, "PACKET": 4, "SLICE": 20, "INCH": 12}
QUICK_STEP = re.compile(r"\b(fry|saut[eé]|temper|tadka|bhun|toast|crackle|splutter)\w*", re.I)
MAX_QUICK_MIN = 90
MAX_SERVINGS_UNASKED = 50


def _int(v):
    """Models send 4.0 or "4" for 4."""
    if isinstance(v, bool) or v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return int(f) if f == int(f) else None


def _num(v):
    if isinstance(v, bool) or v is None:
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def slug(text: str) -> str:
    return re.sub(r"[^\w]+", "-", (text or "").strip().lower()).strip("-")[:60] or "item"


def _text(v) -> str:
    """A model sometimes runs on into its own JSON ('Onion raita"} {otherGaps:['): keep what comes before it."""
    return re.split(r"[\"',\s]*[{}]", str(v or ""), maxsplit=1)[0].strip()


# ───────────── format ─────────────

def validate(draft: dict) -> tuple[dict, list[str]]:
    """→ (the draft in the fixed format, problems the agent should correct). Unusable values are emptied, never
    guessed, so they come back as gaps."""
    d = copy.deepcopy(draft) if isinstance(draft, dict) else {}
    problems: list[str] = []
    for n in ("servings", "prepTimeMin", "cookTimeMin"):
        if d.get(n) is not None and _int(d[n]) is None:
            problems.append(f"{n} must be a whole number; got {d[n]!r}.")
        d[n] = _int(d.get(n))
    if d["servings"] is not None and not 1 <= d["servings"] <= 100:
        problems.append("servings must be between 1 and 100.")
    for n in ("prepTimeMin", "cookTimeMin"):
        if d[n] is not None and not 0 <= d[n] <= 24 * 60:
            problems.append(f"{n} must be between 0 and 1440 minutes.")
            d[n] = None
    lines = []
    for n, i in enumerate(d.get("ingredients") or [], 1):
        if not isinstance(i, dict) or not (i.get("raw") or i.get("name")):
            problems.append(f"ingredient {n} needs raw and name.")
            continue
        i["raw"] = _text(i.get("raw") or i["name"])
        i["name"] = _text(i.get("name") or i["raw"])
        if i.get("unit") == "TO_TASTE":
            i["quantity"] = None
        if i.get("unit") is not None and i["unit"] not in UNITS:
            problems.append(f"ingredient {n} ({i['name']}): unit {i['unit']!r} isn't allowed. Use one of: "
                            f"{', '.join(UNITS)}.")
        q = _num(i.get("quantity"))
        if i.get("quantity") is not None and (q is None or not 0 < q < 100000):
            problems.append(f"ingredient {n} ({i['name']}): quantity must be a number above 0, or null.")
        i["quantity"] = q
        lines.append(i)
    d["ingredients"] = lines
    steps = []
    for n, s in enumerate(d.get("steps") or [], 1):
        if not isinstance(s, dict) or not (s.get("text") or "").strip():
            problems.append(f"step {n} needs text.")
            continue
        s["text"] = _text(s["text"])
        s["durationMin"] = _int(s.get("durationMin"))
        if s.get("resource") not in RESOURCES:
            s["resource"] = "NONE"
        s["handsOn"] = bool(s.get("handsOn", True))
        steps.append(s)
    d["steps"] = steps
    others = [o for o in d.get("otherGaps") or [] if isinstance(o, dict) and (o.get("what") or "").strip()]
    title = _text(d.get("title"))
    d = drafts.clean({**d, "isRecipe": False, "missingFields": []})  # same limits as the classic importer
    for k in ("isRecipe", "reason", "missingFields"):
        d.pop(k, None)
    d["title"], d["otherGaps"] = title or None, others
    return d, problems


# ───────────── gaps ─────────────

def amount_ids(draft: dict) -> list[str]:
    """One id per ingredient line, in order. A second "oil" (dough, then frying) becomes amount:oil-2."""
    seen: dict[str, int] = {}
    out = []
    for i in draft.get("ingredients") or []:
        s = slug(i.get("name") or i.get("raw"))
        seen[s] = seen.get(s, 0) + 1
        out.append(f"amount:{s}" if seen[s] == 1 else f"amount:{s}-{seen[s]}")
    return out


def is_staple(line: dict) -> bool:
    name = f"{line.get('name') or ''} {line.get('canonicalName') or ''}"
    return bool(STAPLES.search(name)) and not SPICE_FORM.search(name)


def needs_amount(line: dict) -> bool:
    unit, qty = line.get("unit"), line.get("quantity")
    if qty is not None:
        # A bare number is complete for things you count ("2 onions"); the unit is optional.
        return False
    if line.get("optional"):
        return False
    small = SMALL_USE.search(f"{line.get('raw') or ''} {line.get('amountNotNeeded') or ''}")
    if is_staple(line):
        return not small
    return not (unit in SELF_COUNTING or line.get("amountNotNeeded") or small)


def _too_much(line: dict, servings: int | None) -> str | None:
    q, unit = line.get("quantity"), line.get("unit")
    if q is None:
        return None
    people = servings or 8  # unknown: only flag what is absurd for a big family
    if unit in GRAMS and q * GRAMS[unit] > MAX_GRAMS_PER_SERVING * people:
        small = "g" if unit in ("G", "KG") else "ml"
        hint = f" Perhaps {q:g} {small}?" if unit in ("KG", "L") else ""
        return f"{q:g} {unit} of {line['name']} is far too much for {servings or 'a few'} people.{hint}"
    if unit in MAX_PER_SERVING and q > MAX_PER_SERVING[unit] * people:
        return f"{q:g} {unit} of {line['name']} is far too much for {servings or 'a few'} people."
    return None


def checks(draft: dict) -> dict[str, tuple[str, str, object]]:
    """Values that can't be right → {id: (label, why, the value)}."""
    out: dict[str, tuple[str, str, object]] = {}
    sv = draft.get("servings")
    if sv and sv > MAX_SERVINGS_UNASKED:
        out["check:servings"] = ("Servings", f"{sv} servings is unusual for a home recipe.", sv)
    for gid, line in zip(amount_ids(draft), draft.get("ingredients") or []):
        why = _too_much(line, sv)
        if why:
            out[f"check:{gid}"] = (f"Amount of {line['name']}", why, [line["quantity"], line.get("unit")])
    for n, s in enumerate(draft.get("steps") or [], 1):
        dm = s.get("durationMin")
        if dm and dm > MAX_QUICK_MIN and QUICK_STEP.search(s["text"]) and len(s["text"]) < 160:
            out[f"check:step-{n}"] = (f"Time for step {n}", f"{dm} minutes is very long for: {s['text'][:80]}", dm)
    return out


SERVINGS_GAP = re.compile(r"^\W*(number of |no\.? of |how many )?(servings?|serves|people|portions?)\b", re.I)


def gaps(draft: dict | None, *, settled: set[str] | None = None, confirmed: dict | None = None) -> list[dict]:
    """Everything still open, most basic first: [{id, label, why, canSkip}]."""
    settled, confirmed = settled or set(), confirmed or {}
    d = draft or {}
    out: list[dict] = []

    def add(gid: str, label: str, why: str) -> None:
        if gid not in settled or gid in HARD:
            out.append({"id": gid, "label": label, "why": why, "canSkip": gid not in HARD})

    if not (d.get("title") or "").strip():
        add("title", "Name of the dish", "The recipe needs a name.")
    if not d.get("ingredients"):
        add("ingredients", "Ingredients", "No ingredients yet.")
    if not d.get("steps"):
        add("steps", "Steps", "No cooking steps yet.")
    if not d.get("servings"):
        add("servings", "How many it serves", "Nutrition per serving depends on it.")
    for gid, line in zip(amount_ids(d), d.get("ingredients") or []):
        if needs_amount(line):
            add(gid, f"Amount of {line['name']}", "This line has no amount.")
    for o in d.get("otherGaps") or []:
        if SERVINGS_GAP.search(o["what"]):  # counted above, and settled by the servings field
            continue
        add(f"other:{slug(o['what'])}", o["what"].strip()[:80], (o.get("why") or "").strip()[:160])
    for gid, (label, why, value) in checks(d).items():
        if confirmed.get(gid) != value:
            add(gid, label, why)
    return out
