"""One agent turn (Strands), as a stream of events for the app (P3-2, P5-1).

Per turn: screen the message with the guardrail (guard.py; a blocked message gets the refusal and no model call),
load the profile and a summary of the book (context card), build a Strands Agent with the system prompt,
the user-bound tools and the last messages as history, then stream it:

    {"type": "text", "delta": str}                 a piece of the reply
    {"type": "tool_status", "text": str}           "Checking your recipe book…" while a tool runs
    {"type": "card", "card": UiCard}               what the tools made (timeline, meal to confirm, saved recipe), then
                                                   NUTRITION_GAP and RECIPE_SUGGESTION for what the reply names
    {"type": "replace", "text": str}               the guardrail blocked the finished reply: show this instead
    {"type": "final", "content": str, "cards": [...], "usage": {...}, "trace": [...]}   last event

At most quota.MAX_TOOL_CALLS tool calls per turn: later calls are cancelled with a note asking the model to answer
with what it has.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

from services.agent import model as models
from services.agent import adding, guard, kitchen, private, prompt, quota, voice
from services.agent.auth import Caller
from services.agent.book import Book, card_for
from services.agent.day import Day, local_now

log = logging.getLogger("agent")
MAX_CARDS = 3
PROMISED = re.compile(r"\bkitchen card\b|\bcheck your kitchen\b", re.I)
BLOCKED_INPUT = "Let's keep our chat about food 🍳 Ask me what to cook, or how to plan a meal."
BLOCKED_OUTPUT = "Oops, I'd rather not answer that one. Let's get back to cooking: what are you in the mood for?"


@dataclass
class TurnInput:
    caller: Caller
    conversation_id: str
    text: str
    history: list[dict]
    page: str | None = None  # what the app read under a video linked in the message


def history_messages(history: list[dict]) -> list[dict]:
    """Saved ChatMessages → Strands messages: text only, starting with the user, alternating roles."""
    out: list[dict] = []
    for m in history:
        role = {"USER": "user", "ASSISTANT": "assistant"}.get(m.get("role"))
        v = m.get("voice") or None
        text = voice.spoken((m.get("content") or "").strip(), v.get("transcript") if v else None)
        if not role or not text:
            continue
        if not out and role != "user":
            continue
        if out and out[-1]["role"] == role:
            out[-1]["content"][0]["text"] += "\n\n" + text
        else:
            out.append({"role": role, "content": [{"text": text}]})
    if out and out[-1]["role"] == "user":
        out.pop()  # an unanswered message (a failed turn); the new message replaces it
    return out


class ToolLimit:
    """Cancels tool calls beyond the per-turn limit."""

    def __init__(self, limit: int):
        self.limit, self.count = limit, 0

    def register_hooks(self, registry, **_):
        from strands.hooks import BeforeToolCallEvent

        registry.add_callback(BeforeToolCallEvent, self.before)

    def before(self, event) -> None:
        self.count += 1
        if self.count > self.limit:
            event.cancel_tool = "Tool limit for this turn reached. Answer now with what you already have."


def cards_for_reply(text: str, book: Book) -> list[dict]:
    """A RECIPE_SUGGESTION card for each recipe the tools showed and the reply names by title."""
    low = text.lower()
    found = []
    for r in book.seen.values():
        title = r["title"].strip().lower()
        if title and re.search(rf"(?<![a-z]){re.escape(title)}(?![a-z])", low):
            found.append((low.find(title), r))
    found.sort(key=lambda x: x[0])
    return [{"type": "RECIPE_SUGGESTION", "data": card_for(r)} for _, r in found[:MAX_CARDS]]


def gaps_for_reply(text: str, day: Day) -> list[dict]:
    """A NUTRITION_GAP card for a goal the tools looked up this turn that is still short, if the reply talks about it.
    At most two, so a chat about one nutrient isn't buried under cards."""
    low = text.lower()
    named = [g for title, g in day.gaps.items() if re.search(rf"\b{re.escape(title.lower())}\b", low)]
    return [{"type": "NUTRITION_GAP", "data": g} for g in named[:2]]


def saved(card: dict) -> dict:
    """The card as stored on the message (UiCard.data is AWSJSON)."""
    return {**card, "data": json.dumps(card["data"])}


def warm_up() -> None:
    """Import the heavy modules at container start (about a second) instead of in the first reply."""
    import strands  # noqa: F401

    from services.agent import tools  # noqa: F401

    if models.provider() == "gemini":
        import strands.models.gemini  # noqa: F401
    elif models.provider() == "bedrock":
        import strands.models.bedrock  # noqa: F401


CALL_TIMEOUT_S = 25  # one model call, normally 1 to 6 s. Gemini now and then never answers; asking again works.


def no_answer(e: Exception) -> bool:
    """The model was busy or didn't answer in time: worth asking again."""
    name = type(e).__name__
    return name == "ModelThrottledException" or "Timeout" in name or getattr(e, "code", None) in (500, 502, 503, 504)


def retries(talking=lambda: False):
    """Two quick retries, each with its reason in the log: the library's own wait silently for longer than a turn may take.
    None once part of the answer is on screen (`talking`), or it would appear twice."""
    from strands import ModelRetryStrategy

    class Retry(ModelRetryStrategy):
        def is_retryable(self, exception: Exception) -> bool:
            again = no_answer(exception) and not talking()
            log.warning("model call failed (%s): %s: %s", "asking again" if again else "giving up", type(exception).__name__,
                        str(exception)[:500])
            return again

    return Retry(max_attempts=3, initial_delay=1, max_delay=4)


def without_cards(text: str) -> str:
    """The reply without the sentences about a card, for when none is shown."""
    parts = re.split(r"(?<=[.!?])(\s+)|(\n+)", text)
    kept = "".join(p for p in parts if p and not re.search(r"\bcards?\b", p, re.I))
    return re.sub(r"\n{3,}", "\n\n", kept).strip()


def run(turn: TurnInput) -> Iterator[dict]:
    from strands import Agent

    from services.agent import tools

    book = Book(turn.caller.user_id)
    # Everything the first token waits for runs side by side.
    with ThreadPoolExecutor(max_workers=4) as pool:
        screening = pool.submit(guard.check_input, turn.text)
        counting = pool.submit(book.summary)
        handed = pool.submit(adding.in_chat, turn.caller.user_id, turn.history)
        profile = book.profile()
        day = Day(turn.caller.user_id, local_now(profile.get("timezone")))
        brief = pool.submit(day.brief)
        summary, verdict = counting.result(), screening.result()
        eaten, job = brief.result(), handed.result()
    if verdict.blocked:
        content = verdict.message or BLOCKED_INPUT
        yield {"type": "text", "delta": content}
        yield {"type": "final", "content": content, "cards": [], "usage": None,
               "trace": [{"guardrail": "input", "reasons": verdict.reasons}]}
        return
    system = prompt.system_prompt(profile, summary, day.now, eaten + prompt.cards_so_far(turn.history) + adding.note(job))
    confirmed, shown = kitchen.in_chat(turn.history)
    kit = tools.Kit(book, day, profile, turn.conversation_id, kitchen_confirmed=confirmed, kitchen_shown=shown,
                    needs=kitchen.needs_in_chat(turn.history), adding=job, page=turn.page,
                    said=[m.get("content") or (m.get("voice") or {}).get("transcript") or "" for m in turn.history
                          if m.get("role") == "USER"] + [turn.text])
    screen = private.Screen(list(tools.SPECS))
    limit = ToolLimit(quota.MAX_TOOL_CALLS)
    agent = Agent(
        model=models.build(timeout_s=CALL_TIMEOUT_S),
        system_prompt=system,
        tools=tools.build(kit),
        messages=history_messages(turn.history),
        callback_handler=None,
        hooks=[limit],
        retry_strategy=retries(lambda: talking),
    )

    said: list[str] = []
    talking = False  # this model call has begun its answer
    trace: list[dict] = []
    tool_ids: set[str] = set()
    result = None
    loop = asyncio.new_event_loop()
    stream = agent.stream_async(turn.text)
    try:
        while True:
            try:
                ev = loop.run_until_complete(stream.__anext__())
            except StopAsyncIteration:
                break
            if not isinstance(ev, dict):
                continue
            if "data" in ev and isinstance(ev["data"], str) and ev["data"]:
                talking = True
                if text := screen.add(ev["data"]):
                    said.append(text)
                    yield {"type": "text", "delta": text}
            elif "current_tool_use" in ev:
                use = ev["current_tool_use"] or {}
                talking = False
                tid, name = use.get("toolUseId"), use.get("name")
                if tid and name and tid not in tool_ids:
                    tool_ids.add(tid)
                    trace.append({"tool": name})
                    if text := screen.rest():
                        said.append(text)
                        yield {"type": "text", "delta": text}
                    if said and not "".join(said).endswith("\n"):
                        said.append("\n\n")  # text before a tool call, then more text after it
                        yield {"type": "text", "delta": "\n\n"}
                    yield {"type": "tool_status", "text": tools.STATUS.get(name, "Thinking…")}
            elif "result" in ev:
                result = ev["result"]
    finally:
        try:
            loop.run_until_complete(stream.aclose())
        except Exception:
            pass
        loop.close()

    if text := screen.rest():
        said.append(text)
        yield {"type": "text", "delta": text}
    if screen.hidden:
        trace.append({"hidden_sentences": screen.hidden})
    content = re.sub(r"\n{3,}", "\n\n", "".join(said)).strip()
    if not content:
        content = "Sorry, I lost my train of thought there. Could you ask that again?"
        yield {"type": "text", "delta": content}
    out = guard.check_output(content)
    if out.blocked:
        # Already streamed: tell the app to swap the bubble's text, and save only the replacement.
        content = out.message or BLOCKED_OUTPUT
        trace.append({"guardrail": "output", "reasons": out.reasons})
        yield {"type": "replace", "text": content}
        yield {"type": "final", "content": content, "cards": [], "usage": _usage(result), "trace": trace}
        return
    if PROMISED.search(content) and not any(c["type"] == "KITCHEN_CHECK" for c in kit.cards):
        kit.put(kitchen.card(profile))  # the reply points at it, so it is there
    meal = any(c["type"] in ("MEAL_LOG_CONFIRM", "MEAL_SPLIT") for c in kit.cards)  # it already shows those dishes
    cards = kit.cards + gaps_for_reply(content, day) + ([] if meal else cards_for_reply(content, book))
    if not cards and re.search(r"\bcards?\b", content, re.I) and (kept := without_cards(content)):
        trace.append({"no_card": True})  # it promised one that isn't there
        content = kept
        yield {"type": "replace", "text": content}
    for c in cards:
        yield {"type": "card", "card": c}
    yield {
        "type": "final",
        "content": content,
        "cards": [saved(c) for c in cards],
        "usage": _usage(result),
        "trace": trace,
    }


def _usage(result) -> dict | None:
    try:
        u = result.metrics.accumulated_usage
        return {
            "inputTokens": int(u.get("inputTokens") or 0),
            "outputTokens": int(u.get("outputTokens") or 0),
            "cachedInputTokens": int(u.get("cacheReadInputTokens") or 0),
        }
    except Exception:
        return None
