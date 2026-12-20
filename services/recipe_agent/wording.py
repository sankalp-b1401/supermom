"""How a draft is worded, whatever the AI wrote: numbers and units in their standard form, step times read from the
step's own words, and the language the recipe is written in (the one it came in). Plain code, no AI.
"""

from __future__ import annotations

import re
from functools import lru_cache

from services.nutrition.parse import UNICODE_FRACTIONS, WORD_NUMBERS, parse_line

# ───────────── fractions ─────────────

CHARS = {(1, 2): "½", (1, 4): "¼", (3, 4): "¾", (1, 3): "⅓", (2, 3): "⅔", (1, 8): "⅛"}
UNI = "".join(UNICODE_FRACTIONS)
_FRACTION = re.compile(r"(?<![\d/.])(?:(\d{1,2})[ -]+)?(\d{1,2})\s?/\s?(\d)(?![\d/])")


def fractions(text: str) -> str:
    """"1 1/2 cups" → "1½ cups". "11/4" in a recipe is 1¼ with its space lost, never eleven quarters."""
    def swap(m: re.Match) -> str:
        whole, top, bottom = m.group(1), m.group(2), int(m.group(3))
        ch = CHARS.get((int(top), bottom))
        if not ch and not whole and len(top) == 2:
            whole, ch = top[0], CHARS.get((int(top[1]), bottom))
        return f"{whole or ''}{ch}" if ch else m.group(0)

    return re.sub(rf"(\d)\s+([{UNI}])", r"\1\2", _FRACTION.sub(swap, (text or "").replace("⁄", "/")))


# ───────────── standard words ─────────────
# A recipe keeps the language it came in. The only words that change are the ones below, because the standard form is
# clearer to every cook: numbers, spoons, metric weights and volumes, cups, pinches, clock times and temperatures.
# Everything else stays: katori, glass, mutthi, seeti, dheemi aanch, swaad anusaar, and every ingredient's name.

_SPOON = r"(?:cha+m+a?ch(?:e|i)?|चम्मच|spoon(?:ful)?s?\b)"  # "spoon" too: the AI may translate "bada chammach"
_BIG = r"(?:ba+d[aeiy]+|big|large|बड़[ाेी]|बड़[ाेी])"
_SMALL = r"(?:chh?ot[aeiy]+|small|little|छोट[ाेी]|chai (?:ka|ke|wala|wale))"

NUMBERS = {**{w: v for w, v in WORD_NUMBERS.items() if w not in ("a", "an", "few", "couple", "dozen", "pav")},
           "aadhe": 0.5, "adhe": 0.5, "pauna": 0.75, "paune": 0.75, "dedhh": 1.5, "dhaayi": 2.5, "cheh": 6, "chhah": 6,
           "nau": 9, "das": 10, "dus": 10, "gyarah": 11, "eleven": 11, "barah": 12, "pandrah": 15, "fifteen": 15,
           "bees": 20, "twenty": 20, "pachees": 25, "pachchees": 25, "tees": 30, "thirty": 30, "chalis": 40, "chaalis": 40,
           "chalees": 40, "forty": 40, "paintalis": 45, "pachas": 50, "pachaas": 50, "fifty": 50, "sixty": 60, "seventy": 70,
           "pachattar": 75, "assi": 80, "eighty": 80, "ninety": 90}
_TIMES = {"sau": 100, "so": 100, "sao": 100, "hundred": 100, "hazaar": 1000, "hazar": 1000, "thousand": 1000}
_PLUS = {"sadhe": 0.5, "saadhe": 0.5, "sava": 0.25, "sawa": 0.25, "paune": -0.25}
_W = "|".join(sorted(NUMBERS, key=len, reverse=True))
_DIGITS = rf"(?:\d+(?:\.\d+)?[{UNI}]?|[{UNI}])"
_ONE = (rf"(?:(?:\b(?:{'|'.join(_PLUS)})\s+)?(?:{_DIGITS}|\b(?:{_W})\b)(?:\s+(?:{'|'.join(_TIMES)})\b"
        rf"(?:\s+(?:and\s+)?(?:{_W})\b)?|[\s-](?:one|two|three|four|five|six|seven|eight|nine)\b)?|\b(?:sau|hazaar)\b)")
_AMOUNT = rf"(?:(?P<low>{_ONE})(?P<to>\s*(?:-|–|to|se|or|ya)\s*|\s+))?(?P<n>{_ONE})(?:\s+an?)?"


_DEVANAGARI_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
_ANY_NUMBER = re.compile(_ONE, re.I)


def number(text: str) -> float | None:
    """"paanch sau" → 500, "dhai sau" → 250, "sadhe teen" → 3.5, "twenty five" → 25."""
    words = [w for w in re.split(r"[\s-]+", text.lower().strip()) if w != "and"]
    total, last = 0.0, None
    plus = _PLUS[words.pop(0)] if len(words) > 1 and words[0] in _PLUS and words[1] not in _TIMES else 0
    for w in words:
        if w in _TIMES:
            total, last = (total or 1) * _TIMES[w], None
            continue
        if w in NUMBERS:
            v = NUMBERS[w]
        elif re.fullmatch(_DIGITS, w):
            v = float(w[:-1] or 0) + UNICODE_FRACTIONS[w[-1]] if w[-1] in UNICODE_FRACTIONS else float(w)
        else:
            return None
        if last is not None and not (last >= 20 and v < 10):  # "do teen" is a range, not a sum
            return None
        total, last = total + v, v
    return total + plus if total else None


def _metric(big: str, small: str):
    def unit(v: float, word: str, alone: bool) -> tuple[float, str]:
        return (round(v * 1000), small) if v < 1 and alone else (v, big)
    return unit


def _fixed(name: str):
    return lambda v, word, alone: (v, name)


def _hours(v: float, word: str, alone: bool) -> tuple[float, str]:
    if v < 1 and alone:
        return round(v * 60), "minute" if word.lower().startswith(("g", "घ")) else "minutes"
    return v, "hour" if v <= 1 else "hours"


_KEEP = (r"katoris?|kator[ae]|glass(?:es)?|cups?|minutes?|mins?|seconds?|secs?|whistles?|seet[iy](?:yan|yaan)?|sitt?i|inch(?:es)?|"
         r"mutthi|muthi|handfuls?|logo?n?|people|persons?|servings?|baar|times|din|days?")
_STANDARD = [(re.compile(rf"{_AMOUNT}\s*(?P<u>{pattern})(?:\s+of\b)?", re.I), unit) for pattern, unit in (
    (rf"{_BIG}\s*{_SPOON}|table ?spoons?\b|tbsps\b", _fixed("tbsp")),
    (rf"(?:{_SMALL}\s*)?{_SPOON}|tea ?spoons?\b|tsps\b", _fixed("tsp")),
    (r"chutk[iy]\b|चुटकी", _fixed("pinch")),
    (r"(?:kilo(?:gram|graam)?s?|kgs?)\b|किलो", _metric("kg", "g")),
    (r"(?:gra+ms?|gms?|grms?)\b|ग्राम", _fixed("g")),
    (r"(?:millilit(?:er|re)s?|mls)\b", _fixed("ml")),
    (r"(?:lit(?:er|re)s?|ltrs?|leetar)\b|लीटर", _metric("L", "ml")),
    (r"(?:pyaa?l[aeiy]|kap)\b", lambda v, word, alone: (v, "cup" if v <= 1 else "cups")),
    (r"(?:ghant[aeo]n?)\b|घंट[ाे]", _hours),
    (r"(?:hours?|hrs?)\b", lambda v, word, alone: _hours(v, word, alone) if v < 1 and alone else (v, word)),
    (rf"(?:{_KEEP})\b", lambda v, word, alone: (v, word)),
)]
_DEGREES = re.compile(rf"(?P<n>{_ONE})\s*(?:degrees?|deg|°)(?:\s*(?P<s>celsius|centigrade|fahrenheit|[cf]\b))?", re.I)
# "Daal do katori mein" is "pour it into the katori", not two katoris.
_VERB = re.compile(r"\b(da+l|rakh|kar|chhod|chod|bana|mila|de|nikaa?l|laga|hata|pakne|hone|rehne|dhak|band|kaat|pees|bhoon|bhun|"
                   r"ghol|chala|ubaa?l|tod|dho|phent|garam|thanda)\s+$", re.I)


def units(text: str) -> str:
    """Amounts in their standard form: "paanch sau gram paneer" → "500 g paneer", "2 bade chammach ghee" → "2 tbsp ghee".
    Only where a number stands before the unit: "chammach se chalao" (stir with a spoon) stays."""
    for pattern, unit in _STANDARD:
        def swap(m: re.Match, unit=unit) -> str:
            before, low, n = m.string[:m.start()], m.group("low"), m.group("n")
            lead = ""
            gap = low and not m.group("to").strip()  # "do teen cup" is a range; "1 2 cups" and "do ek cup" aren't
            if low and (number(low) is None or low.lower() == "do" and _VERB.search(before)
                        or gap and not number(f"{low} {n}") and (re.search(r"\d", low) or number(low) >= (number(n) or 0))):
                lead, low = f"{low}{m.group('to')}", None
            if low is None and n.lower() == "do" and _VERB.search(before + lead):
                return m.group(0)
            v = number(n)
            if low and gap and number(f"{low} {n}"):  # "paanch sau", "twenty five": one number
                v, low = number(f"{low} {n}"), None
            if v is None:
                return m.group(0)
            q, name = unit(v, m.group("u"), low is None)
            first = ""
            if low:
                first = f"{fraction_text(number(low))}{m.group('to') if m.group('to').strip() else '–'}"
            return f"{lead}{first}{fraction_text(q)} {name}"

        text = pattern.sub(swap, text)

    def heat(m: re.Match) -> str:
        v, scale = number(m.group("n")), (m.group("s") or "")[:1].upper()
        scale = "" if v is None else scale or ("C" if 100 <= v <= 250 else "F" if v >= 300 else "")
        return f"{fraction_text(v)}°{'F' if scale == 'F' else 'C'}" if scale else m.group(0)

    return _DEGREES.sub(heat, text)


def leading_number(raw: str) -> str:
    """An ingredient line starts with its amount: "do pyaaz" → "2 pyaaz", "aadha nimbu" → "½ nimbu"."""
    m = re.match(rf"(?:({_ONE})(\s*(?:-|–|to|se|or|ya)\s*))?({_ONE})(?=\s+[^\W\d_])", raw, re.I)
    v = number(m.group(3)) if m else None
    if not v:
        return raw
    low = number(m.group(1)) if m.group(1) else None
    return (f"{fraction_text(low)}{m.group(2)}" if low else "") + fraction_text(v) + raw[m.end():]


def fraction_text(q: float) -> str:
    """1.5 → "1½"; 0.333 → "⅓"."""
    whole, part = int(q), q - int(q)
    for ch, v in UNICODE_FRACTIONS.items():
        if abs(part - v) < 0.01:
            return f"{whole or ''}{ch}"
    return f"{round(q, 2):g}"


def tidy(text: str) -> str:
    return units(fractions((text or "").translate(_DEVANAGARI_DIGITS)))


@lru_cache(maxsize=256)
def numbers(text: str) -> frozenset[float]:
    """Every number a text gives, in digits or words: "dhai sau gram, 5-7 minute" → 250, 5, 7."""
    out = {v for t in (tidy(text), text or "") for m in _ANY_NUMBER.finditer(t) if (v := number(m.group(0)))}
    low = (text or "").lower()
    out |= {v for word, v in (("couple", 2), ("few", 3), ("dozen", 12), ("darjan", 12)) if word in low}
    if re.search(r"\bpaa?v\b|पाव", low):
        out |= {250 * v for v in (1, *out)}
    return frozenset(out)


def from_source(v: float, given: set[float]) -> bool:
    """Whether a number is one of those given, also in the next unit (1½ hours and 90 minutes, ½ kg and 500 g)."""
    return v == 1 or any(abs(v - g * k) <= 0.01 * v for g in given for k in (1, 60, 1 / 60, 1000, 1 / 1000))


def amount_in(raw: str) -> tuple[float | None, str | None, bool]:
    """The amount a line states → (quantity, unit, exact). Not exact: a range, or a weight in brackets."""
    p = parse_line(raw)
    return p.quantity, p.unit, not p.notes


# ───────────── step times ─────────────

_N = rf"(\d+(?:\.\d+)?[{UNI}]?|[{UNI}]|\b(?:half an?|{_W})\b)"
_TIME = re.compile(rf"{_N}(?:\s*(?:-|–|to|or|se)\s*{_N})?[\s-]*(?:more |aur )?"
                   r"(seconds?|secs?|minutes?|mins?|hours?|hrs?|ghant[ae]|सेकंड|मिनट|घंट[ाे])\b", re.I)


def _number(s: str) -> float:
    s = s.lower()
    if s.startswith("half a"):
        return 0.5
    if s in NUMBERS:
        return float(NUMBERS[s])
    return float(s[:-1] or 0) + UNICODE_FRACTIONS[s[-1]] if s[-1] in UNICODE_FRACTIONS else float(s)


def step_minutes(text: str, given: float | None) -> float | None:
    """How long a step takes, only as far as its own words say: "30 seconds" → 0.5. None if they don't.
    `given` (the AI's number) is used when the step has several times or a range and it fits them."""
    low = high = 0.0
    for m in _TIME.finditer(text or ""):
        unit = m.group(3).lower()
        per = 1 / 60 if unit[0] in "sस" else 60 if unit[0] in "hgघ" else 1
        a, b = _number(m.group(1)) * per, _number(m.group(2) or m.group(1)) * per
        low, high = (min(low, a) if low else a), high + max(a, b)
    if not high:
        return None
    if given is not None and low <= given <= high:
        return given
    return round(high, 2)


# ───────────── language ─────────────

_HINDI = re.compile(r"[ऀ-ॿ]")
# Everyday Hindi words in Latin script; food names are left out, because English recipes use them too.
_HINGLISH = re.compile(
    r"\b(aur|mein|main|ka|ki|ke|ko|se|hai|hain|par|pe|karo|karen|karein|kare|karna|kar|lo|le|lein|do|den|dein|daalo|dalo|"
    r"daal|dalen|daalein|daalna|pakao|pakaye|pakayein|chalao|chalate|bhuno|bhunen|phir|thoda|thodi|garam|dheemi|aanch|tak|"
    r"raho|rakho|rakhna|milao|milaye|kaato|kaat|liye|logon|log|kitna|kitne|kya|nahi|nahin|bhi|wala|wali|mujhe|mera|meri|"
    r"hum|aaj|kal|khana|banao|banana hai|chahiye|batao|kuch|achha|accha)\b", re.I)


def is_hinglish(text: str, share: float = 0.15) -> bool:
    """Hindi, in either script, rather than English with a few Hindi food words."""
    words = re.findall(r"[^\W\d_]+", text or "")
    if not words:
        return False
    hindi = sum(bool(_HINDI.search(w)) for w in words)
    return (hindi + len(_HINGLISH.findall(text))) / len(words) >= share


HINDI = {"hindi", "hinglish", "urdu", "hindustani"}


_ALSO_ENGLISH = {"do", "main", "log", "den", "hum", "par", "pe", "kal", "lo", "kar"}


def in_english(text: str) -> bool:
    """Whether a message to the cook is in English. Hindi food words are fine: "Which masale do you use?"."""
    words = re.findall(r"[^\W\d_]+", text or "")
    hindi = [w for w in _HINGLISH.findall(text or "") if w.lower() not in _ALSO_ENGLISH]
    return not in_devanagari(text) and len(hindi) < max(1, 0.15 * len(words))


def in_devanagari(text: str) -> bool:
    words = re.findall(r"[ऀ-ॿ]+|[^\W\d_]+", text or "")
    return bool(words) and sum(bool(_HINDI.search(w)) for w in words) * 2 > len(words)


def language(words: str, named: str | None = None) -> str:
    """The language to write the recipe in: the one it came in. `words` are the cook's or the source's own. Hindi written in
    its own script is Hindi; in Latin script it is Hinglish, and so is what is spoken (see `spoken_language`). `named` is what the AI called it, used only for a language these rules don't
    know ("Marathi")."""
    if in_devanagari(words):
        return "Hindi"
    if is_hinglish(words):
        return "Hinglish"
    name = (named or "").strip().title()
    known = not name or name.lower() in HINDI or "english" in name.lower() or not re.fullmatch(r"[A-Z][a-z]{3,14}", name)
    return "English" if known else name


def script(language: str) -> str:
    return {"Hindi": "Hindi, in Devanagari script", "Hinglish": "Hinglish, in Latin script"}.get(language, language)


def spoken_language(words: str, named: str | None = None) -> str:
    """Speech has no script, so spoken Hindi is written the way people text it."""
    said = language(words, named)
    return "Hinglish" if said == "Hindi" else said


def slipped(text: str, wanted: str) -> bool:
    """Whether steps were written in the other language. Too short to tell, or a language we can't check: no."""
    if wanted not in ("Hinglish", "English", "Hindi") or len(re.findall(r"[ऀ-ॿ]+|[^\W\d_]+", text)) < 6:
        return False
    if wanted == "Hindi" or in_devanagari(text):
        return in_devanagari(text) is not (wanted == "Hindi")
    return is_hinglish(text, 0.08 if wanted == "Hinglish" else 0.2) is not (wanted == "Hinglish")
