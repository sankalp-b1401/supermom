"""The cook's kitchen in the chat, and what a plan needs done beforehand: the two cards that ask before a plan.

The agent only reads. KITCHEN_CHECK always shows the whole kitchen, as on their kitchen page. What
they confirm is saved to their profile by POST /kitchen/{card id}, and nothing else here writes it. A confirmed card is
locked: a later change needs a new card, or the kitchen page.

PREREQUISITES lists what must be ready before cooking starts; the cook says for each whether they have it.
"""

from __future__ import annotations

import json
from uuid import uuid4

from services.agent import store
from services.agent.actions import ActionGone
from services.shared.appsync import gql

APPLIANCES = {"pressureCooker": "pressure cooker", "microwave": "microwave", "oven": "oven", "airFryer": "air fryer",
              "mixer": "mixer grinder"}
FIELDS = ["cooktop", "burners", *APPLIANCES]
COOKTOPS = ["gas", "induction", "electric", "none"]
MAX_BURNERS = 6
USES = {"BURNER": ["burners"], "PRESSURE_COOKER": ["burners", "pressureCooker"], "OVEN": ["oven"],
        "MICROWAVE": ["microwave"]}  # what a step with this resource depends on


def answers(profile: dict) -> dict:
    return {k: v for k, v in (profile.get("kitchen") or {}).items() if k in FIELDS and v is not None}


def unsure(profile: dict, needs: set[str]) -> set[str]:
    """Of what a plan needs, what the profile leaves open or says they don't have. The rest is taken as it is."""
    k = answers(profile)
    return {f for f in needs if not k.get(f) or f == "burners" and k.get("cooktop") == "none"}


def text(k: dict) -> str:
    """{"burners": 2, "cooktop": "gas", "oven": False} → "2 gas burners, no oven"."""
    out = []
    if k.get("cooktop") == "none":
        out.append("no cooktop")
    elif k.get("burners"):
        out.append(" ".join(str(x) for x in (k["burners"], k.get("cooktop"), "burner" if k["burners"] == 1 else "burners")
                            if x))
    out += [name for key, name in APPLIANCES.items() if k.get(key)]
    return ", ".join(out + [f"no {name}" for key, name in APPLIANCES.items() if k.get(key) is False])


def card(profile: dict) -> dict:
    """Always the same card: the whole kitchen, with what is filled in."""
    k = answers(profile)
    return {"type": "KITCHEN_CHECK", "actionId": f"kitchen-{uuid4().hex}", "state": "PENDING",
            "data": {"ask": FIELDS, "kitchen": {f: k[f] for f in FIELDS if f in k}}}


def needs_card(items: list[dict]) -> dict:
    """items: [{"need": "Rajma soaked", "time": "6 to 8 hours"}]"""
    return {"type": "PREREQUISITES", "actionId": f"needs-{uuid4().hex}", "state": "PENDING", "data": {"items": items}}


def read(c: dict) -> dict:
    """A saved card's data."""
    data = c.get("data")
    for _ in range(2):  # AWSJSON may come back encoded twice
        data = json.loads(data) if isinstance(data, str) else data
    return data if isinstance(data, dict) else {}


def needs_in_chat(history: list[dict]) -> dict[str, bool | None]:
    """What this chat's earlier cards asked for → whether they have it; None while unanswered."""
    out: dict[str, bool | None] = {}
    for m in history:
        for c in m.get("cards") or []:
            if c and c.get("type") == "PREREQUISITES":
                d = read(c)
                have = d.get("have") or []
                for n, i in enumerate(d.get("items") or []):
                    out[i["need"]] = have[n] if n < len(have) else None
    return out


def in_chat(history: list[dict]) -> tuple[set[str], set[str]]:
    """What this chat's earlier cards asked about → (confirmed, shown)."""
    confirmed, shown = set(), set()
    for m in history:
        for c in m.get("cards") or []:
            if c and c.get("type") == "KITCHEN_CHECK":
                ask = set(read(c).get("ask") or [])
                shown |= ask
                if c.get("state") == "CONFIRMED":
                    confirmed |= ask
    return confirmed, shown


def clean(values: dict, ask: list[str]) -> dict:
    """What the cook set, only for what the card asked. Raises ValueError."""
    out = {}
    for f in ask:
        v = values.get(f)
        if v is None:
            continue
        if f == "cooktop":
            ok = v in COOKTOPS
        elif f == "burners":
            ok = type(v) is int and 0 <= v <= MAX_BURNERS
        else:
            ok = isinstance(v, bool)
        if not ok:
            raise ValueError("That kitchen answer isn't right. Please check it.")
        out[f] = v
    if out.get("cooktop") == "none":
        out["burners"] = 0
    return out


def _waiting(user_id: str, conversation_id: str, card_id: str, kind: str) -> dict:
    """The cook's own card that still waits for them. Raises ActionGone."""
    conv = gql("query Q($id: ID!) { getConversation(id: $id) { id ownerId } }", {"id": conversation_id})["getConversation"]
    mine = bool(conv) and conv.get("ownerId") == user_id
    found = next((c for m in (store.history(conversation_id, 50) if mine else []) for c in m.get("cards") or []
                  if c and c.get("actionId") == card_id and c.get("type") == kind), None)
    if not found:
        raise ActionGone("This card can't be used any more. Ask me again.")
    if found.get("state") != "PENDING":
        raise ActionGone("This card is already confirmed.")
    return read(found)


def answer_needs(user_id: str, conversation_id: str, card_id: str, have: list) -> dict:
    """The cook said which of the prerequisites they have: locks the card with their answers → {"state", "have"}."""
    data = _waiting(user_id, conversation_id, card_id, "PREREQUISITES")
    if not isinstance(have, list) or len(have) != len(data.get("items") or []) or not all(isinstance(x, bool) for x in have):
        raise ValueError("Answer each one first.")
    store.mark_card(user_id, conversation_id, card_id, "CONFIRMED", {**data, "have": have})
    return {"state": "CONFIRMED", "have": have}


def confirm(user_id: str, conversation_id: str, card_id: str, values: dict) -> dict:
    """The cook tapped Confirm: saves what they set to their profile and locks the card → {"state", "kitchen"}."""
    data = _waiting(user_id, conversation_id, card_id, "KITCHEN_CHECK")
    new = clean(values, data.get("ask") or [])
    p = gql(f"query P($id: ID!) {{ getUserProfile(userId: $id) {{ userId kitchen {{ {' '.join(FIELDS)} }} }} }}",
            {"id": user_id})["getUserProfile"]
    if not p:
        raise ActionGone("Your profile couldn't be found.")
    kitchen = {**answers(p), **new}
    gql("mutation P($in: UpdateUserProfileInput!) { updateUserProfile(input: $in) { userId } }",
        {"in": {"userId": user_id, "kitchen": kitchen}})
    store.mark_card(user_id, conversation_id, card_id, "CONFIRMED", {**data, "kitchen": new})
    return {"state": "CONFIRMED", "kitchen": kitchen}
