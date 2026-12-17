"""P3-4: the Bedrock Guardrail, applied around any model with ApplyGuardrail (amplify/backend.ts defines it).

- check_input(text): before the model sees a message. Blocked → Supermom's friendly refusal, no model call.
- check_output(text): on the finished reply. Blocked → the reply is replaced (the app swaps the bubble's text).

Fails open: if the guardrail isn't configured or the call errors, the turn goes ahead (logged), so a Bedrock outage
never takes the chat down. The model's own safety settings (Gemini) and the system prompt still apply.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass, field
from functools import cache

log = logging.getLogger("agent.guard")
MAX_CHARS = 20_000  # ApplyGuardrail's limit per call is generous; replies are capped far below this anyway


@dataclass
class Verdict:
    blocked: bool = False
    message: str | None = None  # the guardrail's blocked messaging, shown instead
    reasons: list[str] = field(default_factory=list)  # "content:VIOLENCE", "topic:Food tampering", …
    checked: bool = False  # False when the guardrail was skipped (not configured, or the call failed)


@cache
def _client():
    import boto3

    return boto3.client("bedrock-runtime", region_name=os.environ.get("AWS_REGION", "ap-south-1"))


def enabled() -> bool:
    return bool(os.environ.get("GUARDRAIL_ID"))


def _check(text: str, source: str) -> Verdict:
    if not enabled() or not text.strip():
        return Verdict()
    try:
        res = _client().apply_guardrail(
            guardrailIdentifier=os.environ["GUARDRAIL_ID"],
            guardrailVersion=os.environ.get("GUARDRAIL_VERSION", "DRAFT"),
            source=source,
            content=[{"text": {"text": text[:MAX_CHARS]}}],
        )
    except Exception:
        log.exception("guardrail check failed (%s); letting it through", source)
        return Verdict()
    if res.get("action") != "GUARDRAIL_INTERVENED":
        return Verdict(checked=True)
    reasons = _reasons(res.get("assessments") or [])
    if not reasons:
        # Intervened but nothing blocking (only detections with action NONE): let it through.
        return Verdict(checked=True)
    outs = res.get("outputs") or []
    message = (outs[0].get("text") if outs else None) or None
    log.info("guardrail blocked %s: %s", source, ", ".join(reasons))
    return Verdict(blocked=True, message=message, reasons=reasons, checked=True)


def _reasons(assessments: list[dict]) -> list[str]:
    out = []
    for a in assessments:
        for f in (a.get("contentPolicy") or {}).get("filters") or []:
            if f.get("action") == "BLOCKED":
                out.append(f"content:{f.get('type')}")
        for t in (a.get("topicPolicy") or {}).get("topics") or []:
            if t.get("action") == "BLOCKED":
                out.append(f"topic:{t.get('name')}")
        for w in ((a.get("wordPolicy") or {}).get("customWords") or []) + (
            (a.get("wordPolicy") or {}).get("managedWordLists") or []
        ):
            if w.get("action") == "BLOCKED":
                out.append("word")
    return out


def check_input(text: str) -> Verdict:
    return _check(text, "INPUT")


def check_output(text: str) -> Verdict:
    return _check(text, "OUTPUT")
