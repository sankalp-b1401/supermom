"""Rule-based ingredient line parser: "1½ cups toor dal, washed" → quantity, unit, name, preparation.

Mirrors the app's parseIngredient (src/lib/recipes.ts) and adds what home recipes need: ranges ("2-3"),
word numbers ("half", "two"), Indian measures (katori, glass, mutthi) and size words. Anything it can't read
cleanly is left for the AI normaliser.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

UNICODE_FRACTIONS = {"½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125}
WORD_NUMBERS = {
    "a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
    "nine": 9, "ten": 10, "twelve": 12, "half": 0.5, "quarter": 0.25, "dozen": 12, "few": 3, "couple": 2,
    # Hindi
    "ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5, "chhe": 6, "saat": 7,
    "aath": 8, "aadha": 0.5, "adha": 0.5, "aadhi": 0.5, "adhi": 0.5, "dedh": 1.5, "dhai": 2.5, "dhaai": 2.5,
    "sawa": 1.25, "paav": 0.25, "pav": 0.25,
}

# Unit words → Unit enum (plus KATORI/GLASS/BOWL, which only live in householdMeasures). Longest first.
UNIT_WORDS: list[tuple[str, str]] = [
    (r"tablespoons?|tbsps?|tbls?|tbs|table ?spoons?|bada chammach", "TBSP"),
    (r"teaspoons?|tsps?|tea ?spoons?|chhota chammach|chammach", "TSP"),
    (r"cups?|c\.", "CUP"),
    (r"kilograms?|kgs?|kilos?", "KG"),
    (r"grams?|gms?|grms?|gm|g", "G"),
    (r"millilit(?:er|re)s?|mls?|ml", "ML"),
    (r"lit(?:er|re)s?|ltrs?|l", "L"),
    (r"pinch(?:es)?|chutki", "PINCH"),
    (r"handfuls?|mutthi|muthi|fistfuls?", "HANDFUL"),
    (r"bunch(?:es)?|gaddi|judi", "BUNCH"),
    (r"cloves?|pods?", "CLOVE"),
    (r"inch(?:es)?|\"|in\.", "INCH"),
    (r"slices?", "SLICE"),
    (r"packets?|packs?|sachets?|tins?|cans?", "PACKET"),
    (r"sprigs?|stalks?|sticks?", "SPRIG"),
    (r"katoris?|katori|small bowls?", "KATORI"),
    (r"bowls?", "BOWL"),
    (r"glass(?:es)?", "GLASS"),
    (r"pieces?|pcs?|nos?\.?|numbers?|whole", "PIECE"),
]
SIZE_WORDS = {"small": "PIECE_SMALL", "medium": "PIECE_MEDIUM", "large": "PIECE_LARGE", "big": "PIECE_LARGE",
              "medium-sized": "PIECE_MEDIUM", "medium sized": "PIECE_MEDIUM", "chhota": "PIECE_SMALL",
              "bada": "PIECE_LARGE"}
TO_TASTE = re.compile(r"\b(to taste|as needed|as required|as per taste|according to taste|for garnish(?:ing)?|"
                      r"for frying|for deep frying|for shallow frying|for greasing)\b", re.I)
FRYING = re.compile(r"\bfor (deep |shallow )?frying\b|\bdeep fry|\bfrying\b", re.I)

# Words that describe a cut or state, not a different food. Removed before looking a name up.
DESCRIPTORS = {
    "fresh", "freshly", "chopped", "finely", "roughly", "coarsely", "thinly", "sliced", "diced", "cubed", "minced",
    "grated", "crushed", "pounded", "peeled", "washed", "rinsed", "soaked", "cleaned", "deseeded", "slit", "halved",
    "quartered", "julienned", "shredded", "torn", "trimmed", "packed", "heaped", "level", "leveled", "levelled",
    "heaping", "about", "approx", "approximately", "around", "some", "more", "extra", "optional", "organic",
    "homemade", "store", "bought", "good", "quality", "ripe", "small", "medium", "large", "big", "sized", "of",
    "the", "and", "or", "to", "taste", "for", "garnish", "garnishing", "roasted", "dry", "raw", "whole",
    "boneless", "skinless", "tender", "young", "baby", "cold", "warm", "hot", "lukewarm", "room", "temperature",
    "melted", "softened", "beaten", "whisked", "frozen", "thawed", "boiled", "cooked", "steamed", "mashed",
    "pureed", "blanched", "toasted", "dried", "refined", "cubes", "cube", "chunks", "strands", "florets",
    "rings", "wedges", "pieces", "piece", "slices", "bits", "nos", "thick", "thin", "fine", "coarse",
}
# Descriptors that DO name a different food when they lead (kept for the exact-name try first).
KEEP_LEADING = {"dried", "boiled", "cooked", "frozen", "roasted", "raw", "whole", "dry", "refined"}


@dataclass
class ParsedLine:
    raw: str
    quantity: float | None = None
    unit: str | None = None
    name: str = ""
    preparation: str | None = None
    to_taste: bool = False
    frying: bool = False
    optional: bool = False
    clean: bool = True  # False when the rules had to guess (ranges, odd words); the AI may do better
    notes: list[str] = field(default_factory=list)


def _read_number(s: str) -> tuple[float, str, bool] | None:
    """Reads a leading amount. Returns (value, rest, is_range)."""
    s = s.strip()
    num = r"(\d+(?:\.\d+)?)"
    frac = r"(\d+)\s*/\s*(\d+)"
    uni = "[" + "".join(UNICODE_FRACTIONS) + "]"

    def single(t: str) -> tuple[float, str] | None:
        m = re.match(rf"{num}\s*{uni}", t)  # 1½
        if m:
            return float(m.group(1)) + UNICODE_FRACTIONS[t[m.end() - 1]], t[m.end():]
        m = re.match(rf"(\d+)\s+{frac}", t)  # 1 1/2
        if m:
            return int(m.group(1)) + int(m.group(2)) / int(m.group(3)), t[m.end():]
        m = re.match(frac, t)  # 1/2
        if m and int(m.group(2)):
            return int(m.group(1)) / int(m.group(2)), t[m.end():]
        m = re.match(uni, t)  # ½
        if m:
            return UNICODE_FRACTIONS[m.group(0)], t[m.end():]
        m = re.match(num, t)
        if m:
            return float(m.group(1)), t[m.end():]
        m = re.match(r"([a-z]+)\b", t, re.I)
        if m and m.group(1).lower() in WORD_NUMBERS:
            rest = t[m.end():]
            v = float(WORD_NUMBERS[m.group(1).lower()])
            if m.group(1).lower() in ("half", "quarter"):  # "half a cup", "half cup"
                rest = re.sub(r"^\s*(?:of\s+)?an?\s+", " ", rest, flags=re.I)
            if m.group(1).lower() in ("few", "couple"):
                rest = re.sub(r"^\s*of\s+", " ", rest, flags=re.I)
            return v, rest
        return None

    first = single(s)
    if not first:
        return None
    v1, rest = first
    m = re.match(r"\s*(?:-|–|to|or)\s*", rest)
    if m:
        second = single(rest[m.end():])
        if second and second[0] >= v1:
            return (v1 + second[0]) / 2, second[1], True
    return v1, rest, False


def parse_line(raw: str) -> ParsedLine:
    text = re.sub(r"\s+", " ", raw.strip().lstrip("-•*·").strip())
    line = ParsedLine(raw=raw.strip())
    if re.search(r"\(optional\)|\boptional\b", text, re.I):
        line.optional = True
        text = re.sub(r",?\s*\(?optional\)?", "", text, flags=re.I).strip()
    line.frying = bool(FRYING.search(text))
    if TO_TASTE.search(text):
        line.to_taste = True
        text = TO_TASTE.sub("", text).strip(" ,")
    # Parenthetical notes: "1 cup (200 g) toor dal" → prefer the grams inside.
    paren_grams = re.search(r"\((\d+(?:\.\d+)?)\s*(g|gm|grams?|ml)\)", text, re.I)
    text_no_paren = re.sub(r"\([^)]*\)", " ", text)
    text_no_paren = re.sub(r"\s+", " ", text_no_paren).strip()

    rest = text_no_paren
    num = _read_number(rest)
    if not num:
        # Amount written after the name: "kasoori methi 1 tsp", "Paneer - 200 g", "Ghee: 2 tbsp".
        words = "|".join(sorted(WORD_NUMBERS, key=len, reverse=True))
        m = re.match(rf"^(?P<name>[^\d½¼¾⅓⅔⅛]+?)\s*[-–:=]?\s*(?P<amt>(?:[\d½¼¾⅓⅔⅛]|(?:{words})\s+\w).*)$", rest, re.I)
        if m and _read_number(m.group("amt")):
            rest = f"{m.group('amt')} {m.group('name').strip(' ,')}"
            num = _read_number(rest)
            line.notes.append("amount after name")
    if num:
        line.quantity, rest, is_range = round(num[0], 4), num[1].strip(), num[2]
        if is_range:
            line.notes.append("range averaged")
        # "2 x 200 g", "2 (200g)" style multipliers are rare; leave to AI
        rest = re.sub(r"^\s*x\s*", "", rest)
        for size, unit in sorted(SIZE_WORDS.items(), key=lambda kv: -len(kv[0])):
            if re.match(rf"{size}\b", rest, re.I):
                line.unit = unit
                rest = rest[len(size):].strip()
                break
        for pattern, unit in UNIT_WORDS:
            m = re.match(rf"(?:{pattern})(?=\s|$|[.,])\.?\s*", rest, re.I)
            if m:
                if line.unit and unit != "PIECE":
                    line.unit = unit  # "1 large cup" → CUP
                elif not line.unit:
                    line.unit = unit
                rest = rest[m.end():]
                break
        rest = re.sub(r"^of\s+", "", rest.strip(), flags=re.I)
        if not line.unit:
            line.unit = "PIECE"
    elif line.to_taste:
        line.unit = "TO_TASTE"
    else:
        line.clean = False  # no amount: "salt", "oil for tempering", "coriander leaves"
    if paren_grams:
        g = float(paren_grams.group(1))
        line.quantity, line.unit = g, ("ML" if paren_grams.group(2).lower() == "ml" else "G")
        line.notes.append("used weight in brackets")

    if "," in rest:
        name, prep = rest.split(",", 1)
        line.name, line.preparation = name.strip(), (prep.strip() or None)
    else:
        line.name = rest.strip()
    line.name = re.sub(r"\s+", " ", line.name.strip(" .,;:-")).strip()
    if not line.name:
        line.clean = False
    return line


def singular(word: str) -> str:
    w = word
    if re.search(r"(toes|oes)$", w):
        return w[:-2]
    if re.search(r"llies$", w):
        return w[:-2]
    if re.search(r"ies$", w):
        return w[:-3] + "y"
    if re.search(r"(ches|shes|sses|xes)$", w):
        return w[:-2]
    if re.search(r"[^su]s$", w):
        return w[:-1]
    return w


def name_keys(name: str) -> list[str]:
    """Lookup keys for a name, most specific first: as written, without cut words, singular forms."""
    base = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", name.lower())).strip()
    keys = [base]
    words = base.split()
    kept = [w for i, w in enumerate(words) if w not in DESCRIPTORS or (i == 0 and w in KEEP_LEADING and len(words) > 1)]
    stripped = [w for w in words if w not in DESCRIPTORS]
    for ws in (kept, stripped):
        k = " ".join(ws)
        if k:
            keys.append(k)
            keys.append(" ".join(singular(w) for w in ws))
            keys.append(" ".join([*ws[:-1], singular(ws[-1])]))
    seen: list[str] = []
    for k in keys:
        if k and k not in seen:
            seen.append(k)
    return seen
