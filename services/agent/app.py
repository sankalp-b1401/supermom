"""F5 Supermom agent: the HTTP API behind the agent Lambda's Function URL (plan §F5 "Agent architecture").

Runs under uvicorn inside the Lambda Web Adapter (services/agent/run.sh), which turns the Function URL's
streaming invocation into a normal HTTP request, so the reply streams to the app as server-sent events.

POST /chat   Authorization: Bearer <Cognito access token>
             X-Id-Token: <Cognito ID token>   only with a voice note (proves which upload folder is theirs)
             {"conversationId": "…" (optional; omitted = new conversation), "text": "…",
              "voice": {"key": "imports/<identityId>/….m4a", "ms": 12000} (optional)}
  Before the stream (plain JSON errors): 401 not signed in, 400 empty or not their voice note, 413 over MAX_CHARS,
  429 daily quota, 404 someone else's or a deleted conversation.
  Then `text/event-stream`, one JSON object per event:
    meta         {conversationId, title, remaining}    first, always
    transcript   {text}                                what the voice note said (before the reply)
    text         {delta}                               pieces of the reply
    tool_status  {text}                                while a tool runs ("Checking your recipe book…")
    card         {card}                                {type, data, actionId?, state?}; see CardType in the schema
    replace      {text}                                the guardrail blocked the finished reply: show this text instead
    error        {message}                             the turn failed; what streamed so far is saved as interrupted
    done         {messageId}                           the reply is saved
POST /actions/{id}/confirm   the cook tapped Confirm on a card with an actionId → {state, log: {id, date, mealType}}
POST /actions/{id}/cancel    … or Not now → {state}
  401 not signed in, 410 expired, already used or not theirs.
GET /r/{code}   the page a shared recipe's link opens: a button into the app. Chat apps only make https links
  tappable, and this is the app's one public address. It says nothing about the recipe: that needs signing in.
GET /health  readiness check for the Web Adapter.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import re
from collections.abc import Iterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Header
from fastapi.responses import HTMLResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel

from services.agent import actions, auth, quota, store, turn, voice
from services.agent.voice import VoiceIn
from services.shared.appsync import load_secrets
from services.sharing.handler import CODE

log = logging.getLogger("agent")
logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    load_secrets()  # the AI provider's key, once per container
    turn.warm_up()  # import Strands and the model SDK now, so a broken bundle fails the readiness check
    yield


app = FastAPI(title="Supermom agent", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


class ChatIn(BaseModel):
    text: str = ""
    conversationId: str | None = None
    voice: VoiceIn | None = None


def sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def problem(status: int, message: str) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


@app.get("/health")
def health() -> dict:
    return {"ok": True}


# The page a shared recipe's link opens. Its pictures, fonts and script are inside it, so it loads nothing else; the
# policy below allows exactly that one script (Copy).
SHARE_PAGE = (Path(__file__).parent / "share.html").read_text(encoding="utf-8")
_script = re.search(r"<script>(.*?)</script>", SHARE_PAGE, re.S).group(1)
SHARE_CSP = ("default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; script-src 'sha256-"
             + base64.b64encode(hashlib.sha256(_script.encode()).digest()).decode() + "'")


@app.get("/r/{code}")
def share_page(code: str):
    if not CODE.fullmatch(code):
        return problem(404, "That link isn't right.")
    return HTMLResponse(SHARE_PAGE.replace("{{CODE}}", code), headers={
        "Content-Security-Policy": SHARE_CSP, "Cache-Control": "public, max-age=86400"})


@app.post("/actions/{action_id}/{what}")
def act(action_id: str, what: Literal["confirm", "cancel"], authorization: str | None = Header(default=None)):
    try:
        caller = auth.verify(authorization)
    except auth.AuthError as e:
        return problem(401, str(e))
    try:
        return (actions.confirm if what == "confirm" else actions.cancel)(caller.user_id, action_id)
    except actions.ActionGone as e:
        return problem(410, str(e))
    except Exception:
        log.exception("%s failed (action %s)", what, action_id)
        return problem(500, "That didn't go through. Please try again.")


@app.post("/chat")
def chat(body: ChatIn, authorization: str | None = Header(default=None),
         x_id_token: str | None = Header(default=None)):
    try:
        caller = auth.verify(authorization)
    except auth.AuthError as e:
        return problem(401, str(e))

    text = body.text.strip()
    if not text and not body.voice:
        return problem(400, "Type a message first.")
    if len(text) > quota.MAX_CHARS:
        return problem(413, f"That's a long one! Keep it under {quota.MAX_CHARS} characters.")
    if body.voice:
        try:
            voice.check_owner(body.voice.key, voice.identity_id(x_id_token))
        except voice.VoiceError as e:
            return problem(400, str(e))

    try:
        usage = quota.take_message(caller.user_id)
    except quota.QuotaExceeded as e:
        return problem(429, str(e))

    try:
        conv = store.open_conversation(caller.user_id, body.conversationId, text or "Voice note")
    except store.NotFound as e:
        return problem(404, str(e))
    past = store.history(conv["id"]) if body.conversationId else []
    if not body.voice:
        store.add_message(caller.user_id, conv["id"], "USER", text)

    def stream() -> Iterator[str]:
        yield sse("meta", {"conversationId": conv["id"], "title": conv.get("title"), "remaining": usage.remaining})
        said: list[str] = []
        saved = False
        try:
            heard = text
            if body.voice:
                # Transcribe first, then save the message with the note (the reply needs the words).
                yield sse("tool_status", {"text": "Listening to your voice note…"})
                transcript = voice.transcribe(body.voice.key)
                yield sse("transcript", {"text": transcript})
                store.add_message(caller.user_id, conv["id"], "USER", text,
                                  voice={"key": body.voice.key, "ms": body.voice.ms, "transcript": transcript})
                heard = voice.spoken(text, transcript)
            for ev in turn.run(turn.TurnInput(caller=caller, conversation_id=conv["id"], text=heard, history=past)):
                kind = ev.pop("type")
                if kind == "final":
                    msg = store.add_message(caller.user_id, conv["id"], "ASSISTANT", ev["content"],
                                            cards=ev.get("cards"), usage=ev.get("usage"),
                                            tool_trace=ev.get("trace"))
                    saved = True
                    yield sse("done", {"messageId": msg["id"]})
                    return
                if kind == "text":
                    said.append(ev["delta"])
                yield sse(kind, ev)
            raise RuntimeError("The turn ended without a final event.")
        except voice.VoiceError as e:
            yield sse("error", {"message": str(e)})
        except GeneratorExit:
            # The app went away mid-reply: keep what was said so "Continue" can pick it up.
            if said and not saved:
                _save_partial(caller.user_id, conv["id"], said)
            raise
        except Exception:
            log.exception("turn failed (conversation %s)", conv["id"])
            if said and not saved:
                _save_partial(caller.user_id, conv["id"], said)
            yield sse("error", {"message": "Sorry, something went wrong on my side. Please try again."})

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _save_partial(user_id: str, conversation_id: str, said: list[str]) -> None:
    try:
        store.add_message(user_id, conversation_id, "ASSISTANT", "".join(said), interrupted=True)
    except Exception:
        log.exception("could not save the partial reply")
