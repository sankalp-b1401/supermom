"""Nutrient keys (plan appendix B). Single source: nutrients.json, shared with the app."""

import json
from pathlib import Path

_SPEC = json.loads((Path(__file__).with_name("nutrients.json")).read_text(encoding="utf-8"))
MACROS: list[str] = [n["key"] for n in _SPEC["macros"]]
MICROS: list[str] = [n["key"] for n in _SPEC["micros"]]
ALL: list[str] = MACROS + MICROS
