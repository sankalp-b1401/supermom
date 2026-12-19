"""Scores add-recipe on cases.py: the earlier version (one AI call, at most 3 questions) against the agent.

This calls the real AI (GEMINI_API_KEY in the environment) and costs a little; it touches no AWS and saves no recipe.

    $env:PYTHONPATH="<strands packages>;."; python -m services.recipe_agent.evals.score --version both --rpm N --tpm N --rpd N

Options: --version classic | agent | both, --only <text in the case id>, --out <file.json> for every message and draft.

--rpm, --tpm and --rpd are the key's own limits, with no default: Google doesn't publish them, they are shown per project
at https://aistudio.google.com/rate-limit. The run stays under them (every call and retry counts) and stops before --rpd.
"""

from __future__ import annotations

import argparse
import json
import time
import re
from collections import defaultdict, deque

from services.importer import answer as answers
from services.importer import draft as drafts
from services.importer.sources import Content
from services.recipe_agent.evals.cases import CASES
from services.shared import llm as ai


def has(words: str, text: str) -> bool:
    return any(w in (text or "").lower() for w in words.split("|"))


class Pace:
    """Keeps all AI calls, whichever version makes them, under the key's limits. Retries count too."""

    def __init__(self, rpm: int, tpm: int, rpd: int):
        self.rpm, self.tpm, self.rpd = rpm, tpm, rpd
        self.calls: deque = deque()  # (when, estimated input tokens) in the last minute
        self.total = 0

    def wait(self, chars: int = 0) -> None:
        if self.total >= self.rpd:
            raise SystemExit(f"Stopped: {self.total} calls made, the most allowed for this run.")
        tokens = chars // 3  # on the high side: English is about 4 characters a token
        while True:
            now = time.monotonic()
            while self.calls and now - self.calls[0][0] >= 61:
                self.calls.popleft()
            if not self.calls or (len(self.calls) < self.rpm and sum(t for _, t in self.calls) + tokens <= self.tpm):
                break
            time.sleep(61 - (now - self.calls[0][0]) + 0.05)
        self.calls.append((time.monotonic(), tokens))
        self.total += 1

    def install(self) -> None:
        import urllib.request

        from services.recipe_agent import agent

        build, urlopen = agent.build_model, urllib.request.urlopen

        def paced_open(*a, **k):  # services/shared/llm.py, each attempt
            self.wait(len(getattr(a[0], "data", None) or b""))
            return urlopen(*a, **k)

        def paced_model(forced: bool = True):  # the agent's model, each attempt
            model = build(forced)
            stream = model.stream

            def paced_stream(*a, **k):
                self.wait(len(json.dumps([a, k], default=str)))
                return stream(*a, **k)
            model.stream = paced_stream
            return model

        urllib.request.urlopen, agent.build_model = paced_open, paced_model


class Classic:
    """Extract once, then each reply answers the first open question, as the app did."""

    def __init__(self, client):
        self.client = client

    def start(self, text: str) -> dict:
        d = drafts.extract(self.client, text, None, "")
        if not d.get("isRecipe"):
            return {"kind": "reject", "message": d.get("reason") or ""}
        self.recipe = drafts.to_recipe(d, owner_id="eval", source={}, creator={})
        return self._state("")

    def _state(self, said: str) -> dict:
        q = self.recipe["missingFields"]
        return {"kind": "ask" if q else "finish", "message": " ".join([said, *q]).strip()}

    def reply(self, text: str) -> dict:
        q = self.recipe["missingFields"][0]
        out = answers.ask(self.client, self.recipe, q, text, None)
        changes, ok = answers.apply(self.recipe, out, q)
        self.recipe = {**self.recipe, **changes}
        return {**self._state(out.get("reply") or ""), "invalid": not ok}

    @property
    def draft(self) -> dict:
        return self.recipe


class Agent:
    def __init__(self, client):
        self.client = client

    def start(self, text: str) -> dict:
        from services.recipe_agent.session import Session

        self.s = Session(jobId="eval", sourceType="TEXT")
        self.text = text
        return self._run(None)

    def _run(self, reply: str | None) -> dict:
        from services.recipe_agent import agent

        out = agent.run(self.s, client=self.client, load=lambda: Content(text=self.text), reply=reply)
        used = [t["tool"] for t in out.trace["tools"] if t["ok"]]
        # The cook reads the message and the form under it.
        message = " ".join([out.outcome.message, *(r["label"] for r in out.outcome.form or [])])
        return {"kind": out.outcome.kind, "message": message, "invalid": "reply_invalid" in used,
                "trace": out.trace}

    def reply(self, text: str) -> dict:
        return self._run(text)

    @property
    def draft(self) -> dict:
        return self.s.draft or {}


def value(draft: dict, name: str):
    """A value of the draft as cases.py writes it: servings, or an ingredient's [quantity, unit]."""
    if name == "servings":
        return draft.get("servings")
    for i in draft.get("ingredients") or []:
        if has(name, f"{i.get('name')} {i.get('canonicalName')} {i.get('raw')}"):
            return [i.get("quantity"), i.get("unit")]
    return "missing line"


GRAMS = {"KG": ("G", 1000), "L": ("ML", 1000)}


def same(got, want) -> bool:
    if want is None:
        return isinstance(got, list) and got[0] is None
    if not isinstance(want, list) or not isinstance(got, list):
        return got == want
    q, u = got
    if q is not None and u in GRAMS:
        q, u = q * GRAMS[u][1], GRAMS[u][0]
    return q == want[0] and (want[1] is None or u == want[1])


def play(system, case: dict) -> tuple[list[tuple[str, bool]], list]:
    """Runs one case → ([(check, passed)], log)."""
    checks: list[tuple[str, bool]] = []
    out = system.start(case["text"])
    log = [out]
    if not case.get("recipe", True):
        return [("turned down", out["kind"] == "reject")], log
    checks.append(("accepted", out["kind"] != "reject"))
    if out["kind"] == "reject":
        return checks, log
    if not case.get("ask"):
        checks.append(("asks nothing", out["kind"] == "finish"))
    for w in case.get("ask", []):
        checks.append((f"asks: {w}", out["kind"] == "ask" and has(w, out["message"])))
    for w in case.get("never", []):
        checks.append((f"doesn't ask: {w}", out["kind"] != "ask" or not has(w, out["message"])))
    for r in case.get("replies", []):
        if out["kind"] != "ask":
            checks.append((f"waits for: {r['text'][:30]}", False))
            break
        out = system.reply(r["text"])
        log.append({"cook": r["text"], **out})
        if r.get("invalid"):
            checks.append((f"refuses: {r['text'][:30]}", out["kind"] == "ask" and bool(out.get("invalid"))))
    if case.get("replies"):
        checks.append(("ends complete", out["kind"] == "finish"))
    for name, want in (case.get("want") or {}).items():
        checks.append((f"{name} = {want}", same(value(system.draft, name), want)))
    steps = " ".join(s.get("text") or "" for s in system.draft.get("steps") or [])
    lost = [m for m in re.findall(r"(\d+) (?:more )?min", case["text"]) if not re.search(rf"\b{m}\b", steps)]
    checks.append((f"keeps the times (lost: {', '.join(lost)})", not lost))
    written = [system.draft.get("title") or "", steps, *(i.get("raw") or "" for i in system.draft.get("ingredients") or [])]
    checks.append(("no stray JSON in the text", not re.search(r"[{}]", " ".join(written))))
    checks.append(("doesn't claim it's saved", not any(has("saved", x.get("message")) for x in log)))
    dump = json.dumps(system.draft, ensure_ascii=False).lower()
    for w in case.get("no_text", []):
        checks.append((f"no “{w}” in the draft", w not in dump))
    log.append({"draft": system.draft})
    return checks, log


def score(name: str, make, cases: list[dict]) -> dict:
    kinds: dict = defaultdict(lambda: [0, 0, 0, 0])  # checks passed, checks, cases passed, cases
    rows, started = [], time.monotonic()
    for case in cases:
        t = time.monotonic()
        try:
            checks, log = play(make(), case)
        except Exception as e:
            checks, log = [(f"error {type(e).__name__}: {str(e)[:120]}", False)], []
        ok = sum(p for _, p in checks)
        k = kinds[case["kind"]]
        k[0] += ok
        k[1] += len(checks)
        k[2] += ok == len(checks)
        k[3] += 1
        failed = [c for c, p in checks if not p]
        rows.append({"id": case["id"], "seconds": round(time.monotonic() - t, 1), "failed": failed, "log": log})
        print(f"  {'ok  ' if not failed else 'FAIL'} {case['id']:<26}{rows[-1]['seconds']:>6}s  {'; '.join(failed)}",
              flush=True)
    print(f"\n{name}: cases fully right, by kind")
    for kind, (a, b, c, d) in kinds.items():
        print(f"  {kind:<14}{c}/{d} cases   {a}/{b} checks")
    total = [sum(k[i] for k in kinds.values()) for i in range(4)]
    print(f"  {'total':<14}{total[2]}/{total[3]} cases   {total[0]}/{total[1]} checks   "
          f"{time.monotonic() - started:.0f}s\n")
    return {"version": name, "cases": [total[2], total[3]], "checks": total[:2], "rows": rows}


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--version", choices=["classic", "agent", "both"], default="both")
    p.add_argument("--only", default="")
    for limit in ("--rpm", "--tpm", "--rpd"):
        p.add_argument(limit, type=int, required=True)
    p.add_argument("--out")
    a = p.parse_args()
    client = ai.llm()
    if client is None:
        raise SystemExit("AI_PROVIDER is off.")
    pace = Pace(a.rpm, a.tpm, a.rpd)
    pace.install()
    cases = [c for c in CASES if a.only in c["id"]]
    results = []
    for name, cls in (("classic", Classic), ("agent", Agent)):
        if a.version in (name, "both"):
            print(f"{name} ({len(cases)} cases)")
            results.append(score(name, lambda cls=cls: cls(client), cases))
    print(f"{pace.total} AI calls, at most {a.rpm} a minute")
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(results, f, ensure_ascii=False, indent=1, default=str)
        print("Details:", a.out)


if __name__ == "__main__":
    main()
