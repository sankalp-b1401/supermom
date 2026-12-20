"""The FoodItem reference table in memory, and the three ways of finding a food by name.

1. Exact name or alias (after removing cut words and plurals: "finely chopped onions" → onion).
2. Fuzzy: close spelling ("kasoori methi" → kasuri methi), score ≥ 0.85.
3. Semantic: nearest food by meaning (Titan embeddings), cosine ≥ 0.80. Only when vectors are loaded.

The table ships with the Lambda as data/seed/foods.json (about 1,400 foods, under 1 MB), so lookups need
no database round trip; the same rows are seeded to DynamoDB for the app and the agent.
"""

from __future__ import annotations

import base64
import difflib
import json
import math
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from services.nutrition.parse import name_keys

FUZZY_MIN = 0.85
SEMANTIC_MIN = 0.80

DEFAULT_FOODS = Path(__file__).resolve().parents[2] / "data" / "seed" / "foods.json"
DEFAULT_VECTORS = DEFAULT_FOODS.with_name("food_vectors.json")


@dataclass
class FoodMatch:
    food: dict
    match_type: str  # EXACT | ALIAS | FUZZY | SEMANTIC
    score: float
    key: str  # the name form that matched


def decode_vector(s: str) -> list[float]:
    raw = base64.b64decode(s)
    return list(struct.unpack(f"<{len(raw) // 4}f", raw))


def encode_vector(v: list[float]) -> str:
    return base64.b64encode(struct.pack(f"<{len(v)}f", *v)).decode()


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


class FoodIndex:
    def __init__(self, foods: list[dict], vectors: dict[str, list[float]] | None = None,
                 embed: Callable[[str], list[float]] | None = None):
        self.foods = foods
        self.by_id = {f["id"]: f for f in foods}
        self.names: dict[str, tuple[dict, str]] = {}
        for f in foods:
            self.names.setdefault(f["canonicalName"], (f, "EXACT"))
            for a in f.get("aliases") or []:
                self.names.setdefault(a, (f, "ALIAS"))
        # Regional names from IFCT match only as written: their spellings are too varied to guess around.
        curated = list(self.names)
        for f in foods:
            for a in f.get("localNames") or []:
                self.names.setdefault(a, (f, "ALIAS"))
        # Ingredients first: a recipe line "rajma" is the bean, not the INDB dish "rajma curry".
        self._all_names = curated
        self._fuzzy_pool = [n for n in curated if self.names[n][0].get("category") != "dish"]
        self.vectors = vectors or {}
        self.embed = embed

    @classmethod
    def load(cls, path: Path = DEFAULT_FOODS, vectors_path: Path = DEFAULT_VECTORS,
             embed: Callable[[str], list[float]] | None = None, embed_model: str | None = None) -> "FoodIndex":
        """`embed_model` is the active embedder's model id; stored vectors from another model are ignored."""
        foods = json.loads(path.read_text(encoding="utf-8"))
        vectors = None
        if vectors_path.exists():
            raw = json.loads(vectors_path.read_text(encoding="utf-8"))
            if embed_model and raw.get("model") == embed_model:
                vectors = {k: decode_vector(v) for k, v in raw["vectors"].items()}
        return cls(foods, vectors, embed if vectors else None)

    def exact(self, name: str) -> FoodMatch | None:
        keys = name_keys(name)
        for key in keys:
            hit = self.names.get(key)
            if hit:
                return FoodMatch(hit[0], hit[1], 1.0, key)
        # "cardamom powder", "elaichi powder": the ground spice is the same food. Spices only, so
        # "coconut powder" doesn't turn into fresh coconut.
        for key in keys:
            if key.endswith(" powder"):
                hit = self.names.get(key[: -len(" powder")])
                if hit and hit[0].get("category") == "spice":
                    return FoodMatch(hit[0], "ALIAS", 1.0, key)
        return None

    def fuzzy(self, name: str, include_dishes: bool = False) -> FoodMatch | None:
        pool = self._all_names if include_dishes else self._fuzzy_pool
        best: FoodMatch | None = None
        for key in name_keys(name):
            # Short words differ by one letter between foods (doodh milk / doodhi gourd): demand more.
            cutoff = FUZZY_MIN if len(key) > 7 else 0.95
            for cand in difflib.get_close_matches(key, pool, n=1, cutoff=cutoff):
                score = difflib.SequenceMatcher(None, key, cand).ratio()
                if not best or score > best.score:
                    f, _ = self.names[cand]
                    best = FoodMatch(f, "FUZZY", round(score, 3), cand)
        return best

    def semantic(self, name: str, include_dishes: bool = False) -> FoodMatch | None:
        if not self.vectors or not self.embed:
            return None
        q = self.embed(name)
        best_id, best = None, 0.0
        for fid, v in self.vectors.items():
            f = self.by_id.get(fid)
            if not f or (f.get("category") == "dish" and not include_dishes):
                continue
            s = _cosine(q, v)
            if s > best:
                best_id, best = fid, s
        if best_id and best >= SEMANTIC_MIN:
            return FoodMatch(self.by_id[best_id], "SEMANTIC", round(best, 3), self.by_id[best_id]["canonicalName"])
        return None

    def match(self, name: str, include_dishes: bool = False) -> FoodMatch | None:
        hit = self.exact(name)
        if hit and (include_dishes or hit.food.get("category") != "dish"):
            return hit
        return self.fuzzy(name, include_dishes) or self.semantic(name, include_dishes)
