"""A scripted model for the Strands loop, so tests run the real agent without AI."""

from __future__ import annotations

import json

from strands.models.model import Model


class ScriptedModel(Model):
    """Each entry of `script` is one answer: a list of (tool, args) calls, or a string of plain text.
    After the script runs out it answers with text."""

    def __init__(self, script):
        self.script, self.config, self.seen = list(script), {}, []

    def update_config(self, **kw):
        self.config.update(kw)

    def get_config(self):
        return self.config

    async def structured_output(self, *a, **k):  # pragma: no cover
        raise NotImplementedError

    async def stream(self, messages, tool_specs=None, system_prompt=None, **kw):
        self.seen.append(json.loads(json.dumps(messages)))
        self.tools = [t["name"] for t in tool_specs or []]
        step = self.script.pop(0) if self.script else "done"
        if isinstance(step, Exception):
            raise step
        yield {"messageStart": {"role": "assistant"}}
        if isinstance(step, str):
            yield {"contentBlockDelta": {"delta": {"text": step}}}
            yield {"contentBlockStop": {}}
            yield {"messageStop": {"stopReason": "end_turn"}}
        else:
            for n, (name, args) in enumerate(step):
                yield {"contentBlockStart": {"start": {"toolUse": {"toolUseId": f"t{len(self.seen)}-{n}",
                                                                   "name": name}}}}
                yield {"contentBlockDelta": {"delta": {"toolUse": {"input": json.dumps(args)}}}}
                yield {"contentBlockStop": {}}
            yield {"messageStop": {"stopReason": "tool_use"}}
        yield {"metadata": {"usage": {"inputTokens": 10, "outputTokens": 5, "totalTokens": 15},
                            "metrics": {"latencyMs": 1}}}

    def results(self) -> list[dict]:
        """Every tool result the model was shown, in order."""
        return [json.loads(c["toolResult"]["content"][0]["text"]) if c["toolResult"]["content"][0]["text"][:1] == "{"
                else {"text": c["toolResult"]["content"][0]["text"]}
                for m in (self.seen[-1] if self.seen else []) for c in m["content"] if "toolResult" in c]
