"""Hands the cook's own recipe to the add-recipe agent (services/recipe_agent), which works in the background.

The same function the app calls to add a recipe starts the work and takes the answers, so the checks and limits are the
same too. The ADD_RECIPE card holds the ImportJob's id: the app follows the job on the card (its progress, its questions,
the finished draft), and `note` tells Supermom how it is going when the cook writes again.
"""

from __future__ import annotations

import json
import logging
import os

from services.shared.appsync import gql

log = logging.getLogger("agent")
JOB = "id ownerId status progressMessage recipeId error agentMessage agentTurn agentForm"


def _call(user_id: str, field: str, arguments: dict) -> dict:
    """→ the ImportJob. Raises ValueError with a message for the cook."""
    import boto3

    out = boto3.client("lambda").invoke(
        FunctionName=os.environ["IMPORT_FUNCTION"],
        Payload=json.dumps({"identity": {"sub": user_id}, "info": {"fieldName": field}, "arguments": arguments}).encode())
    body = json.loads(out["Payload"].read() or b"{}")
    if out.get("FunctionError"):
        if body.get("errorType") == "ValueError":
            raise ValueError(body["errorMessage"])
        raise RuntimeError(f"{field} failed: {str(body)[:300]}")
    return body


def start(user_id: str, *, text: str, link: str | None = None, page: str | None = None, again: bool = False) -> dict:
    """`page`: what the app read under a video (see sources.from_phone)."""
    source = {"sourceType": "ARTICLE", "url": link, "text": page} if link else {"sourceType": "TEXT", "text": text}
    return _call(user_id, "startImport", {**source, "force": again})


def answer(user_id: str, job: dict, text: str) -> dict:
    return _call(user_id, "replyToImport", {"jobId": job["id"], "turn": job.get("agentTurn"), "text": text})


def in_chat(user_id: str, history: list[dict]) -> dict | None:
    """The last recipe handed over in this chat, as it stands now."""
    for m in reversed(history):
        for c in m.get("cards") or []:
            data = c.get("data") if c and c.get("type") == "ADD_RECIPE" else None
            try:
                for _ in range(2):  # AWSJSON may come back encoded twice
                    data = json.loads(data) if isinstance(data, str) else data
                if not isinstance(data, dict) or not data.get("jobId"):
                    continue
                job = gql(f"query Q($id: ID!) {{ getImportJob(id: $id) {{ {JOB} }} }}", {"id": data["jobId"]})["getImportJob"]
            except Exception:  # noqa: BLE001 - the chat works without it
                log.exception("could not look up the recipe being added")
                return None
            return job if job and job.get("ownerId") == user_id else None
    return None


def note(job: dict | None) -> list[str]:
    if not job:
        return []
    status = job.get("status")
    if status == "NEEDS_INPUT":
        form = job.get("agentForm")
        try:
            form = json.loads(form) if isinstance(form, str) else form
        except ValueError:
            form = None
        asks = f" (a form asks for: {', '.join(str(r.get('label')) for r in form)})" if isinstance(form, list) and form else ""
        return [f"adding their recipe: waiting for the cook to answer \"{job.get('agentMessage')}\"{asks}"]
    if status == "READY":
        return [f"adding their recipe: done, a draft in their book to review. {job.get('progressMessage') or ''}".strip()]
    if status in ("NOT_A_RECIPE", "FAILED"):
        return [f"adding their recipe: it was not added. {job.get('error') or ''}".strip()]
    return ["adding their recipe: still being worked on, not finished yet"]
