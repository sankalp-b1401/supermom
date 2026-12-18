"""The shared goal examples, against the backend's evaluator and (when Node is here) the app's."""

import json
import shutil
import subprocess
from datetime import date, datetime
from pathlib import Path

import pytest

from services.goals.evaluate import evaluate, history_start

ROOT = Path(__file__).resolve().parents[3]
CASES = json.loads(Path(__file__).with_name("cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_shared_cases(case):
    got = evaluate(case["goal"], case["values"], datetime.fromisoformat(case["now"]))
    assert {k: got[k] for k in case["expect"]} == case["expect"]


def test_history_reaches_back_whole_windows():
    assert history_start("DAILY", date(2027, 1, 6)) == date(2026, 11, 7)
    assert history_start("WEEKLY", date(2027, 1, 6)) == date(2026, 7, 6)
    assert history_start("MONTHLY", date(2027, 1, 6)) == date(2026, 1, 1)


def test_the_app_gives_exactly_the_same_answers():
    tsx = ROOT / "node_modules" / "tsx" / "dist" / "cli.mjs"
    if not shutil.which("node") or not tsx.exists():
        pytest.skip("needs Node and npm install")
    out = subprocess.run(["node", str(tsx), str(ROOT / "scripts" / "goal_progress_cases.ts")], capture_output=True,
                         text=True, encoding="utf-8", cwd=ROOT, timeout=60)
    assert out.returncode == 0, out.stderr
    for case, app in zip(CASES, json.loads(out.stdout), strict=True):
        assert app == evaluate(case["goal"], case["values"], datetime.fromisoformat(case["now"])), case["name"]
