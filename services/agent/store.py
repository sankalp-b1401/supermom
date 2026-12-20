"""Conversations and messages, written over AppSync with the Lambda's IAM role (so the app's subscriptions and
owner rules see them exactly like app-written records). Every call is bound to the verified user id."""

from __future__ import annotations

from datetime import datetime, timezone

from services.shared.appsync import gql

HISTORY = 20  # messages of history the agent sees (plan: "last 20 ChatMessages")
TITLE_CHARS = 60
VOICE_TITLE = "Voice note"  # a chat opened with a voice note, until its words are known

MSG_FIELDS = ("id conversationId role content cards { type data actionId state } voice { key ms transcript } "
              "interrupted createdAt")


class NotFound(Exception):
    """The conversation doesn't exist or isn't the caller's. The message is safe to show."""


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def title_from(text: str) -> str:
    t = " ".join(text.split())
    return t if len(t) <= TITLE_CHARS else t[: TITLE_CHARS - 1].rstrip() + "…"


def open_conversation(user_id: str, conversation_id: str | None, first_text: str) -> dict:
    """The caller's conversation, or a new one titled from the first message."""
    if conversation_id:
        conv = gql("query Q($id: ID!) { getConversation(id: $id) { id ownerId title lastMessageAt } }",
                   {"id": conversation_id})["getConversation"]
        if not conv or conv.get("ownerId") != user_id:
            raise NotFound("That conversation isn't here any more. Start a new one.")
        return conv
    return gql(
        "mutation M($in: CreateConversationInput!) { createConversation(input: $in) { id ownerId title lastMessageAt } }",
        {"in": {"ownerId": user_id, "title": title_from(first_text), "lastMessageAt": now_iso()}},
    )["createConversation"]


def rename(conversation_id: str, text: str) -> str:
    """Titles one of the caller's conversations (already checked by open_conversation) from this message."""
    title = title_from(text)
    gql("mutation M($in: UpdateConversationInput!) { updateConversation(input: $in) { id } }",
        {"in": {"id": conversation_id, "title": title}})
    return title


def history(conversation_id: str, limit: int = HISTORY) -> list[dict]:
    """The last `limit` messages, oldest first."""
    out = gql(
        f"""query Q($c: ID!, $n: Int) {{ messagesByConversation(conversationId: $c, sortDirection: DESC, limit: $n) {{
              items {{ {MSG_FIELDS} }} }} }}""",
        {"c": conversation_id, "n": limit},
    )["messagesByConversation"]["items"]
    return list(reversed([m for m in out if m]))


def add_message(user_id: str, conversation_id: str, role: str, content: str, *, cards: list | None = None,
                interrupted: bool = False, usage: dict | None = None, tool_trace: list | None = None,
                voice: dict | None = None) -> dict:
    import json

    msg = {
        "ownerId": user_id,
        "conversationId": conversation_id,
        "role": role,
        "content": content,
        "cards": cards or [],
        "interrupted": interrupted,
        "createdAt": now_iso(),
    }
    if voice:
        msg["voice"] = voice
    if usage:
        msg["usage"] = usage
    if tool_trace:
        msg["toolTrace"] = json.dumps(tool_trace)
    created = gql(
        f"mutation M($in: CreateChatMessageInput!) {{ createChatMessage(input: $in) {{ {MSG_FIELDS} }} }}",
        {"in": msg},
    )["createChatMessage"]
    gql("mutation M($in: UpdateConversationInput!) { updateConversation(input: $in) { id } }",
        {"in": {"id": conversation_id, "lastMessageAt": msg["createdAt"]}})
    return created


def mark_card(user_id: str, conversation_id: str | None, action_id: str, state: str,
              data: dict | None = None) -> bool:
    """Sets the state (and data, if given) of the card with this action, so it still shows as done when the chat is
    opened again."""
    import json

    change = {"state": state, **({"data": json.dumps(data)} if data is not None else {})}
    for m in reversed(history(conversation_id, 50) if conversation_id else []):
        cards = [c for c in m.get("cards") or [] if c]
        if not any(c.get("actionId") == action_id for c in cards):
            continue
        out = [{**{k: v for k, v in c.items() if v is not None},
                **(change if c.get("actionId") == action_id else {})} for c in cards]
        msg = gql("query Q($id: ID!) { getChatMessage(id: $id) { id ownerId } }", {"id": m["id"]})["getChatMessage"]
        if not msg or msg.get("ownerId") != user_id:
            return False
        gql(f"mutation M($in: UpdateChatMessageInput!) {{ updateChatMessage(input: $in) {{ {MSG_FIELDS} }} }}",
            {"in": {"id": m["id"], "cards": out}})
        return True
    return False
