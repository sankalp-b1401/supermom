"""Voice notes sent in the Ask chat: check they're the caller's own, then transcribe them.

The app records the note, uploads it to imports/{identityId}/… (the same folder the recipe importer uses) and sends
the key with the message. Two things happen here:

1. Ownership: the key must be under the caller's own identity id. The access token says who the user is (sub), but
   S3 paths use the Cognito *identity* id, so the app also sends its ID token and we ask Cognito Identity which
   identity it maps to (GetId: a public API, no IAM needed). A key outside that folder is refused, so nobody can make
   the agent read someone else's upload.
2. Transcription (Gemini, the importer's "extract" model): the agent, the guardrail and the chat history all work
   with the words; the audio stays in S3 for the bubble's play button.
"""

from __future__ import annotations

import logging
import os
from functools import cache

from pydantic import BaseModel

log = logging.getLogger("agent.voice")

MAX_BYTES = 12 * 1024 * 1024
MIME = {"m4a": "audio/mp4", "mp4": "audio/mp4", "aac": "audio/aac", "mp3": "audio/mpeg", "wav": "audio/wav",
        "ogg": "audio/ogg", "webm": "audio/webm", "3gp": "audio/3gpp"}


class VoiceIn(BaseModel):
    key: str
    ms: int | None = None  # the note's length, for the bubble


class VoiceError(ValueError):
    """A problem with the voice note: shown to the user."""


@cache
def _identity():
    import boto3

    return boto3.client("cognito-identity", region_name=os.environ.get("AWS_REGION", "ap-south-1"))


def identity_id(id_token: str | None) -> str:
    """The caller's Cognito identity id, proven by their ID token."""
    if not id_token:
        raise VoiceError("Sign in again to send voice notes.")
    provider = f"cognito-idp.{os.environ.get('AWS_REGION', 'ap-south-1')}.amazonaws.com/{os.environ['USER_POOL_ID']}"
    try:
        res = _identity().get_id(IdentityPoolId=os.environ["IDENTITY_POOL_ID"], Logins={provider: id_token})
    except Exception as e:
        log.warning("GetId failed: %s", e)
        raise VoiceError("Sign in again to send voice notes.") from None
    return res["IdentityId"]


def check_owner(key: str, identity: str) -> None:
    if not key.startswith(f"imports/{identity}/") or ".." in key:
        raise VoiceError("That voice note isn't yours to send.")


@cache
def _s3():
    import boto3

    return boto3.client("s3", region_name=os.environ.get("AWS_REGION", "ap-south-1"))


def _read(key: str) -> bytes:
    obj = _s3().get_object(Bucket=os.environ["IMPORT_BUCKET"], Key=key)
    if (obj.get("ContentLength") or 0) > MAX_BYTES:
        raise VoiceError("That voice note is too long. Keep it under a few minutes.")
    return obj["Body"].read()


SYSTEM = (
    "You transcribe voice notes sent to a cooking assistant in India. Write exactly what was said, in the language "
    "and script it was spoken in (Hinglish stays Hinglish, in Latin script). Keep dish names, ingredients and "
    "amounts exactly. No commentary."
)
SCHEMA = {
    "type": "object",
    "properties": {"transcript": {"type": "string", "description": "What was said. Empty if nothing audible."}},
    "required": ["transcript"],
}


def transcribe(key: str) -> str:
    from services.shared import llm as llms

    client = llms.llm("extract")
    if client is None or "audio" not in getattr(client, "accepts", ()):
        raise VoiceError("Voice notes aren't available right now. Please type instead.")
    ext = key.rsplit(".", 1)[-1].lower() if "." in key else ""
    out = client.structured(SYSTEM, "Transcribe this voice note.", SCHEMA, max_tokens=4000,
                            media=[llms.Media("audio", mime=MIME.get(ext, "audio/mp4"), data=_read(key))])
    return (out.get("transcript") or "").strip()


def spoken(text: str, transcript: str | None) -> str:
    """A message as the agent reads it: typed text, then what the voice note said."""
    if transcript is None:
        return text
    note = f"[voice note] {transcript or '(nothing audible)'}"
    return f"{text}\n{note}" if text else note
