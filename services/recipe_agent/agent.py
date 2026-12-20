"""One turn of the add-recipe agent: the loop, its limits, and what happens when it doesn't end properly.

The agent (Strands) decides which tools to call and in what order. The harness decides how a turn may end:
    ask      wait for the cook, with a message and quick replies
    finish   a complete draft
    reject   not a recipe, unreadable, or the cook stopped
If the agent ends without one, it is told so once; after that the harness ends the turn itself from the draft (it
asks for the open gaps, or finishes), and only fails if there is no draft at all.
"""

from __future__ import annotations

import logging
import os
import time
from collections.abc import Callable
from dataclasses import dataclass, field

from services.importer.sources import Content, SourceError
from services.recipe_agent import prompt, reading, wording
from services.recipe_agent.session import Session
from services.recipe_agent.tools import END_TOOLS, STOPPING, USE_ESTIMATES, Outcome, RecipeTools, strands_tools, use_form
from services.shared.llm import LlmClient, LlmError, Media

log = logging.getLogger("recipe_agent")

MAX_WORK_CALLS = 8  # tool calls per turn, not counting the one that ends it
MAX_STEPS = 12  # model calls per turn
NUDGE_STEPS = 3
DEADLINE_S = 270  # no new model or tool call after this
CALL_TIMEOUT_S = 45  # one model call; normally 2 to 6 s
MAX_REPLIES = 12  # per import; then whatever may be blank is left blank
TEMPERATURE = 0.2
MAX_OUTPUT_TOKENS = 8000  # a long recipe's whole draft
NOTHING_HEARD = "(a voice note in which nothing could be heard)"


@dataclass
class TurnResult:
    outcome: Outcome
    session: Session
    trace: dict = field(default_factory=dict)


def build_model(forced: bool = True):
    from services.agent import model as models

    return models.build(model=os.environ.get("AI_RECIPE_AGENT_MODEL"), temperature=TEMPERATURE,
                        max_tokens=MAX_OUTPUT_TOKENS, force_tools=forced, timeout_s=CALL_TIMEOUT_S)


def retries():
    """Retry rate limits and answers that don't come, with short waits: a cook is watching."""
    from strands import ModelRetryStrategy

    class Retry(ModelRetryStrategy):
        def is_retryable(self, exception: Exception) -> bool:
            return (super().is_retryable(exception) or "Timeout" in type(exception).__name__
                    or getattr(exception, "code", None) in (500, 502, 504))

    return Retry(max_attempts=4, initial_delay=3, max_delay=20)


class Limits:
    """Stops work tools beyond the limit or the deadline; tools that end the turn still run."""

    def __init__(self, deadline: float):
        self.deadline, self.count = deadline, 0

    def register_hooks(self, registry, **_):
        from strands.hooks import BeforeToolCallEvent

        registry.add_callback(BeforeToolCallEvent, self.before)

    def before(self, event) -> None:
        if event.tool_use["name"] in END_TOOLS:
            return
        self.count += 1
        if self.count > MAX_WORK_CALLS or time.monotonic() > self.deadline:
            event.cancel_tool = "No more work this turn. End it with what you have."


def _loop(t: RecipeTools, text: str, deadline: float, usage: dict) -> None:
    """Runs the agent until an end tool, a limit or an error."""
    from strands import Agent
    from strands.tools.executors import SequentialToolExecutor

    def make(forced: bool):
        return Agent(model=build_model(forced), system_prompt=prompt.SYSTEM, tools=strands_tools(t),
                     callback_handler=None, hooks=[Limits(deadline)], tool_executor=SequentialToolExecutor(), retry_strategy=retries())

    def go(agent, message: str, steps: int) -> None:
        try:
            agent(message, limits={"turns": steps})
        finally:
            u = agent.event_loop_metrics.accumulated_usage
            usage["agentInputTokens"] = int(u.get("inputTokens") or 0)
            usage["agentOutputTokens"] = int(u.get("outputTokens") or 0)

    agent = make(True)
    try:
        go(agent, text, MAX_STEPS)
    except Exception as e:
        if t.over:
            return
        if t.trace or getattr(e, "code", None) != 400:
            raise
        # The provider refused the request itself, before any tool ran: try once without forcing tool calls.
        log.warning("forced tool calls refused, trying without: %s", str(e)[:300])
        agent = make(False)
        go(agent, text, MAX_STEPS)
    if not t.over and time.monotonic() < deadline:
        names = "ask_cook, reply_invalid, finish, reject" if t.replying else "ask_cook, finish, reject"
        go(agent, prompt.NUDGE.format(tools=names, gaps=t.s.gaps()), NUDGE_STEPS)


def _end_for_agent(t: RecipeTools) -> None:
    """The agent didn't end its turn. End it from the draft, without AI."""
    d = t.s.draft
    if not d or not (d.get("title") or d["ingredients"] or d["steps"]):
        raise LlmError("The agent ended without a draft.")
    gaps = t.s.gaps()
    if not gaps:
        t.told_language, t.review_first = 2, False
        t.finish()
        return
    labels = [g["label"][0].lower() + g["label"][1:] for g in t.now()]
    listed = labels[0] if len(labels) == 1 else f"{', '.join(labels[:-1])} and {labels[-1]}"
    t.outcome = None
    t._ask(f"I still need a few things for this recipe: {listed}. Could you tell me?", invalid=False)


def _cap_replies(t: RecipeTools) -> None:
    """After many replies, stop asking: blank what may be blank, and end."""
    if t.outcome.kind != "ask" or t.s.turn < MAX_REPLIES:
        return
    for g in t.s.gaps():
        if g["id"].startswith("check:"):
            t._clear(g["id"].removeprefix("check:"), g["label"])
        elif g["canSkip"]:
            t.s.blank[g["id"]] = g["label"]
    if t.s.gaps():
        t.outcome = Outcome("reject", "Let's stop here for now. Start again when you have the ingredients and steps "
                                      "with you.", reason="cancelled")
    else:
        t.outcome = Outcome("finish", "I've left the rest blank. You can fill it in any time.")


def run(session: Session, *, client: LlmClient, load: Callable[[], Content], reply: str | None = None,
        reply_audio: Media | None = None, values: list | None = None,
        progress: Callable[[str, str], None] = lambda status, text: None) -> TurnResult:
    """One turn: the first (no reply) or an answer from the cook, in words or as the filled-in form (`values`). Changes `session` in place.
    Raises SourceError (a message for the cook) or LlmError (worth one retry)."""
    started = time.monotonic()
    usage: dict = {}
    t = RecipeTools(session, client=client, load=load, progress=progress)
    if t.replying and values:
        details = use_form(session, values)
        session.say("cook", "(filled in the form)")
        t.before = session.draft  # with what they filled in
        if not details and not session.gaps() and not t.needs_review():  # everything is settled: nothing for the AI to do
            t.told_language, t.told_numbers = 2, True  # there is no agent here to write it again
            t.call("finish", {})
            return TurnResult(t.outcome, session, {"turn": session.turn, "outcome": "finish", "open": [], "form": True,
                                                   "tools": t.trace, "ms": int((time.monotonic() - started) * 1000)})
        text = prompt.form(session, details)
    elif t.replying:
        if reply_audio is not None:
            heard = reading.transcribe_reply(client, reply_audio)
            reply = "\n".join(x for x in ((reply or "").strip(), heard) if x) or NOTHING_HEARD
        if not session.draft["steps"] and len((reply or "").split()) >= 8:  # only now do they give the recipe itself
            session.language = wording.language(reply)
        t.may_stop = bool(STOPPING.search(reply or ""))
        if (reply or "").strip() == USE_ESTIMATES:
            t.accepted = set(session.offered)
        text = prompt.reply(session, (reply or "").strip()[:2000])
        session.say("cook", reply or "")
    else:
        text = prompt.first(session.sourceType)
    error = None
    try:
        _loop(t, text, started + DEADLINE_S, usage)
    except Exception as e:
        error = e
        log.exception("agent loop failed")
    if t.fatal:
        raise t.fatal
    if t.outcome is None:
        if error is not None and not (session.draft and t.trace):
            raise LlmError(f"Agent failed: {type(error).__name__}: {str(error)[:200]}") from error
        _end_for_agent(t)
    _cap_replies(t)
    if t.outcome.kind == "ask":
        session.turn += 1
    trace = {"turn": session.turn, "outcome": t.outcome.kind, "reason": t.outcome.reason,
             "open": [g["id"] for g in session.gaps()], "tools": t.trace, "ms": int((time.monotonic() - started) * 1000),
             "error": str(error)[:200] if error else None, **usage, "reading": getattr(client, "usage", None)}
    return TurnResult(t.outcome, session, trace)


def final_draft(s: Session) -> dict:
    """The finished draft as drafts.to_recipe expects it; what the cook left blank becomes missingFields.
    A group they didn't spell out isn't missing: "vegetables" is what they want it to say."""
    d = {k: v for k, v in (s.draft or {}).items() if k not in ("otherGaps", "unclear")}
    open_now = {g["id"] for g in _unsettled(s)}
    return {**d, "isRecipe": True, "missingFields": [label for gid, label in s.blank.items()
                                                  if gid in open_now and not gid.startswith("unclear:")]}


def _unsettled(s: Session) -> list[dict]:
    from services.recipe_agent import rules

    return rules.gaps(s.draft, settled=set(s.resolved), confirmed=s.confirmed)


__all__ = ["SourceError", "TurnResult", "final_draft", "run"]
