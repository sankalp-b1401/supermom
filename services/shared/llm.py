"""The only code that knows about AI providers (plan §4, ModelFactory).

- `LlmClient.structured(system, prompt, schema, media=[...])` → a dict matching `schema` (JSON Schema).
  `media` attaches photos, audio or a YouTube link (see `Media`); `client.accepts` says which kinds a provider
  reads directly: Gemini reads all three, Claude on Bedrock reads images (audio goes through Transcribe and
  YouTube through captions + description instead, see services/importer).
- `Embedder.embed(text)` → a vector.

The switch (environment variables):
- AI_PROVIDER = gemini (default while Bedrock access is pending) | bedrock | none
- AI_EMBED_PROVIDER = gemini | bedrock (defaults to AI_PROVIDER)
- AI_EXTRACT_MODEL / AI_EMBED_MODEL override the model ids per provider (defaults below).
- AI_THINKING = low (default) | medium | high: Gemini thinking level. With flash-lite a recipe takes 2–4 s.
- GEMINI_API_KEY for Gemini. Bedrock uses the AWS credentials of the caller (the Lambda role).

Vectors from different embedding models can't be compared, so stored food vectors record their model, and the
matcher only uses them when the active embedder is the same model (re-run the embed step after switching).
Gemini is called over plain HTTPS (urllib), so the Lambda needs no extra packages.
"""

from __future__ import annotations

import json
import logging
import os
from functools import cache
from typing import Any, Protocol

log = logging.getLogger(__name__)

REGION = os.environ.get("AI_REGION", os.environ.get("AWS_REGION", "ap-south-1"))
DEFAULT_MODELS = {
    "bedrock": {"extract": "global.anthropic.claude-haiku-5-5", "embed": "amazon.titan-embed-text-v2:0"},
    "gemini": {"extract": "gemini-3.1-flash-lite", "embed": "gemini-embedding-2"},
}
EMBED_DIMS = int(os.environ.get("AI_EMBED_DIMS", "256"))
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models"


def provider() -> str:
    return os.environ.get("AI_PROVIDER", "gemini").lower()


def embed_provider() -> str:
    return os.environ.get("AI_EMBED_PROVIDER", provider()).lower()


def model_for(role: str, prov: str) -> str:
    env = os.environ.get("AI_EXTRACT_MODEL" if role == "extract" else "AI_EMBED_MODEL")
    return env or DEFAULT_MODELS[prov][role]


class LlmError(RuntimeError):
    pass


class Media(dict):
    """An attachment: Media(kind="image"|"audio", mime="image/jpeg", data=b"...") or
    Media(kind="youtube", uri="https://www.youtube.com/watch?v=..."), `seconds` for only its beginning."""

    def __init__(self, kind: str, mime: str | None = None, data: bytes | None = None, uri: str | None = None,
                 seconds: int | None = None):
        super().__init__(kind=kind, mime=mime, data=data, uri=uri, seconds=seconds)


class LlmClient(Protocol):
    accepts: frozenset[str]

    def structured(self, system: str, prompt: str, schema: dict, tool_name: str = "answer",
                   max_tokens: int = 4000, media: list[Media] | None = None) -> dict: ...


class Embedder(Protocol):
    def embed(self, text: str) -> list[float]: ...


@cache
def _bedrock():
    import boto3
    from botocore.config import Config

    return boto3.client("bedrock-runtime", region_name=REGION,
                        config=Config(retries={"max_attempts": 4, "mode": "adaptive"}, read_timeout=60))


class BedrockLlm:
    """Claude on Bedrock through the Converse API. The answer comes back as the input of a tool call, which
    Bedrock checks against the JSON schema."""

    accepts = frozenset({"image"})

    def __init__(self, model_id: str | None = None):
        model_id = model_id or model_for("extract", "bedrock")
        self.model_id = model_id
        self.usage = {"inputTokens": 0, "outputTokens": 0, "calls": 0}

    def structured(self, system: str, prompt: str, schema: dict, tool_name: str = "answer",
                   max_tokens: int = 4000, media: list[Media] | None = None) -> dict:
        content: list[dict] = []
        for m in media or []:
            if m["kind"] not in self.accepts:
                raise LlmError(f"Bedrock can't read {m['kind']} directly.")
            fmt = (m["mime"] or "image/jpeg").split("/")[-1].replace("jpg", "jpeg")
            content.append({"image": {"format": fmt, "source": {"bytes": m["data"]}}})
        content.append({"text": prompt})
        res = _bedrock().converse(
            modelId=self.model_id,
            system=[{"text": system}],
            messages=[{"role": "user", "content": content}],
            toolConfig={
                "tools": [{"toolSpec": {"name": tool_name, "description": "Return the result.",
                                        "inputSchema": {"json": schema}}}],
                # Forcing a specific tool is rejected by the newest Claude models; "auto" plus a clear
                # instruction is the supported pattern.
                "toolChoice": {"auto": {}},
            },
            inferenceConfig={"maxTokens": max_tokens},
        )
        u = res.get("usage", {})
        self.usage["inputTokens"] += u.get("inputTokens", 0)
        self.usage["outputTokens"] += u.get("outputTokens", 0)
        self.usage["calls"] += 1
        if res.get("stopReason") == "max_tokens":
            raise LlmError("The model ran out of room before finishing its answer.")
        for block in res["output"]["message"]["content"]:
            if "toolUse" in block and block["toolUse"]["name"] == tool_name:
                return block["toolUse"]["input"]
        # Fallback: a JSON object written as text.
        text = "".join(b.get("text", "") for b in res["output"]["message"]["content"])
        start, end = text.find("{"), text.rfind("}")
        if start >= 0 and end > start:
            try:
                return json.loads(text[start:end + 1])
            except json.JSONDecodeError:
                pass
        raise LlmError(f"No structured answer (stop reason {res.get('stopReason')}).")


class TitanEmbedder:
    def embed_many(self, texts: list[str]) -> list[list[float]]:
        return [self.embed(t) for t in texts]

    def __init__(self, model_id: str | None = None, dims: int = EMBED_DIMS):
        self.model_id, self.dims = model_id or model_for("embed", "bedrock"), dims
        self.tokens = 0

    def embed(self, text: str) -> list[float]:
        body = json.dumps({"inputText": text, "dimensions": self.dims, "normalize": True})
        res = _bedrock().invoke_model(modelId=self.model_id, body=body, contentType="application/json",
                                      accept="application/json")
        out = json.loads(res["body"].read())
        self.tokens += out.get("inputTextTokenCount", 0)
        return out["embedding"]


def _gemini_post(model: str, method: str, body: dict, timeout: int = 90) -> dict:
    import urllib.error
    import urllib.request

    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise LlmError("GEMINI_API_KEY is not set.")
    req = urllib.request.Request(f"{GEMINI_URL}/{model}:{method}", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "x-goog-api-key": key})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return json.loads(res.read())
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:300]
            if e.code in (429, 500, 503) and attempt < 3:
                import time

                time.sleep(30 * (attempt + 1) if e.code == 429 else 2 ** attempt)  # free tier: per-minute quota
                continue
            raise LlmError(f"Gemini {e.code}: {detail}") from None
        except (TimeoutError, urllib.error.URLError) as e:  # slow answer or network blip: one more try
            if attempt < (2 if timeout <= 20 else 1):
                continue
            raise LlmError(f"Gemini did not answer in time ({e}).") from None
    raise LlmError("Gemini did not answer.")


def _gemini_schema(s: dict) -> dict:
    """JSON Schema → Gemini's OpenAPI-style schema (upper-case types, `nullable` instead of type lists)."""
    out: dict = {}
    t = s.get("type")
    if isinstance(t, list):
        non_null = [x for x in t if x != "null"]
        out["nullable"] = "null" in t
        t = non_null[0] if non_null else "string"
    if t:
        out["type"] = t.upper()
    if "enum" in s:
        out["enum"] = [v for v in s["enum"] if v is not None]
        out["type"] = "STRING"
    if "properties" in s:
        out["properties"] = {k: _gemini_schema(v) for k, v in s["properties"].items()}
    if "required" in s:
        out["required"] = s["required"]
    if "items" in s:
        out["items"] = _gemini_schema(s["items"])
    return out


class GeminiLlm:
    accepts = frozenset({"image", "audio", "youtube"})

    def __init__(self, model_id: str | None = None):
        self.model_id = model_id or model_for("extract", "gemini")
        self.usage = {"inputTokens": 0, "outputTokens": 0, "calls": 0}

    def structured(self, system: str, prompt: str, schema: dict, tool_name: str = "answer",
                   max_tokens: int = 4000, media: list[Media] | None = None) -> dict:
        import base64

        parts: list[dict] = []
        for m in media or []:
            if m["kind"] == "youtube":
                clip = {"videoMetadata": {"endOffset": f"{m['seconds']}s"}} if m.get("seconds") else {}
                parts.append({"fileData": {"fileUri": m["uri"], "mimeType": "video/*"}, **clip})
            else:  # inline: fine for photos and voice notes (request limit ~20 MB)
                parts.append({"inlineData": {"mimeType": m["mime"], "data": base64.b64encode(m["data"]).decode()}})
        parts.append({"text": prompt})
        # A video takes longer to read. A short answer to text takes 1 to 6 s: now and then none comes, and asking again works.
        timeout = 240 if any(m["kind"] == "youtube" for m in media or []) else 90 if media or max_tokens > 4000 else 20
        res = _gemini_post(self.model_id, "generateContent", {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": {"responseMimeType": "application/json", "responseSchema": _gemini_schema(schema),
                                 "maxOutputTokens": max_tokens, "temperature": 0,
                                 "thinkingConfig": {"thinkingLevel": os.environ.get("AI_THINKING", "low")}},
        }, timeout=timeout)
        u = res.get("usageMetadata", {})
        self.usage["inputTokens"] += u.get("promptTokenCount", 0)
        self.usage["outputTokens"] += u.get("candidatesTokenCount", 0) + u.get("thoughtsTokenCount", 0)
        self.usage["calls"] += 1
        cands = res.get("candidates") or []
        if not cands:
            raise LlmError(f"Gemini returned no answer ({res.get('promptFeedback')}).")
        if cands[0].get("finishReason") == "MAX_TOKENS":
            raise LlmError("The model ran out of room before finishing its answer.")
        text = "".join(p.get("text", "") for p in cands[0].get("content", {}).get("parts", []) if not p.get("thought"))
        try:
            return json.loads(text)
        except json.JSONDecodeError as e:
            raise LlmError(f"Gemini answer was not valid JSON: {e}") from None


class GeminiEmbedder:
    def __init__(self, model_id: str | None = None, dims: int = EMBED_DIMS):
        self.model_id, self.dims = model_id or model_for("embed", "gemini"), dims
        self.tokens = 0

    def embed(self, text: str) -> list[float]:
        return self.embed_many([text])[0]

    def embed_many(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        for i in range(0, len(texts), 50):
            chunk = texts[i:i + 50]
            res = _gemini_post(self.model_id, "batchEmbedContents", {"requests": [
                {"model": f"models/{self.model_id}", "content": {"parts": [{"text": t}]},
                 "taskType": "SEMANTIC_SIMILARITY", "outputDimensionality": self.dims} for t in chunk]})
            out.extend(e["values"] for e in res["embeddings"])
        return out


class FakeLlm:
    """Replays canned answers (tests, and running without AI access). `answers` maps a prompt substring to
    the dict to return; `default` is returned when nothing matches."""

    accepts = frozenset({"image", "audio", "youtube"})

    def __init__(self, answers: dict[str, Any] | None = None, default: dict | None = None):
        self.answers = answers or {}
        self.default = default
        self.calls: list[str] = []
        self.media: list[list[Media]] = []

    def structured(self, system: str, prompt: str, schema: dict, tool_name: str = "answer",
                   max_tokens: int = 4000, media: list[Media] | None = None) -> dict:
        self.calls.append(prompt)
        self.media.append(list(media or []))
        for key, value in self.answers.items():
            if key in prompt:
                return value(prompt) if callable(value) else value
        if self.default is not None:
            return self.default
        raise LlmError("FakeLlm has no answer for this prompt.")


def llm(role: str = "extract") -> LlmClient | None:
    prov = provider()
    if prov == "bedrock":
        return BedrockLlm()
    if prov == "gemini":
        return GeminiLlm()
    if prov in ("none", "off", "fake"):
        return None
    raise LlmError(f"AI_PROVIDER={prov} is not supported.")


def embedder() -> Embedder | None:
    prov = embed_provider()
    if prov == "bedrock":
        return TitanEmbedder()
    if prov == "gemini":
        return GeminiEmbedder()
    return None
