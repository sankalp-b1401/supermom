"""Embeds every food's name and aliases with the active embedder → data/seed/food_vectors.json.

Re-run after changing foods.json or switching AI_EMBED_PROVIDER/AI_EMBED_MODEL (vectors from different models
can't be compared; the matcher ignores a file made by another model).

Run: python -m services.nutrition.seed.embed_foods [--with-dishes]   (needs GEMINI_API_KEY or AWS access, per the switch)
"""

from __future__ import annotations

import json
import sys
import time

from services.nutrition.foods import DEFAULT_FOODS, DEFAULT_VECTORS, encode_vector
from services.shared import llm


def food_text(f: dict) -> str:
    names = [f["canonicalName"], *(f.get("aliases") or [])[:8]]
    kind = "dish" if f.get("category") == "dish" else "ingredient"
    return f"{kind}: " + "; ".join(names)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    emb = llm.embedder()
    if emb is None:
        raise SystemExit("No embedder: set AI_PROVIDER / AI_EMBED_PROVIDER.")
    foods = json.loads(DEFAULT_FOODS.read_text(encoding="utf-8"))
    if "--with-dishes" not in sys.argv:  # recipe matching only searches ingredients; dishes are for F6 logging
        foods = [f for f in foods if f.get("category") != "dish"]
    t = time.time()
    vecs = emb.embed_many([food_text(f) for f in foods])
    DEFAULT_VECTORS.write_text(json.dumps({
        "model": emb.model_id, "dims": len(vecs[0]),
        "vectors": {f["id"]: encode_vector(v) for f, v in zip(foods, vecs)},
    }) + "\n", encoding="utf-8")
    kb = DEFAULT_VECTORS.stat().st_size // 1024
    print(f"embedded {len(vecs)} foods with {emb.model_id} ({len(vecs[0])} dims) in {time.time() - t:.0f}s → {kb} KB")


if __name__ == "__main__":
    main()
