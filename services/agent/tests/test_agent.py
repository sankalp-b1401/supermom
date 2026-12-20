"""Agent API (P3-1): auth, limits, streaming and persistence, all offline. Needs fastapi, httpx and pyjwt[crypto]
(see services/agent/requirements.txt); skipped when they aren't installed."""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
jwt = pytest.importorskip("jwt")

from botocore.exceptions import ClientError  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from services.agent import app as api  # noqa: E402
from services.agent import auth, quota, store, turn  # noqa: E402

POOL, CLIENT = "ap-south-1_TEST", "client123"


@pytest.fixture(autouse=True)
def env(monkeypatch):
    monkeypatch.setenv("USER_POOL_ID", POOL)
    monkeypatch.setenv("USER_POOL_CLIENT_ID", CLIENT)
    monkeypatch.setenv("AWS_REGION", "ap-south-1")
    monkeypatch.setattr(api, "load_secrets", lambda: None)


# ───────────── JWT ─────────────

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER = rsa.generate_private_key(public_exponent=65537, key_size=2048)


class FakeJwks:
    def __init__(self, key):
        self.key = key

    def get_signing_key_from_jwt(self, token):
        return type("K", (), {"key": self.key.public_key()})()


def token(key=KEY, **over):
    now = int(time.time())
    claims = {"sub": "user-1", "username": "u1", "token_use": "access", "client_id": CLIENT,
              "iss": f"https://cognito-idp.ap-south-1.amazonaws.com/{POOL}", "iat": now, "exp": now + 600, **over}
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, key, algorithm="RS256", headers={"kid": "k1"})


@pytest.fixture
def jwks(monkeypatch):
    monkeypatch.setattr(auth, "_jwks", lambda: FakeJwks(KEY))


def test_valid_access_token(jwks):
    c = auth.verify(f"Bearer {token()}")
    assert c.user_id == "user-1"


@pytest.mark.parametrize("bad", [
    None, "", "Basic abc", "Bearer not-a-jwt",
])
def test_missing_or_malformed(jwks, bad):
    with pytest.raises(auth.AuthError):
        auth.verify(bad)


@pytest.mark.parametrize("over", [
    {"exp": int(time.time()) - 120},              # expired
    {"token_use": "id"},                           # an ID token, not an access token
    {"client_id": "someone-elses-app"},            # another app client
    {"iss": "https://cognito-idp.ap-south-1.amazonaws.com/other-pool"},
    {"sub": None},
])
def test_rejected_claims(jwks, over):
    with pytest.raises(auth.AuthError):
        auth.verify(f"Bearer {token(**over)}")


def test_wrong_signature(jwks):
    with pytest.raises(auth.AuthError):
        auth.verify(f"Bearer {token(key=OTHER)}")


def test_alg_none_rejected(jwks):
    unsigned = jwt.encode({"sub": "x", "token_use": "access", "client_id": CLIENT}, None, algorithm="none")
    with pytest.raises(auth.AuthError):
        auth.verify(f"Bearer {unsigned}")


# ───────────── quota ─────────────

class FakeTable:
    def __init__(self, used=0):
        self.used, self.calls = used, []

    def update_item(self, **kw):
        self.calls.append(kw)
        if self.used >= kw["ExpressionAttributeValues"][":max"]:
            raise ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "UpdateItem")
        self.used += 1
        return {"Attributes": {"messages": self.used}}


def test_quota_counts_and_stops():
    t = FakeTable(used=quota.DAILY_MESSAGES - 2)
    assert quota.take_message("u", table=t).remaining == 1
    assert quota.take_message("u", table=t).remaining == 0
    with pytest.raises(quota.QuotaExceeded):
        quota.take_message("u", table=t)


def test_quota_record_shape():
    t = FakeTable()
    now = datetime(2026, 12, 16, 20, 0, tzinfo=timezone.utc)  # 01:30 on the 17th in India
    quota.take_message("user-1", now=now, table=t)
    kw = t.calls[0]
    assert kw["Key"] == {"id": "user-1#2026-12-17"}
    v = kw["ExpressionAttributeValues"]
    assert v[":o"] == "user-1" and v[":tn"] == "UsageCounter" and v[":d"] == "2026-12-17"
    assert v[":ttl"] == int(now.timestamp()) + 2 * 86400


def test_other_dynamodb_errors_surface():
    class Boom(FakeTable):
        def update_item(self, **kw):
            raise ClientError({"Error": {"Code": "ProvisionedThroughputExceededException"}}, "UpdateItem")

    with pytest.raises(ClientError):
        quota.take_message("u", table=Boom())


# ───────────── /chat ─────────────

class Fakes:
    def __init__(self, monkeypatch, *, quota_left=True, conv_owner="user-1"):
        self.saved: list[dict] = []
        self.conv_owner = conv_owner
        monkeypatch.setattr(auth, "verify", self.verify)
        monkeypatch.setattr(quota, "take_message", self.take if quota_left else self.over)
        monkeypatch.setattr(store, "open_conversation", self.open)
        monkeypatch.setattr(store, "history", lambda cid, limit=20: [{"role": "USER", "content": "earlier"}])
        monkeypatch.setattr(store, "add_message", self.add)
        monkeypatch.setattr(store, "rename", lambda cid, text: store.title_from(text))

    def verify(self, header):
        if header != "Bearer good":
            raise auth.AuthError("Sign in to chat with Supermom.")
        return auth.Caller("user-1", "u1")

    def take(self, uid):
        return quota.Usage(used=5)

    def over(self, uid):
        raise quota.QuotaExceeded("That's all 60 messages for today.")

    def open(self, uid, cid, text):
        if cid and self.conv_owner != uid:
            raise store.NotFound("That conversation isn't here any more.")
        return {"id": cid or "conv-new", "ownerId": uid, "title": store.title_from(text)}

    def add(self, uid, cid, role, content, **kw):
        self.saved.append({"uid": uid, "cid": cid, "role": role, "content": content, **kw})
        return {"id": f"m{len(self.saved)}"}


def events(res) -> list[tuple[str, dict]]:
    out = []
    for block in res.text.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.splitlines())
        out.append((lines["event"], json.loads(lines["data"])))
    return out


def client():
    return TestClient(api.app)


def test_chat_streams_and_saves(monkeypatch):
    f = Fakes(monkeypatch)
    reply_text = "Try besan chilla."

    def fake_run(t):
        yield {"type": "tool_status", "text": "Checking your recipe book…"}
        for w in ["Try ", "besan ", "chilla."]:
            yield {"type": "text", "delta": w}
        yield {"type": "card", "card": {"type": "RECIPE_SUGGESTION", "data": {"recipeId": "r1"}}}
        yield {"type": "final", "content": reply_text, "cards": [{"type": "RECIPE_SUGGESTION", "data": "{}"}],
               "usage": {"inputTokens": 1, "outputTokens": 2, "cachedInputTokens": 0}, "trace": [{"tool": "x"}]}

    monkeypatch.setattr(api.turn, "run", fake_run)
    res = client().post("/chat", json={"text": "  I have 30 minutes for breakfast "}, headers={"Authorization": "Bearer good"})
    assert res.status_code == 200 and res.headers["content-type"].startswith("text/event-stream")
    evs = events(res)
    assert evs[0] == ("meta", {"conversationId": "conv-new", "title": "I have 30 minutes for breakfast", "remaining": quota.DAILY_MESSAGES - 5})
    assert evs[-1] == ("done", {"messageId": "m2"})
    reply = "".join(d["delta"] for e, d in evs if e == "text")
    assert reply == reply_text
    assert ("tool_status", {"text": "Checking your recipe book…"}) in evs
    assert ("card", {"card": {"type": "RECIPE_SUGGESTION", "data": {"recipeId": "r1"}}}) in evs
    assert [m["role"] for m in f.saved] == ["USER", "ASSISTANT"]
    assert f.saved[0]["content"] == "I have 30 minutes for breakfast"
    assert f.saved[1]["content"] == reply_text and all(m["uid"] == "user-1" for m in f.saved)
    assert f.saved[1]["tool_trace"] == [{"tool": "x"}] and f.saved[1]["usage"]["outputTokens"] == 2


def test_existing_conversation_gets_history(monkeypatch):
    Fakes(monkeypatch)
    seen = {}

    def fake_run(t):
        seen["history"] = t.history
        yield {"type": "final", "content": "ok", "cards": [], "usage": None}

    monkeypatch.setattr(turn, "run", fake_run)
    res = client().post("/chat", json={"text": "hi", "conversationId": "c1"}, headers={"Authorization": "Bearer good"})
    assert events(res)[0][1]["conversationId"] == "c1"
    assert seen["history"] == [{"role": "USER", "content": "earlier"}]


@pytest.mark.parametrize("headers,body,status", [
    ({}, {"text": "hi"}, 401),
    ({"Authorization": "Bearer forged"}, {"text": "hi"}, 401),
    ({"Authorization": "Bearer good"}, {"text": "   "}, 400),
    ({"Authorization": "Bearer good"}, {"text": "x" * (quota.MAX_CHARS + 1)}, 413),
])
def test_rejections_before_stream(monkeypatch, headers, body, status):
    f = Fakes(monkeypatch)
    res = client().post("/chat", json=body, headers=headers)
    assert res.status_code == status and res.json()["error"]
    assert f.saved == []


def test_quota_429(monkeypatch):
    f = Fakes(monkeypatch, quota_left=False)
    res = client().post("/chat", json={"text": "hi"}, headers={"Authorization": "Bearer good"})
    assert res.status_code == 429 and "60" in res.json()["error"]
    assert f.saved == []


def test_someone_elses_conversation_404(monkeypatch):
    f = Fakes(monkeypatch, conv_owner="intruder")
    res = client().post("/chat", json={"text": "hi", "conversationId": "theirs"}, headers={"Authorization": "Bearer good"})
    assert res.status_code == 404 and f.saved == []


def test_failed_turn_saves_partial_and_reports(monkeypatch):
    f = Fakes(monkeypatch)

    def broken(t):
        yield {"type": "text", "delta": "Let me check"}
        raise RuntimeError("model fell over")

    monkeypatch.setattr(turn, "run", broken)
    evs = events(client().post("/chat", json={"text": "hi"}, headers={"Authorization": "Bearer good"}))
    assert [e for e, _ in evs] == ["meta", "text", "error"]
    assert f.saved[-1]["content"] == "Let me check" and f.saved[-1]["interrupted"] is True


def test_title_trimmed():
    assert store.title_from("a  b\nc") == "a b c"
    long = store.title_from("word " * 40)
    assert len(long) <= store.TITLE_CHARS and long.endswith("…")


def test_health():
    assert client().get("/health").json() == {"ok": True}


# ───── voice notes ─────

def _voice_fakes(monkeypatch):
    from services.agent import voice
    f = Fakes(monkeypatch)
    monkeypatch.setattr(voice, "identity_id", lambda tok: "ap-south-1:me" if tok == "idtok" else (_ for _ in ()).throw(
        voice.VoiceError("Sign in again to send voice notes.")))
    monkeypatch.setattr(voice, "transcribe", lambda key: "mom wala dal tadka kaise banaun")
    return f


@pytest.mark.parametrize("key,token", [
    ("imports/ap-south-1:other/v.m4a", "idtok"),  # someone else's folder
    ("imports/ap-south-1:me/../other/v.m4a", "idtok"),
    ("imports/ap-south-1:me/v.m4a", None),  # no ID token
])
def test_voice_note_must_be_the_callers_own(monkeypatch, key, token):
    f = _voice_fakes(monkeypatch)
    hdr = {"Authorization": "Bearer good", **({"X-Id-Token": token} if token else {})}
    res = client().post("/chat", json={"voice": {"key": key, "ms": 3000}}, headers=hdr)
    assert res.status_code == 400 and res.json()["error"] and f.saved == []


def test_voice_note_is_transcribed_saved_and_heard(monkeypatch):
    f = _voice_fakes(monkeypatch)
    seen = {}

    def fake_run(t):
        seen["text"] = t.text
        yield {"type": "final", "content": "Here's how…", "cards": [], "usage": None}

    monkeypatch.setattr(turn, "run", fake_run)
    key = "imports/ap-south-1:me/v.m4a"
    evs = events(client().post("/chat", json={"voice": {"key": key, "ms": 3000}},
                               headers={"Authorization": "Bearer good", "X-Id-Token": "idtok"}))
    assert [e for e, _ in evs] == ["meta", "tool_status", "transcript", "meta", "done"]
    assert evs[0][1]["title"] == "Voice note"
    assert evs[3][1]["title"] == "mom wala dal tadka kaise banaun"
    assert evs[2][1] == {"text": "mom wala dal tadka kaise banaun"}
    assert seen["text"] == "[voice note] mom wala dal tadka kaise banaun"
    assert f.saved[0]["role"] == "USER" and f.saved[0]["voice"] == {
        "key": key, "ms": 3000, "transcript": "mom wala dal tadka kaise banaun"}


def test_voice_chat_is_titled_from_the_first_words_heard(monkeypatch):
    named = {}
    monkeypatch.setattr(store, "gql", lambda q, v: named.update(v["in"]) or {})
    silent = {"role": "USER", "content": "", "voice": {"transcript": ""}}
    said = {"role": "USER", "content": "", "voice": {"transcript": "guests aa rahe hain"}}
    assert api._rename("c1", [silent, {"role": "ASSISTANT", "content": "Try again?"}, said]) == "guests aa rahe hain"
    assert named == {"id": "c1", "title": "guests aa rahe hain"}
    assert api._rename("c1", [silent]) is None
    monkeypatch.setattr(store, "gql", lambda q, v: 1 / 0)
    assert api._rename("c1", [said]) is None


def test_voice_notes_in_history():
    msgs = turn.history_messages([
        {"role": "USER", "content": "", "voice": {"transcript": "dal kaise banaun"}},
        {"role": "ASSISTANT", "content": "Like this."},
    ])
    assert msgs[0]["content"][0]["text"] == "[voice note] dal kaise banaun"


# ───────────── cards and share links ─────────────

def test_card_answers(monkeypatch):
    Fakes(monkeypatch)
    seen = []

    def confirm(uid, aid, meals=None):
        seen.append((uid, aid))
        if aid == "old":
            raise api.actions.ActionGone("This card has expired.")
        if aid == "odd":
            raise ValueError("Share out all of the Rotis first.")
        if aid == "bad":
            raise RuntimeError("AppSync: secret detail")
        return {"state": "CONFIRMED", "log": {"id": aid}}

    monkeypatch.setattr(api.actions, "confirm", confirm)
    c, good = client(), {"Authorization": "Bearer good"}
    assert c.post("/actions/a1/confirm").status_code == 401 and seen == []
    assert c.post("/actions/a1/confirm", headers=good).json()["state"] == "CONFIRMED" and seen == [("user-1", "a1")]
    assert c.post("/actions/old/confirm", headers=good).status_code == 410
    assert c.post("/actions/odd/confirm", headers=good, json={"meals": {"LUNCH": [1]}}).status_code == 400
    res = c.post("/actions/bad/confirm", headers=good)
    assert res.status_code == 500 and "secret" not in res.text
    assert c.post("/actions/a1/delete", headers=good).status_code == 422


def test_share_page_only_takes_real_codes():
    res = client().get("/r/Ab3dEf9h")
    assert res.status_code == 200 and 'href="supermom://r/Ab3dEf9h"' in res.text
    assert '<b id="code">Ab3dEf9h</b>' in res.text and "{{" not in res.text.split("</style>")[1]
    assert "'sha256-" in res.headers["content-security-policy"]
    assert client().get("/r/%3Cscript%3E").status_code == 404
