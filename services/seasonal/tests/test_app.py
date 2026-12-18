"""The app's Winter Kitchen rules (src/lib/seasonal.ts) must say the same as the ones the agent uses."""

import json
import shutil
import subprocess
from datetime import date
from pathlib import Path

import pytest

from services.seasonal import calendar as c

ROOT = Path(__file__).resolve().parents[3]
LINES = ["2 bunches sarson", "1 cup green peas", "2 tbsp corn flour", "1 tsp kasuri methi", "3 red carrots, grated",
         "2 oranges", "1 cup methi leaves", "200 g pumpkin", "2 raw mangoes", "1 cup jaggery"]


def test_the_app_gives_exactly_the_same_answers():
    tsx = ROOT / "node_modules" / "tsx" / "dist" / "cli.mjs"
    if not shutil.which("node") or not tsx.exists():
        pytest.skip("needs Node and npm install")
    out = subprocess.run(["node", str(tsx), str(ROOT / "scripts" / "seasonal_cases.ts"), json.dumps(LINES)],
                         capture_output=True, text=True, encoding="utf-8", cwd=ROOT, timeout=60)
    assert out.returncode == 0, out.stderr
    cases = json.loads(out.stdout)
    assert len(cases) == 25
    for case in cases:
        day, where = date.fromisoformat(case["date"]), c.region(case["home"])
        coming = c.festivals(day, where, 30)
        assert case["produce"] == [p["name"] for p in c.produce(day, where)], case
        assert case["festival"] == (coming[0]["name"] if coming else None), case
        assert case["uses"] == c.in_season(LINES, day, where), case
        assert case["drink"]
