"""Keeps the agent's inner workings out of its replies.

The prompt asks for it; this makes sure. The reply is passed on a sentence at a time, and a sentence that names one of
the agent's tools or their fields is left out. So is one it already said in this reply: the model tends to say it again
after a tool ran.
"""

from __future__ import annotations

import re

_END = re.compile(r"[.!?…:](?=\s)|\n")


class Screen:
    def __init__(self, names: list[str]):
        words = [*names, "recipe_id", "tool_code", "default_api", "tool call", "function call"]
        self._inner = re.compile(r"(?<![a-z_])(?:" + "|".join(re.escape(w) for w in words) + r")s?(?![a-z_])", re.I)
        self._held = ""
        self.hidden = 0
        self._said: set[str] = set()
        self._before: list[set[str]] = []  # sentences from before a tool ran

    def add(self, text: str) -> str:
        """More of the reply → what can be shown now."""
        self._held += text
        ends = [m.end() for m in _END.finditer(self._held)]
        if not ends:
            return ""
        ready, self._held = self._held[:ends[-1]], self._held[ends[-1]:]
        return self._clean(ready)

    def rest(self) -> str:
        """What is still held back: the reply is over, or a tool runs next."""
        ready, self._held = self._held, ""
        out = self._clean(ready)
        self._before = [set(s.split()) for s in self._said]
        return out

    def _clean(self, text: str) -> str:
        out, at = [], 0
        for end in [m.end() for m in _END.finditer(text)] + [len(text)]:
            part, at = text[at:end], end
            if self._inner.search(part):
                self.hidden += 1
                part = "\n" if part.endswith("\n") else ""
            words = " ".join(re.findall(r"\w+", part.lower()))
            if len(words) > 25:
                new = set(words.split())
                if words in self._said or len(new) >= 8 and any(len(new & old) >= 0.8 * len(new) for old in self._before):
                    part = ""
                self._said.add(words)
            out.append(part)
        return "".join(out)
