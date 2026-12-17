"""The agent's model, chosen by the same switch as the rest of the backend (services/shared/llm.py):

- AI_PROVIDER = gemini (default while Bedrock access is pending) | bedrock
- AI_AGENT_MODEL overrides the model id. Defaults: gemini-3.1-flash-lite (Gemini), and Claude Haiku 5.5 through the
  global inference profile (Bedrock) to stay within the AWS credits; the plan's Opus 5.5 is one env change away.
- GEMINI_API_KEY for Gemini; Bedrock uses the Lambda role.
"""

from __future__ import annotations

import os

DEFAULTS = {
    "gemini": "gemini-3.1-flash-lite",
    "bedrock": "global.anthropic.claude-haiku-5-5",
}
MAX_OUTPUT_TOKENS = 1500
# Gemini's own filters, a second layer under the Bedrock Guardrail (services/agent/guard.py). Medium and above is
# Google's default for most categories; set explicitly so it can't drift. Cooking talk ("kill the heat") is unaffected.
SAFETY = [
    {"category": c, "threshold": "BLOCK_MEDIUM_AND_ABOVE"}
    for c in ("HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT",
              "HARM_CATEGORY_DANGEROUS_CONTENT")
]
TEMPERATURE = 0.5


def provider() -> str:
    return os.environ.get("AI_PROVIDER", "gemini").lower()


def model_id(prov: str | None = None) -> str:
    prov = prov or provider()
    return os.environ.get("AI_AGENT_MODEL") or DEFAULTS[prov]


def build():
    prov = provider()
    if prov == "gemini":
        from strands.models.gemini import GeminiModel

        key = os.environ.get("GEMINI_API_KEY")
        if not key:
            raise RuntimeError("GEMINI_API_KEY is not set")
        return GeminiModel(
            client_args={"api_key": key},
            model_id=model_id(prov),
            params={
                "temperature": TEMPERATURE,
                "max_output_tokens": MAX_OUTPUT_TOKENS,
                "thinking_config": {"thinking_level": os.environ.get("AI_THINKING", "low")},
                "safety_settings": SAFETY,
            },
        )
    if prov == "bedrock":
        from strands.models.bedrock import BedrockModel
        from strands.models.model import CacheConfig

        return BedrockModel(
            model_id=model_id(prov),
            region_name=os.environ.get("AI_REGION", os.environ.get("AWS_REGION", "ap-south-1")),
            max_tokens=MAX_OUTPUT_TOKENS,
            cache_config=CacheConfig(strategy="auto"),  # caches the static system prompt and tool specs
        )
    raise RuntimeError(f"AI_PROVIDER={prov} has no agent model")
