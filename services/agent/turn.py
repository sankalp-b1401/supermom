"""One agent turn (Strands), as a stream of events for the app (P3-2).

Per turn: screen the message with the guardrail (guard.py; a blocked message gets the refusal and no model call),
load the profile and a summary of the book (context card), build a Strands Agent with system prompt v1,
the user-bound tools and the last messages as history, then stream it:

    {"type": "text", "delta": str}                 a piece of the reply
    {"type": "tool_status", "text": str}           "Checking your recipe book…" while a tool runs
    {"type": "card", "card": UiCard}               RECIPE_SUGGESTION for each book recipe the reply names (max 3)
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
from services.agent import guard, prompt, quota, voice
from services.agent.auth import Caller
from services.agent.book import Book, card_for

log = logging.getLogger("agent")
MAX_CARDS = 3
BLOCKED_INPUT = "Let's keep our chat about food 🍳 Ask me what to cook, or how to plan a meal."
BLOCKED_OUTPUT = "Oops, I'd rather not answer that one. Let's get back to cooking: what are you in the mood for?"


@dataclass
class TurnInput:
    caller: Caller
    conversation_id: str
    text: str
    history: list[dict]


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


def warm_up() -> None:
    """Import the heavy modules at container start (about a second) instead of in the first reply."""
    import strands  # noqa: F401

    from services.agent import tools  # noqa: F401

    if models.provider() == "gemini":
        import strands.models.gemini  # noqa: F401
    elif models.provider() == "bedrock":
        import strands.models.bedrock  # noqa: F401


def run(turn: TurnInput) -> Iterator[dict]:
    from strands import Agent

    from services.agent import tools

    book = Book(turn.caller.user_id)
    # The guardrail check runs while the profile and book load, so it adds little to the first token.
    with ThreadPoolExecutor(max_workers=1) as pool:
        screening = pool.submit(guard.check_input, turn.text)
        profile = book.profile()
        summary = book.summary()
        verdict = screening.result()
    if verdict.blocked:
        content = verdict.message or BLOCKED_INPUT
        yield {"type": "text", "delta": content}
        yield {"type": "final", "content": content, "cards": [], "usage": None,
               "trace": [{"guardrail": "input", "reasons": verdict.reasons}]}
        return
    system = prompt.system_prompt(profile, summary)
    limit = ToolLimit(quota.MAX_TOOL_CALLS)
    agent = Agent(
        model=models.build(),
        system_prompt=system,
        tools=tools.build(book, profile.get("allergies") or []),
        messages=history_messages(turn.history),
        callback_handler=None,
        hooks=[limit],
    )

    said: list[str] = []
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
                said.append(ev["data"])
                yield {"type": "text", "delta": ev["data"]}
            elif "current_tool_use" in ev:
                use = ev["current_tool_use"] or {}
                tid, name = use.get("toolUseId"), use.get("name")
                if tid and name and tid not in tool_ids:
                    tool_ids.add(tid)
                    trace.append({"tool": name})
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

    content = "".join(said).strip() or (str(result).strip() if result is not None else "")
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
    cards = cards_for_reply(content, book)
    for c in cards:
        yield {"type": "card", "card": {**c, "data": c["data"]}}
    yield {
        "type": "final",
        "content": content,
        "cards": [{"type": c["type"], "data": json.dumps(c["data"])} for c in cards],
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
