"""The harness's own checks on a draft: is it in the fixed format, what is still missing, what looks wrong.

Plain code, no AI. The agent decides what matters for this dish; these rules are the safety net under it:
- `validate` tidies a draft and lists what doesn't fit the format, so the agent can correct it.
- `gaps` lists everything that must be settled before the draft is finished. Each gap has a stable id the tools use:
    title · ingredients · steps · servings       the basics
    amount:<ingredient>                          an ingredient line with no amount
    unclear:<words>                              a group the recipe doesn't spell out ("vegetables"), or a name that
                                                 can't be made out: the cook may say what it is, or leave it as it is
    other:<slug>                                 something the agent itself found missing (an oven temperature…)
    check:<what>                                 a value that can't be right ("500 kg bhindi") until confirmed
A gap is settled when the value is filled in, the cook says to leave it blank, or (for a check) the cook confirms it.
"""

from __future__ import annotations

import copy
import difflib
import re

from services.importer import draft as drafts
from services.importer.draft import RESOURCES, UNITS
from services.recipe_agent import wording

HARD = {"title", "ingredients", "steps"}  # can't be left blank: without them it isn't a recipe
# One pinch / handful / bunch is a fine amount without a number.
SELF_COUNTING = {"TO_TASTE", "PINCH", "HANDFUL", "BUNCH"}

# Ingredients whose amount changes the dish or its nutrition. The agent can't wave these away as "not needed" unless
# its reason is one of the small uses below.
STAPLES = re.compile(
    r"\b(paneer|chicken|mutton|lamb|fish|prawns?|shrimps?|eggs?|anda|tofu|soya|rice|chawal|poha|rava|sooji|suji|semolina|"
    r"flour|atta|maida|besan|dal|daal|lentils?|rajma|chole|chana|chickpeas?|beans|potato(?:es)?|aloo|sugar|cheeni|"
    r"jaggery|gud|oil|tel|ghee|butter|makhan|cream|malai|milk|doodh|curd|dahi|yogh?urt|cheese|khoya|mawa|pasta|noodles|"
    r"oats|nuts|cashews?|kaju|almonds?|badam|peanuts?|moongfali|"
    r"tomato(?:es)?|tamatar|onions?|pyaa?z|cauliflower|gobh?i|spinach|palak|okra|bhindi|brinjal|baingan|eggplant|peas|"
    r"matar|carrots?|gajar|mushrooms?|capsicum|shimla mirch)\b", re.I)
SMALL_USE = re.compile(r"garnish|greas|sprinkl|dust|drizzl|brush|to serve|for serving|deep.?fry|to taste|optional|"
                       r"sajan|chikna|taln[ae]|parosn|swaa?d|upar se|सजा|चिकना|तलने|परोस|स्वाद|ऊपर से", re.I)
# Poured or sprinkled in by eye, and nothing to the nutrition: never worth a question.
BY_EYE = re.compile(r"^\W*(?:(?:hot|warm|cold|boiling|garam|thanda|table|sea|black|white|ground|crushed|freshly|kaa?li|"
                    r"sendha|kaa?la)\W+)*(?:water|paa?ni|salt|namak|pepper|kaa?li\W+mirch)(?:\W+powder)?\W*$", re.I)
SPICE_FORM = re.compile(r"\b(powder|leaves|seeds?|masala|essence|extract|chips?)\b", re.I)

GRAMS = {"G": 1, "ML": 1, "KG": 1000, "L": 1000}
MAX_GRAMS_PER_SERVING = 1500
MAX_PER_SERVING = {"TSP": 20, "TBSP": 15, "CUP": 6, "KATORI": 8, "PIECE": 30, "PIECE_SMALL": 30, "PIECE_MEDIUM": 12,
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


HINDI_WHY = {"garnish ke liye": "सजाने के लिए", "chikna karne ke liye": "चिकना करने के लिए", "talne ke liye": "तलने के लिए",
             "ubaalne ke liye": "उबालने के लिए", "aate ke liye": "आटे के लिए", "parosne ke liye": "परोसने के लिए",
             "belne ke liye": "बेलने के लिए", "swaad anusaar": "स्वादानुसार"}
PURPOSES = [(r"garnish|sajan", "for garnish", "garnish ke liye"), (r"greas|chikna", "for greasing", "chikna karne ke liye"),
            (r"fry|taln", "for frying", "talne ke liye"), (r"boil|ubaa?ln", "for boiling", "ubaalne ke liye"),
            (r"knead|dough|aat[ae]", "for the dough", "aate ke liye"), (r"serv|paros", "to serve", "parosne ke liye"),
            (r"dust|roll|beln", "for dusting", "belne ke liye")]
SAYS_WHY = re.compile(r"\(|taste|swaad|anusaar|needed|required|optional|garnish|sajan|greas|fry|boil|serv|dust|"
                      r"sprinkl|\bfor\b|ke liye|के लिए|स्वाद", re.I)
GARNISHING = re.compile(r"garnish|sprinkle|top with|sajao|sajaye|upar se|ऊपर|सजा", re.I)


def _why_no_amount(line: dict, steps: list[dict], language: str) -> None:
    """A line left without an amount says what it's for, so the cook can judge: "Hara dhaniya (garnish ke liye)"."""
    if line["quantity"] is not None or SAYS_WHY.search(line["raw"]):
        return
    hinglish = language in ("Hinglish", "Hindi")
    reason = str(line.get("amountNotNeeded") or "").strip().rstrip(".")
    why = next((hindi if hinglish else english for pattern, english, hindi in PURPOSES if re.search(pattern, reason, re.I)), None)
    if not why:
        words = re.findall(r"\w{4,}", f"{line['name']} {line.get('canonicalName') or ''}".lower())
        used = [s["text"].lower() for s in steps if any(w in s["text"].lower() for w in words)]
        if line.get("unit") == "TO_TASTE" or reason:
            why = (("garnish ke liye" if hinglish else "for garnish") if used and all(GARNISHING.search(t) for t in used) else
                   ("swaad anusaar" if hinglish else "to taste") if line.get("unit") == "TO_TASTE" else reason if len(reason) <= 24 else None)
    if why:
        line["raw"] += f" ({HINDI_WHY.get(why, why) if language == 'Hindi' else why})"


def _agree(n: int, line: dict, tidied: bool) -> str | None:
    """The amount in the line's words and its quantity and unit must be the same. The words are what the cook reads, so
    they win where they are clear; a different number is sent back to the agent."""
    if line.get("unit") == "TO_TASTE":
        return None
    q, unit, exact = wording.amount_in(line["raw"])
    if q is None or not exact:
        return None
    counted = unit == "PIECE" or unit not in UNITS
    if line["quantity"] is None or tidied or (not counted and unit != line.get("unit")):
        line["quantity"] = q
        if not counted:
            line["unit"] = unit
        return None
    if counted and not str(line.get("unit") or "PIECE").startswith("PIECE"):
        return None  # "1 tin (400 g)": two ways to say it
    if abs(q - line["quantity"]) > 0.03 * q:
        return (f"ingredient {n} ({line['name']}): raw says {q:g} but quantity is {line['quantity']:g}. Check the notes "
                "and make both the same.")
    return None


def unlike_source(draft: dict, amounts: list[dict]) -> list[str]:
    """Lines whose amount isn't the one written down separately when the source was read (a ½ taken for a 2)."""
    out = []
    lines = draft.get("ingredients") or []

    def words(*parts) -> set[str]:
        return {w.rstrip("s") for w in re.findall(r"[^\W\d_]{3,}", " ".join(str(p or "") for p in parts).lower())}

    for n, line in enumerate(lines, 1):
        mine = words(line.get("name"))
        seen = [a for a in amounts if mine & words(a.get("ingredient"))]
        if line.get("quantity") is None or len(seen) != 1:
            continue
        if sum(bool(mine & words(other.get("name"))) for other in lines) != 1:
            continue
        said = wording.tidy(str(seen[0].get("amount") or ""))
        q, _, exact = wording.amount_in(said)
        own, _, _ = wording.amount_in(line["raw"])
        if q and own and exact and abs(q - own) > 0.03 * q:
            out.append(f"ingredient {n} ({line['name']}): the draft has {own:g}, but the source was also read as "
                       f"“{said}”. Use look_again for this exact amount, then correct it.")
    return out


def translated(draft: dict, notes: str) -> list[str]:
    """Ingredient names swapped for English: the cook said jeera, the draft says cumin seeds."""
    words = {w for w in re.findall(r"[^\W\d_]{3,}", notes.lower())}
    said = {w[:4] for w in words}

    def respelt(name: str) -> bool:  # "oregano" for the source's "origano" is a correction, not a translation
        return any(difflib.get_close_matches(w, words, n=1, cutoff=0.8) for w in re.findall(r"[^\W\d_]{5,}", name.lower()))
    return [f"“{i['name']}” isn't what the source calls it. Use the source's own word."
            for i in draft["ingredients"] if i["name"].lower() == str(i.get("canonicalName") or "").lower()
            and not any(w[:4] in said for w in re.findall(r"[^\W\d_]{3,}", i["name"].lower())) and not respelt(i["name"])]


# ───────────── spelling ─────────────

def respell(draft: dict, words: dict[str, str]) -> None:
    """Writes the agent's corrections (wrong word → right one) everywhere the word stands in the draft."""
    if not words:
        return
    pattern = re.compile(rf"(?<!\w)(?:{'|'.join(re.escape(w) for w in sorted(words, key=len, reverse=True))})(?!\w)", re.I)

    def one(m: re.Match) -> str:
        right = words[m.group(0).lower()]
        return right[:1].upper() + right[1:] if m.group(0)[0].isupper() else right

    for item, keys in [(draft, ("title", "description")), *((i, ("raw", "name", "canonicalName", "preparation", "group"))
                       for i in draft["ingredients"]), *((s, ("text",)) for s in draft["steps"])]:
        for k in keys:
            if item.get(k):
                item[k] = pattern.sub(one, item[k])


def another_word(word: str, correct: str) -> bool:
    """Too different to be the same word spelled right: pyaaz → onion is a translation."""
    a, b = (re.sub(r"\W+", "", x.lower()) for x in (word, correct))
    return difflib.SequenceMatcher(None, a, b).ratio() < 0.6


# ───────────── words that don't say which ─────────────

GROUPS = re.compile(r"\b(?:veg(?:etable|gie)s|veggies|sab[jz]iy?(?:an|aan|on)|fruits|phal|(?:dry ?|mixed )?nuts|dry ?fruits?|mewa|"
                    r"masal(?:as|e)|spices|seasonings?|herbs|toppings?|sauces|greens)\b|सब्जियां|सब्ज़ियां|मसाले|फल\b", re.I)
ANY = {"mixed", "mix", "your", "some", "assorted", "fresh", "chopped", "favourite", "favorite", "choice", "any", "all", "other",
       "few", "apne", "apni", "kuch", "thodi", "thode"}


def _is(line: dict, words: str) -> bool:
    """Whether this line is the group itself: "mixed vegetables" for "vegetables", never "vegetable oil"."""
    name, said = (_stems(x) - ANY for x in (str(line.get("name") or ""), words))
    return bool(name) and name <= said


def _unclear(items) -> list[dict]:
    out, seen = [], set()
    for u in items if isinstance(items, list) else []:
        words, question = (_text(u.get(k)) for k in ("words", "question")) if isinstance(u, dict) else ("", "")
        if words and slug(words) not in seen:
            seen.add(slug(words))
            out.append({"words": words[:60], "question": question[:140] if question and wording.in_english(question)
                        else f"The recipe says “{words[:60]}”. Can you tell me what that is?"})
    return out


def _only_unclear(unclear: list[dict], lines: list[dict], problems: list[str]) -> list[dict]:
    """Without the ingredients that only lack an amount: "How much vanilla essence?" belongs in the form, with an estimate."""
    out = []
    for u in unclear:
        line = next((i for i in lines if _is(i, u["words"])), None)
        if line and HOW_MUCH.search(u["question"]) and not GROUPS.search(u["words"]):
            problems.append(f"“{u['words']}” isn't unclear, only its amount is missing. Its line asks for that, with your estimate.")
        else:
            out.append(u)
    return out


def vague(draft: dict) -> list[str]:
    """Group words in the draft the agent hasn't put in `unclear`. Whether they need a question is for the agent to judge:
    "add the vegetables" is clear when the list has the carrots and the beans."""
    known = set().union(*(_stems(u["words"]) for u in draft.get("unclear") or []), set())
    found: dict[str, str] = {}
    for where, text in [*((f"ingredient {n}", i["name"]) for n, i in enumerate(draft["ingredients"], 1)),
                        *((f"step {n}", s["text"]) for n, s in enumerate(draft["steps"], 1))]:
        for m in GROUPS.finditer(text):
            if not _stems(m.group(0)) & known:
                found.setdefault(m.group(0).lower(), where)
    return [f"“{word}” ({where}): if the recipe never says which ones, add it to `unclear`. If it means ingredients already on "
            "the list, it is fine." for word, where in found.items()]


HOW_MUCH = re.compile(r"\b(how (?:much|many)|what (?:amount|quantity))\b", re.I)
AMOUNT_GAP = re.compile(r"\b(amounts?|quantity|quantities|how much|kitn[aie]|matra)\b", re.I)
NOT_AMOUNT = re.compile(r"\b(time|long|minutes?|hours?|heat|flame|temperature|whistles?|seeti|servings?|people)\b", re.I)
FILLER = {"amount", "amounts", "quantity", "quantities", "how", "much", "many", "the", "used", "use", "for", "and", "exact",
          "needed", "missing", "kitna", "kitni", "kitne", "matra", "add"}


def _stems(text: str) -> set[str]:
    return {re.sub(r"(es|s)$", "", w) for w in re.findall(r"[ऀ-ॿ]{2,}|[^\W\d_]{3,}", text.lower()) if w not in FILLER}


def _real_details(others: list[dict], lines: list[dict], problems: list[str]) -> list[dict]:
    """Other gaps without the amounts among them: an ingredient's amount is asked on its own line, so "Amount of oil"
    beside an oil line would ask the cook twice."""
    known = set().union(*(_stems(f"{i['name']} {i.get('canonicalName') or ''} {i['raw']}") for i in lines), set())
    out = []
    for o in others:
        what = _stems(o["what"])
        if NOT_AMOUNT.search(o["what"]) or not (AMOUNT_GAP.search(o["what"]) or (what and what <= known)):
            out.append(o)
        elif what and not what & known:
            problems.append(f"“{o['what']}” is an ingredient's amount: add that ingredient as a line with no quantity, "
                            "not to otherGaps.")
    return out


# ───────────── names in one language ─────────────

# English name → (how Hindi sources write it, in either script; the word to use). Only foods with an everyday name in both.
HINDI_NAMES = [(re.compile(rf"\b(?:{english})\b", re.I), re.compile(rf"\b(?:{latin})\b|{script}", re.I), word)
               for english, latin, script, word in (
    ("onions?", "pyaa?[zj]", "प्याज", "pyaaz"), ("tomato(?:es)?", "tamatar", "टमाटर", "tamatar"),
    ("potato(?:es)?", "aa?loo", "आलू", "aloo"), ("peas", "mata?r|mutter", "मटर", "matar"),
    ("cottage cheese|cheese cottage", "paneer", "पनीर", "paneer"), ("ginger", "adra[kq]", "अदरक", "adrak"),
    ("garlic", "l[ae]h?s[ua]n", "लहसुन", "lehsun"), ("cumin", "jeera|zeera", "जीरा", "jeera"),
    ("turmeric", "haldi", "हल्दी", "haldi"), ("coriander|cilantro", "dhani?ya", "धनिया", "dhaniya"),
    ("green chill?i(?:es)?", "hari mirch", "हरी मिर्च", "hari mirch"),
    ("red chill?i(?:es)?", "laa?l mirch", "लाल मिर्च", "lal mirch"),
    ("black pepper(?:corns?)?", "kaa?li mirch", "काली ?मिर्च", "kali mirch"), ("salt", "namak", "नमक", "namak"),
    ("sugar", "chee?ni", "चीनी|शक्कर", "cheeni"), ("oil", "tel", "तेल", "tel"), ("water", "paa?ni", "पानी", "paani"),
    ("milk", "doodh", "दूध", "doodh"), ("curd|yogh?urt", "dahi", "दही", "dahi"), ("eggs?", "and[ae]", "अंड[ाे]", "anda"),
    ("rice", "cha?awal", "चावल", "chawal"), ("gram flour", "besan", "बेसन", "besan"),
    ("wheat flour", "aa?tt?a", "आटा", "atta"), ("kidney beans", "rajma", "राजमा", "rajma"),
    ("chickpeas?", "chh?ole|chana", "छोले|चना", "chole"), ("spinach", "palak", "पालक", "palak"),
    ("cauliflower", "gobh?i", "गोभी", "gobhi"), ("lemons?|limes?", "nimbu", "नींबू|निम्बू", "nimbu"),
    ("bay lea(?:f|ves)", "tej ?patt[ae]", "तेज़? ?पत्ता", "tej patta"), ("cloves?", "laung", "लौंग", "laung"),
    ("cinnamon", "dalchini", "दालचीनी", "dalchini"), ("cardamoms?", "elaichi", "इलायची", "elaichi"),
    ("mustard seeds?", "rai|sarson", "राई|सरसों", "rai"), ("fenugreek", "methi", "मेथी", "methi"),
    ("asafoetida", "hing", "हींग", "hing"), ("cashew ?nuts?|cashews?", "kaju", "काजू", "kaju"),
    ("jaggery", "gud", "गुड़", "gud"), ("semolina", "soo?ji|rava", "सूजी", "sooji"), ("mint", "pudina", "पुदीना", "pudina"))]
BOUGHT = re.compile(r"\b(ketchup|sauce|puree|essence|stock|cube)\b", re.I)


def english_names(draft: dict, notes: str, spoken: str) -> list[str]:
    """Ingredients of a Hinglish recipe under an English name: the source has the Hindi one somewhere, or the English one
    only in a description beside it. "Onion" stays if that is what the cook said."""
    out = []
    for n, i in enumerate(draft["ingredients"], 1):
        if re.search(r"[ऀ-ॿ]", i["raw"]):
            out.append(f"Ingredient {n} (“{i['raw']}”): write it in Latin script, with one name.")
            continue
        if BOUGHT.search(i["name"]):
            continue
        words = [(m.group(0), word) for english, hindi, word in HINDI_NAMES
                 if (m := english.search(i["name"])) and not (word == "laung" and GARLIC.search(i["name"])) and (hindi.search(notes) or not english.search(spoken))]
        if words:
            out.append(f"Ingredient {n} (“{i['raw']}”): this recipe is in Hinglish, so write "
                       + ", ".join(f"{w} for {e}" for e, w in words) + ".")
    return out


# ───────────── ginger and garlic ─────────────

GINGER, GARLIC = re.compile(r"\bginger\b|\badrak\b|अदरक", re.I), re.compile(r"\bgarlic\b|\bl[ae]h?s[ua]n\b|लहसुन", re.I)
_G, _L = r"(?:ginger|adrak)", r"(?:garlic|l[ae]h?s[ua]n)"
_JOIN = r"\W{1,3}(?:(?:and|aur|n)\W+)?"
TOGETHER = re.compile(rf"\b(?:{_G}{_JOIN}{_L}|{_L}{_JOIN}{_G})\W+(?:(?:ka|ki|ke)\W+)?(?:paste|crush\w*|kut\w*)", re.I)


def _one_paste(lines: list[dict], steps: list[dict]) -> list[dict]:
    """Ginger-garlic paste is one ingredient. The AI sometimes lists ginger and garlic beside it, with no amounts, and the
    cook would be asked for both."""
    def loose(i: dict) -> bool:
        both = GINGER.search(i["name"]), GARLIC.search(i["name"])
        if i["quantity"] is not None or i.get("amountNotNeeded") or SAYS_WHY.search(i["raw"]) or all(both) or not any(both):
            return False
        food = GINGER if both[0] else GARLIC
        return not any(GARNISHING.search(s["text"]) and food.search(s["text"]) for s in steps)

    extra = [i for i in lines if loose(i)]
    if any(GINGER.search(i["name"]) and GARLIC.search(i["name"]) for i in lines):
        return [i for i in lines if not any(i is x for x in extra)]
    said = next((m.group(0) for s in steps if (m := TOGETHER.search(s["text"]))), None)
    if not said or len(extra) != 2 or not (any(GINGER.search(i["name"]) for i in extra) and
                                           any(GARLIC.search(i["name"]) for i in extra)):
        return lines
    hindi = re.search(r"adrak|l[ae]h?s[ua]n", said, re.I)
    name = "adrak lehsun paste" if hindi else "ginger-garlic paste"
    paste = {**extra[0], "raw": name, "name": name, "canonicalName": "ginger garlic paste", "unit": None}
    return [paste if i is extra[0] else i for i in lines if i is not extra[1]]


def same_food(a: dict, b: dict) -> bool:
    one, two = ({"name": _stems(x.get("name") or x.get("raw") or ""), "en": _stems(x.get("canonicalName") or "")}
                for x in (a, b))
    return bool(one["name"] and one["name"] == two["name"]) or bool(one["en"] and one["en"] == two["en"])


def _once(lines: list[dict], problems: list[str]) -> list[dict]:
    """The AI sometimes writes the whole list twice. Several lines repeated word for word are dropped; a single one may
    be meant (jeera in the masala and in the tadka), so the agent is asked."""
    seen, out, again = set(), [], []
    for i in lines:
        key = (re.sub(r"\W+", " ", i["raw"].lower()).strip(), (i.get("group") or "").lower())
        (again if key in seen else out).append(i)
        seen.add(key)
    if len(again) != 1:
        return out
    problems.append(f"“{again[0]['raw']}” is listed twice. Remove one, unless it really goes in twice.")
    return lines


# ───────────── estimates a cook would use ─────────────

WHOLE = re.compile(r"\b(onions?|pyaa?z|tomato(?:es)?|tamatar|potato(?:es)?|aa?loo|capsicums?|shimla mirch|carrots?|gajar|"
                   r"brinjals?|baingan|eggplants?|cucumbers?|kheera|av[ao]cados?|lemons?|limes?|nimbu|eggs?|anda|ande|"
                   r"bananas?|kela|apples?|mango(?:es)?|beetroots?|radish(?:es)?|mooli|green chill?i(?:es)?|hari mirch)\b", re.I)
BREAD = re.compile(r"\b(breads?|toast|pav|buns?)\b", re.I)
FRESH = re.compile(r"\b(paneer|chicken|mutton|lamb|fish|prawns?|tofu|cauliflower|gobh?i|cabbage|spinach|palak|okra|bhindi|"
                   r"peas|matar|mushrooms?|beans|pasta|noodles)\b", re.I)
NOT_WHOLE = re.compile(r"\b(puree|paste|juice|ra+s|sauce|ketchup|zest|flakes|oil|crumbs?|chutney|pickle|stock|grated)\b", re.I)
SPOONS = {"TSP", "TBSP", "PINCH"}


def odd_unit(line: dict, unit: str | None) -> str | None:
    """Why nobody would measure this ingredient like that ("3 tbsp onion"), or None. Only for our own estimates: what the
    cook says is kept."""
    name = f"{line.get('name') or ''} {line.get('canonicalName') or ''}"
    if NOT_WHOLE.search(name) or SPICE_FORM.search(name):
        return None
    if BREAD.search(name):
        return None if unit in {None, "SLICE", "PIECE"} else f"{line['name']} is counted: use SLICE or PIECE"
    if WHOLE.search(name):
        ok = unit is None or unit.startswith("PIECE") or unit in {"G", "KG"}
        return None if ok else (f"{line['name']} is counted whole, not in {unit}: use PIECE_SMALL, PIECE_MEDIUM or "
                                "PIECE_LARGE, such as 1 or 0.5")
    if FRESH.search(name) and unit in SPOONS:
        return f"{line['name']} isn't measured in spoons: use G"
    return None


def _text(v) -> str:
    """A model sometimes runs on into its own JSON ('Onion raita"} {otherGaps:['): keep what comes before it."""
    return re.split(r"[\"',\s]*[{}]", str(v or ""), maxsplit=1)[0].strip()


# ───────────── format ─────────────

def validate(draft: dict, language: str = "English") -> tuple[dict, list[str]]:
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
        written = _text(i.get("raw") or i["name"])
        i["raw"] = wording.tidy(wording.leading_number(written))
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
        wrong = _agree(n, i, i["raw"] != written)
        if wrong:
            problems.append(wrong)
        lines.append(i)
    lines = _once(lines, problems)
    d["ingredients"] = lines
    steps = []
    for n, s in enumerate(d.get("steps") or [], 1):
        if not isinstance(s, dict) or not (s.get("text") or "").strip():
            problems.append(f"step {n} needs text.")
            continue
        s["text"] = wording.tidy(_text(s["text"]))
        s["durationMin"] = wording.step_minutes(s["text"], _num(s.get("durationMin")))  # never an estimate
        if s.get("resource") not in RESOURCES:
            s["resource"] = "NONE"
        s["handsOn"] = bool(s.get("handsOn", True))
        steps.append(s)
    d["steps"] = steps
    lines = d["ingredients"] = _one_paste(lines, steps)
    for i in lines:
        _why_no_amount(i, steps, language)
    others = [o for o in d.get("otherGaps") or [] if isinstance(o, dict) and (o.get("what") or "").strip()]
    others = _real_details(others, lines, problems)
    unclear = _only_unclear(_unclear(d.get("unclear")), lines, problems)
    title = _text(d.get("title"))
    d = drafts.clean({**d, "isRecipe": False, "missingFields": []})  # same limits as the classic importer
    for k in ("isRecipe", "reason", "missingFields"):
        d.pop(k, None)
    d["title"], d["otherGaps"], d["unclear"] = title or None, others, unclear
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
    if line.get("optional") or any(BY_EYE.search(line.get(k) or "") for k in ("name", "canonicalName")):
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
            out[f"check:step-{n}"] = (f"Time for step {n}", f"{dm:g} minutes is very long for: {s['text'][:80]}", dm)
    return out


SERVINGS_GAP = re.compile(r"^\W*(number of |no\.? of |how many )?(servings?|serves|people|portions?)\b", re.I)


def for_form(open_gaps: list[dict]) -> bool:
    """Whether these gaps are asked as a short form. The form is for ingredient amounts and servings only: everything else
    (an oven temperature, which vegetables, missing steps, a value that looks wrong) is asked in words."""
    return bool(open_gaps) and all(g["id"] == "servings" or g["id"].startswith("amount:") for g in open_gaps)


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
        if needs_amount(line) and not any(_is(line, u["words"]) for u in d.get("unclear") or []):  # its question covers it
            add(gid, f"Amount of {line['name']}", "This line has no amount.")
    for u in d.get("unclear") or []:
        add(f"unclear:{slug(u['words'])}", u["question"], f"The recipe only says “{u['words']}”.")
    for o in d.get("otherGaps") or []:
        if SERVINGS_GAP.search(o["what"]):  # counted above, and settled by the servings field
            continue
        add(f"other:{slug(o['what'])}", o["what"].strip()[:80], (o.get("why") or "").strip()[:160])
    for gid, (label, why, value) in checks(d).items():
        if confirmed.get(gid) != value:
            add(gid, label, why)
    return out
