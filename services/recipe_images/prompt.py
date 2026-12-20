"""A recipe → the request for its picture: the words that are sent and the vessel it is served in.

Only what the dish looks like is sent: its name, cuisine and main ingredients. Never notes, steps, links, names of people,
who owns it, or anyone's photos. The model is a small one, so the words are few and the dish comes first. It copies the food out of any
photo it is given (a poha plate turned a biryani into poha), so the look is set by words alone.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
VESSELS: dict[str, str] = json.loads((HERE / "vessels.json").read_text(encoding="utf-8"))

PRIVATE = re.compile(r"https?://\S+|www\.\S+|\S+@\S+\.\S+|@\w+|\+?\d[\d\s-]{8,}\d")

# The first match wins, so a mixed plate or a sweet is looked for before the dal, tea or bread in its name.
RULES = (
    ("thali", r"thali|thaali|थाली"),
    ("combination", r"rajma chawal|dal chawal|daal chawal|kadhi chawal|chole bhature|pav bhaji|rice and curry|राजमा चावल|दाल चावल"),
    ("dessert_plate", r"cake|brownie|barfi|burfi|lad[do]+|cookies?|pastry"),
    ("dessert_bowl", r"halwa|kheer|pudding|ice cream|gulab jamun|हलवा|खीर"),
    ("glass", r"iced coffee|cold coffee|iced tea|lassi|juice|milkshake|shake|smoothie|chaas|lemonade|sharbat|nimbu pani|jaljeera|लस्सी"),
    ("cup", r"chai|coffee|tea|espresso|hot chocolate|haldi doodh|चाय"),
    ("oval_plate", r"dosa|sandwich|wrap|kebab|rolls?|डोसा"),
    ("round_plate", r"cha+p+aa?t+i|roti|puri|poori|naan|paratha|parantha|pizza|toast|pancakes?|chilla|cheela|uttapam|thepla|रोटी|पराठा|पूरी"),
    ("snack_plate", r"samosas?|pakoras?|pakodas?|momos?|idli|cutlets?|tikki|vada|समोसा|इडली"),
    ("mini_bowl", r"chutney|pickle|dip|achaar|चटनी|अचार"),
    ("shallow_bowl", r"poha|पोहे|पोहा|biryani|upma|noodles|pasta|salad|fried rice|jeera rice|pulao|bhurji|बिरयानी|पुलाव"),
    ("deep_bowl", r"curry|gravy|soup|dal|daal|rajma|khichdi|kadhi|sambar|chole|korma|दाल|खिचड़ी|कढ़ी"),
)


def _clean(text, limit: int) -> str:
    return re.sub(r"\s+", " ", PRIVATE.sub("", text if isinstance(text, str) else "")).strip()[:limit]


def dish_of(recipe: dict) -> dict:
    """The recipe's culinary facts, and nothing else: what makes it this dish (handler.py tells an edit by it). Raises ValueError without a name."""
    lines = [i for i in recipe.get("ingredients") or [] if i]
    steps = sorted((s for s in recipe.get("steps") or [] if s), key=lambda s: s.get("order") or 0)
    out = {
        "dish_name": _clean(recipe.get("title"), 160),
        "cuisine": _clean(recipe.get("cuisine"), 70),
        "food_category": _clean(", ".join(c for c in recipe.get("course") or [] if c), 80),
        "ingredients": _clean(" | ".join(i.get("raw") or i.get("name") or "" for i in lines), 2100),
        "instructions": _clean(" ".join(s.get("text") or "" for s in steps), 2000),
        "dietary_characteristics": _clean(", ".join(f for f in recipe.get("dietFlags") or [] if f), 200),
    }
    if not out["dish_name"]:
        raise ValueError("The recipe has no name.")
    return {k: v for k, v in out.items() if v}


def vessel_for(title: str) -> str:
    text = title.casefold()
    return next((v for v, words in RULES if re.search(rf"(?<!\w)(?:{words})(?!\w)", text)), "auto")


# What the model draws wrongly from the name alone.
LOOKS = (
    (r"dosa|डोसा", "A large, very thin, crisp golden-brown crepe rolled into a long cylinder around its filling"),
    (r"biryani|बिरयानी", "Long separate grains of basmati rice, some white and some saffron yellow, with browned onions"),
    (r"dal(?! makhani)|daal(?! makhani)|दाल", "Smooth, thin, pourable yellow lentils with no chunks and no cream"),
)
PLAIN = re.compile(r"\b(salt|water|oil|sugar|namak|paani|pani|tel)\b|नमक|पानी|तेल", re.I)


def words_for(recipe: dict) -> str:
    dish = dish_of(recipe)
    made_of: list[str] = []
    for line in recipe.get("ingredients") or []:
        # "onion, raw" is the nutrition engine's English name for what may be written as "2 pyaaz".
        name = _clean((line or {}).get("canonicalName") or (line or {}).get("name"), 60).split(",")[0].strip().lower()
        if name and name not in made_of and not PLAIN.search(name):
            made_of.append(name)
    title = dish["dish_name"]
    kind = " ".join(x for x in (dish.get("cuisine"), "dish") if x)
    return " ".join(x for x in (
        f"Realistic professional food photograph of {title}, a finished {kind}, {VESSELS[vessel_for(title)]}.",
        next((f"{look}." for words, look in LOOKS if re.search(rf"\b({words})\b" if words[0].isascii() else words, title, re.I)), ""),
        f"Cooked with {', '.join(made_of[:8])}." if made_of else "",
        "One serving, exactly as it is really cooked and served at home. The dish is centred and whole, with an even margin.",
        "Soft natural light from the upper left, true warm colours, lifelike texture, sharp focus.",
        "It sits alone on a plain flat matte medium grey background, #8C8C8C, with nothing else in the picture.",
    ) if x)


def form_for(recipe: dict) -> dict[str, str]:
    """The form sent to the image model: one square picture."""
    return {"prompt": words_for(recipe), "width": "1024", "height": "1024"}
