"""The agent's tools, and the rules the harness holds them to.

Work tools (the agent may call several per turn):
    read_source     the cook's input as notes
    look_again      one detail from a video, photos or recording
    save_draft      the whole draft in the fixed format → problems + gaps
    update_draft    fill in or correct values from the cook's reply
    leave_blank     the cook doesn't know and doesn't want an estimate
End tools (exactly one ends the turn; nothing runs after it):
    ask_cook        ask for what is missing
    reply_invalid   the reply can't be used: say why and ask again
    finish          the draft is complete → the recipe card
    reject          this isn't a recipe (or the cook wants to stop)

The tools only reach this one import: none takes a link, file or recipe id, so text hidden in a source can't point
them at anything else. A refused call returns {"ok": false, "error": …} and the agent tries again.
"""

from __future__ import annotations

import copy
import json
import logging
import re
from collections.abc import Callable
from dataclasses import dataclass

from services.importer import draft as drafts
from services.importer.draft import RESOURCES, UNITS
from services.importer.sources import Content, SourceError
from services.recipe_agent import reading, rules
from services.recipe_agent.session import Session

log = logging.getLogger("recipe_agent")

MAX_MESSAGE = 700
MAX_LOOKS = 3  # per turn; watching a video again is slow
SKIP_AFTER = 2  # unusable replies about the same thing before the cook is offered to skip it
# How a question about a basic is recognised in the message.
ASKS = {"servings": r"serv|people|persons|how many|kitne", "title": r"name|call|dish|which recipe",
        "ingredients": r"ingredient|what goes in|samagri", "steps": r"step|method|how (do|to|you)|make it|cook it"}
DONT_KNOW, LEAVE_BLANK, USE_ESTIMATES = "I don't know", "Leave it blank", "Use your estimates"


@dataclass
class Outcome:
    kind: str  # "ask" | "finish" | "reject"
    message: str = ""
    quick_replies: list[str] | None = None
    missing: list[str] | None = None
    reason: str | None = None


# ───────────── schemas ─────────────

def _plain(s):
    """Optional values are left out, not null: unions with null aren't accepted in every provider's tool schemas."""
    if isinstance(s, list):
        return [_plain(x) for x in s]
    if not isinstance(s, dict):
        return s
    out = {k: _plain(v) for k, v in s.items()}
    if isinstance(out.get("type"), list):
        out["type"] = next(t for t in out["type"] if t != "null")
    if isinstance(out.get("enum"), list):
        out["enum"] = [v for v in out["enum"] if v is not None]
    return out


_base = _plain(drafts.SCHEMA["properties"])
_line = copy.deepcopy(_base["ingredients"]["items"])
_line["properties"]["amountNotNeeded"] = {
    "type": "string", "description": "Only if this line has no amount and doesn't need one: why, e.g. 'garnish'."}
_step = copy.deepcopy(_base["steps"]["items"])
DRAFT_PROPS = {
    **{k: copy.deepcopy(v) for k, v in _base.items() if k not in ("isRecipe", "reason", "missingFields")},
    "ingredients": {"type": "array", "items": _line},
    "steps": {"type": "array", "items": _step},
    "otherGaps": {
        "type": "array",
        "description": "Necessary information the source leaves out that isn't the name, an ingredient's amount, the "
                       "steps or the servings: an oven temperature, pressure cooker whistles, what goes into 'the "
                       "masala'. Empty if there is none.",
        "items": {"type": "object", "properties": {
            "what": {"type": "string", "description": "Short label, e.g. 'Oven temperature'."},
            "why": {"type": "string"}}, "required": ["what", "why"]},
    },
}
_ids = {"type": "array", "items": {"type": "string"}, "description": "Gap ids, exactly as listed in `gaps`."}
_message = {"type": "string", "description": "What the cook reads. Warm, short, simple English or their Hinglish."}


def _obj(props: dict, required: list[str] | None = None) -> dict:
    return {"type": "object", "properties": props, "required": required or []}


SPECS: dict[str, tuple[str, dict]] = {
    "read_source": ("Read what the cook sent. Call this first on a new recipe.", _obj({})),
    "look_again": (
        "Go back to the video, photos or recording for one detail the notes don't settle, e.g. 'How much paneer is "
        "added?'. Use it before asking the cook for something the source may contain.",
        _obj({"question": {"type": "string"}}, ["question"])),
    "save_draft": (
        "Save the recipe draft. Send the whole draft each time. Returns `problems` to correct and `gaps` that are "
        "still missing. Save an incomplete draft too: leave unknown values out.",
        _obj(DRAFT_PROPS, ["ingredients", "steps", "otherGaps"])),
    "update_draft": (
        "Change the saved draft: fill in what the cook answered, or correct a value. Send only what changes.",
        _obj({
            "title": {"type": "string"},
            "servings": {"type": "integer"},
            "prepTimeMin": {"type": "integer"},
            "cookTimeMin": {"type": "integer"},
            "ingredients": {
                "type": "array", "description": "Lines to change, add or remove.",
                "items": _obj({
                    "line": {"type": "integer", "description": "The line's number in the draft; leave out to add one."},
                    "remove": {"type": "boolean"},
                    "raw": {"type": "string", "description": "The whole line, e.g. '250 g paneer, cubed'."},
                    "name": {"type": "string"},
                    "canonicalName": {"type": "string"},
                    "quantity": {"type": "number"},
                    "unit": {"type": "string", "enum": UNITS},
                    "preparation": {"type": "string"},
                    "amountNotNeeded": {"type": "string"},
                })},
            "steps": {
                "type": "array", "description": "Steps to change or add. A new number after the last adds a step.",
                "items": _obj({
                    "step": {"type": "integer", "description": "The step's number."},
                    "insert": {"type": "boolean", "description": "Put this as a new step before that number."},
                    "remove": {"type": "boolean"},
                    "text": {"type": "string"},
                    "durationMin": {"type": "integer"},
                    "resource": {"type": "string", "enum": RESOURCES},
                    "handsOn": {"type": "boolean"},
                }, ["step"])},
            "useEstimates": {**_ids, "description": "Gap ids whose offered estimate the cook accepted."},
            "resolved": {**_ids, "description": "`other:` gaps the cook's answer settled (put the detail in a step)."},
            "confirmed": {**_ids, "description": "`check:` gaps where the cook said the value is right."},
        })),
    "leave_blank": (
        "The cook doesn't know these and doesn't want an estimate. They stay blank and are marked on the draft.",
        _obj({"items": _ids}, ["items"])),
    "ask_cook": (
        "Ask the cook for everything in `gaps`, in one friendly message that groups related things. Ends your turn.",
        _obj({"message": _message, "estimates": {
            "type": "array",
            "description": "Only when the cook said they don't know: a sensible estimate for each, also stated in the "
                           "message. It is used only if they agree.",
            "items": _obj({"id": {"type": "string"}, "quantity": {"type": "number"},
                           "unit": {"type": "string", "enum": UNITS}}, ["id", "quantity"])}},
             ["message"])),
    "reply_invalid": (
        "The cook's reply can't be used: off topic, unclear, about something else, or an impossible value. Say "
        "kindly what was wrong and ask again for what is still open. Ends your turn.",
        _obj({"message": _message,
              "reason": {"type": "string", "enum": ["off_topic", "unclear", "wrong_question", "impossible_value"]}},
             ["message", "reason"])),
    "finish": (
        "The draft is complete: show it to the cook. Refused while anything in `gaps` is open. Ends your turn.",
        _obj({"message": {**_message, "description": "One short line on what you just filled in, e.g. 'Got it, 250 g "
                                                     "paneer for 4.' Never say it is saved: the cook decides that next. Empty if "
                                                     "there is nothing to add."}})),
    "reject": (
        "End without a recipe. not_a_recipe: the input holds no recipe. unreadable: nothing could be read or heard. "
        "cancelled: the cook asked to stop. A recipe with things missing isn't a reason to reject: ask. Ends your "
        "turn.",
        _obj({"kind": {"type": "string", "enum": ["not_a_recipe", "unreadable", "cancelled"]}, "message": _message},
             ["kind", "message"])),
}
END_TOOLS = {"ask_cook", "reply_invalid", "finish", "reject"}


def _bad(error: str, **more) -> dict:
    return {"ok": False, "error": error, **more}


class RecipeTools:
    """The tools, bound to one import and one turn. `outcome` is set by the end tool."""

    def __init__(self, session: Session, *, client, load: Callable[[], Content],
                 progress: Callable[[str, str], None] = lambda status, text: None):
        self.s, self.client, self._load, self.progress = session, client, load, progress
        self.outcome: Outcome | None = None
        self.fatal: Exception | None = None  # a problem with the source or the AI service: ends the import
        self.trace: list[dict] = []
        self.looks = 0
        self._content: Content | None = None
        self.replying = session.turn > 0
        # Only things asked, or offered, before this turn can be settled by the cook's reply.
        self.asked_before = set(session.asked)
        self.offered_before = dict(session.offered)

    # ───── running ─────
    def call(self, name: str, args: dict | None) -> dict:
        """Runs one tool. Never raises: problems come back as results, fatal ones are kept in `fatal`."""
        if self.outcome or self.fatal:
            return _bad("This turn is over.")
        try:
            out = getattr(self, name)(**(args or {})) if name in SPECS else _bad(f"There is no tool {name}.")
        except TypeError as e:
            out = _bad(f"Wrong arguments: {e}")
        except Exception as e:
            self.fatal = e
            out = _bad("That failed.")
        self.trace.append({"tool": name, "ok": out.get("ok", True), **({"error": out["error"][:200]} if "error" in out
                                                                       else {})})
        return out

    @property
    def over(self) -> bool:
        return self.outcome is not None or self.fatal is not None

    def state(self, **more) -> dict:
        """What the agent sees after a change: the numbered draft lines it can refer to, and the open gaps."""
        return {"ok": True, **more, "gaps": self.s.gaps()}

    def content(self) -> Content:
        if self._content is None:
            self._content = self._load()
        return self._content

    # ───── work tools ─────
    def read_source(self) -> dict:
        if self.s.notes:
            return {"ok": True, "notes": self.s.notes}
        self.progress("FETCHING", "Reading what you sent…")
        c = self.content()
        out = reading.read(self.client, c)
        self.s.notes = out["notes"]
        self.s.meta = {"title": c.title, "creator": c.creator, "url": c.url}
        self.progress("EXTRACTING", "Writing out the recipe…")
        if not self.s.notes:
            return {"ok": True, "notes": "", "unclear": out["unclear"], "note": "Nothing could be read or heard."}
        return {"ok": True, "source": c.hint, "title": c.title, "from": c.creator, **out}

    def look_again(self, question: str = "") -> dict:
        if not question.strip():
            return _bad("Say what to look for.")
        if self.s.sourceType not in ("YOUTUBE", "IMAGE", "VOICE"):
            return _bad("The notes already hold the full text of this source.")
        if self.looks >= MAX_LOOKS:
            return _bad("You've looked enough times. Ask the cook instead.")
        try:
            c = self.content()
        except SourceError as e:  # e.g. a video taken down since: the notes are still good
            return _bad(f"The source can't be opened again ({e}). Work with the notes or ask the cook.")
        if not c.media:
            return _bad("The notes already hold everything from this source.")
        self.looks += 1
        self.progress("EXTRACTING", "Checking a detail…")
        out = reading.look(self.client, c, question)
        if out["found"]:  # kept, so later turns know it too
            self.s.notes = f"{self.s.notes}\n\n[Looked again: {question[:200]}] {out['answer']}"
        return {"ok": True, **out}

    def save_draft(self, **draft) -> dict:
        if not self.s.notes:
            return _bad("Call read_source first.")
        if self.replying and self.s.draft and self.s.draft["ingredients"] and self.s.draft["steps"]:
            return _bad("There is a draft already. Use update_draft and send only what changes.")
        d, problems = rules.validate(draft)
        self.s.draft = d
        return self.state(problems=problems)

    def update_draft(self, title=None, servings=None, prepTimeMin=None, cookTimeMin=None, ingredients=None,
                     steps=None, useEstimates=None, resolved=None, confirmed=None) -> dict:
        if not self.s.draft:
            return _bad("Nothing saved yet. Use save_draft.")
        d = copy.deepcopy(self.s.draft)
        ids = rules.amount_ids(d)
        problems: list[str] = []
        # Estimates first, so the cook's own value for the same line wins. The numbers come from what was offered.
        for gid in useEstimates or []:
            est = self.offered_before.get(gid)
            if not self.replying or not est:
                problems.append(f"No estimate was offered for {gid}. Offer it with ask_cook first.")
            elif gid == "servings":
                d["servings"] = int(est["quantity"])
            elif gid in ids:
                line = d["ingredients"][ids.index(gid)]
                line.update(quantity=est["quantity"], unit=est.get("unit"))
                line["raw"] = f"{est['quantity']:g} {_unit_word(est.get('unit'))}{line['raw']}"
        for k, v in (("title", title), ("servings", servings), ("prepTimeMin", prepTimeMin),
                     ("cookTimeMin", cookTimeMin)):
            if v is not None:
                d[k] = v
        removed: set[int] = set()
        for c in ingredients or []:
            if not isinstance(c, dict):
                continue
            n = rules._int(c.get("line"))
            if n is not None and not 1 <= n <= len(ids):
                problems.append(f"There is no ingredient line {n}.")
                continue
            if n and c.get("remove"):
                removed.add(n - 1)
                continue
            values = {k: v for k, v in c.items() if k not in ("line", "remove") and v is not None}
            if n:
                line = d["ingredients"][n - 1]
                if ("quantity" in values or "unit" in values) and "raw" not in values:
                    problems.append(f"Line {n}: send raw as well, with the new amount in it.")
                    continue
                if "raw" in values and "quantity" not in values and re.search(r"\d", values["raw"]):
                    problems.append(f"Line {n}: send quantity (and unit) along with raw.")
                    continue
                line.update(values)
            elif values.get("raw") or values.get("name"):
                d["ingredients"].append(values)
        d["ingredients"] = [x for n, x in enumerate(d["ingredients"]) if n not in removed]
        problems += self._steps(d, steps or [])
        d, more = rules.validate(d)
        open_ids = {g["id"] for g in self.s.gaps()}
        for gid in resolved or []:
            if not gid.startswith("other:") or gid not in open_ids:
                problems.append(f"{gid} can't be marked resolved; only open `other:` gaps can.")
            elif self.replying and gid not in self.asked_before:
                problems.append(f"The cook hasn't been asked about {gid} yet.")
            else:
                self.s.resolved.append(gid)
        self.s.draft = d
        now = rules.checks(d)
        for gid in confirmed or []:
            if not self.replying or gid not in self.asked_before:
                problems.append(f"Ask the cook about {gid} before confirming it.")
            elif gid in now:
                self.s.confirmed[gid] = now[gid][2]
        return self.state(problems=problems + more, draft=view(d))

    @staticmethod
    def _steps(d: dict, changes: list) -> list[str]:
        problems: list[str] = []
        slots: list[list[dict]] = [[s] for s in d["steps"]]  # one slot per old step, so numbers stay valid
        tail: list[dict] = []
        for c in changes:
            n = rules._int(c.get("step")) if isinstance(c, dict) else None
            if not n or n < 1:
                problems.append("Each step change needs its step number.")
                continue
            values = {k: v for k, v in c.items() if k not in ("step", "insert", "remove") and v is not None}
            if n > len(slots) or c.get("insert"):
                if not values.get("text"):
                    problems.append(f"The new step {n} needs text.")
                elif n > len(slots):
                    tail.append(values)
                else:
                    slots[n - 1].insert(len(slots[n - 1]) - 1 if slots[n - 1] else 0, values)
            elif c.get("remove"):
                slots[n - 1] = slots[n - 1][:-1]
            elif slots[n - 1]:
                slots[n - 1][-1] = {**slots[n - 1][-1], **values}
        d["steps"] = [s for slot in slots for s in slot] + tail
        return problems

    def leave_blank(self, items=None) -> dict:
        if not self.replying:
            return _bad("Ask the cook first; only they can decide to leave something blank.")
        open_gaps = {g["id"]: g for g in self.s.gaps()}
        problems = []
        for gid in items or []:
            g = open_gaps.get(gid)
            if not g:
                problems.append(f"{gid} isn't open.")
            elif not g["canSkip"]:
                problems.append(f"{g['label']} can't be blank: without it this isn't a recipe. Ask for it.")
            elif gid not in self.asked_before:
                problems.append(f"The cook hasn't been asked about {gid} yet.")
            elif gid.startswith("check:"):
                self._clear(gid.removeprefix("check:"), g["label"])
            else:
                self.s.blank[gid] = g["label"]
        return self.state(problems=problems)

    def _clear(self, what: str, label: str) -> None:
        """Blanks a value that looked wrong and that the cook couldn't confirm."""
        d = self.s.draft or {}
        if what.startswith("step-"):
            d["steps"][int(what[5:]) - 1]["durationMin"] = None
            return
        if what == "servings":
            d["servings"] = None
        else:
            line = d["ingredients"][rules.amount_ids(d).index(what)]
            line.update(quantity=None, unit=None, raw=line["name"])
        self.s.blank[what] = label

    # ───── end tools ─────
    def ask_cook(self, message="", estimates=None) -> dict:
        problem = self._cant_ask(message)
        if problem:
            return problem
        open_gaps = {g["id"]: g for g in self.s.gaps()}
        offers: dict[str, dict] = {}
        for e in estimates or []:
            gid, q = (e or {}).get("id"), rules._num((e or {}).get("quantity"))
            if not self.replying or gid not in self.asked_before:
                return _bad("Offer an estimate only after the cook was asked and said they don't know.")
            if gid not in open_gaps or not (gid == "servings" or gid.startswith("amount:")) or not q or q <= 0:
                return _bad(f"An estimate needs an open amount or servings gap and a number above 0 ({gid}).")
            if gid == "servings" and not 1 <= q <= rules.MAX_SERVINGS_UNASKED:
                return _bad("That servings estimate isn't sensible.")
            unit = e.get("unit") if e.get("unit") in UNITS else None
            offers[gid] = {"quantity": int(q) if gid == "servings" else q, "unit": unit}
        self.s.offered = offers  # an old offer lapses once something else is asked
        return self._ask(message, invalid=False)

    def reply_invalid(self, message="", reason="unclear") -> dict:
        if not self.replying:
            return _bad("The cook hasn't replied yet. Use ask_cook or reject.")
        return self._cant_ask(message) or self._ask(message, invalid=True)

    def _cant_ask(self, message: str) -> dict | None:
        if not self.s.draft:
            return _bad("Save what you have with save_draft first, even if most of it is missing.")
        if not self.s.gaps():
            return _bad("Nothing is missing, so there is nothing to ask. Call finish.")
        if not (message or "").strip():
            return _bad("Write the message for the cook.")
        return None

    def _ask(self, message: str, *, invalid: bool) -> dict:
        open_gaps = self.s.gaps()
        text = message.strip()[:MAX_MESSAGE]
        # Every open gap gets asked: what the message leaves out is added to it.
        unsaid = [g for g in open_gaps if not self._mentioned(text, g)]
        doubts = [g["why"] for g in unsaid if g["id"].startswith("check:")]
        more = [g["label"] for g in unsaid if not g["id"].startswith("check:")]
        if more:
            text += f"\n\nI also need: {', '.join(more)}."
        if doubts:
            text += f"\n\n{' '.join(doubts)} Is that right?"
        for gid in (g["id"] for g in open_gaps):
            self.s.asked[gid] = self.s.asked.get(gid, 0) + (1 if invalid else 0)
        can_skip = any(g["canSkip"] for g in open_gaps)
        stuck = any(g["canSkip"] and self.s.asked.get(g["id"], 0) >= SKIP_AFTER for g in open_gaps)
        if stuck and not re.search(r"\b(skip|blank)\b", text, re.I):
            text += "\n\nIf you're not sure, we can leave it blank."
        quick = ([USE_ESTIMATES, LEAVE_BLANK] if self.s.offered and not invalid
                 else [LEAVE_BLANK] if stuck else [DONT_KNOW] if can_skip else [])
        self.s.say("supermom", text)
        self.outcome = Outcome("ask", text, quick, [g["label"] for g in open_gaps])
        return {"ok": True}

    def _mentioned(self, text: str, gap: dict) -> bool:
        gid = gap["id"].removeprefix("check:")
        if gid.startswith("other:"):
            words = re.findall(r"\w{4,}", gap["label"].lower())
            # "Soaking time" is asked by "how long do you soak it": compare without the ending.
            return not words or any(re.sub(r"(ing|ed|e?s)$", "", w) in text.lower() for w in words)
        if not gid.startswith("amount:"):
            return bool(re.search(ASKS.get(gid, r"minute|hour|long|time"), text, re.I))  # check:step-…
        line = self.s.draft["ingredients"][rules.amount_ids(self.s.draft).index(gid)]
        words = re.findall(r"\w{3,}", f"{line.get('name') or ''} {line.get('canonicalName') or ''}".lower())
        low = text.lower()
        return not words or any(w.rstrip("s") in low for w in words)

    def finish(self, message="") -> dict:
        if not self.s.draft:
            return _bad("There is no draft. Use save_draft.")
        open_gaps = self.s.gaps()
        if open_gaps:
            return _bad("The draft isn't complete. Ask the cook about every open gap.", gaps=open_gaps)
        # A complete recipe needs no words of its own, and nothing is saved until the cook taps Save.
        text = (message or "").strip()[:300] if self.replying else ""
        if re.search(r"\bsaved\b|\bsaving\b", text, re.I):
            text = "Got it!"
        self.outcome = Outcome("finish", text)
        if text:
            self.s.say("supermom", text)
        return {"ok": True}

    def reject(self, kind="not_a_recipe", message="") -> dict:
        if kind == "cancelled" and not self.replying:
            return _bad("The cook hasn't asked to stop.")
        if kind != "cancelled" and self.replying:
            return _bad("The recipe was accepted already. If the reply can't be used, call reply_invalid.")
        if not self.s.notes and not self._content:
            return _bad("Call read_source first.")
        if not (message or "").strip():
            return _bad("Tell the cook why, in one or two lines.")
        self.outcome = Outcome("reject", message.strip()[:400], reason=kind)
        return {"ok": True}


# ───────────── views ─────────────

def _unit_word(unit: str | None) -> str:
    words = {"G": "g", "KG": "kg", "ML": "ml", "L": "L", "PIECE": "", "PIECE_SMALL": "small", "PIECE_MEDIUM": "medium",
             "PIECE_LARGE": "large", None: ""}
    w = words.get(unit, (unit or "").lower().replace("_", " "))
    return f"{w} " if w else ""


def view(draft: dict | None) -> dict | None:
    """The draft as the agent reads it, with the line and step numbers update_draft uses."""
    if not draft:
        return None
    return {
        "title": draft.get("title"), "servings": draft.get("servings"), "prepTimeMin": draft.get("prepTimeMin"),
        "cookTimeMin": draft.get("cookTimeMin"),
        "ingredients": [{"line": n, "id": gid, **{k: i.get(k) for k in ("raw", "quantity", "unit")}} for n, (gid, i) in
                        enumerate(zip(rules.amount_ids(draft), draft.get("ingredients") or []), 1)],
        "steps": [{"step": n, "text": s["text"], "durationMin": s.get("durationMin")}
                  for n, s in enumerate(draft.get("steps") or [], 1)],
    }


def strands_tools(t: RecipeTools) -> list:
    """The tools as Strands objects. An end tool (or a fatal problem) stops the agent's loop."""
    from strands.tools.tools import PythonAgentTool

    def make(name: str, description: str, schema: dict):
        def run(tool_use, **state):
            out = t.call(name, tool_use.get("input") if isinstance(tool_use.get("input"), dict) else {})
            if t.over and state.get("agent") is not None:
                state["agent"].cancel(after_current_tools=True)
            return {"toolUseId": tool_use["toolUseId"], "status": "success",
                    "content": [{"text": json.dumps(out, ensure_ascii=False)}]}

        return PythonAgentTool(name, {"name": name, "description": description, "inputSchema": {"json": schema}}, run)

    skip = {"read_source"} if t.replying else {"update_draft", "leave_blank", "reply_invalid"}
    return [make(n, d, s) for n, (d, s) in SPECS.items() if n not in skip]


__all__ = ["END_TOOLS", "Outcome", "RecipeTools", "SourceError", "strands_tools", "view"]
