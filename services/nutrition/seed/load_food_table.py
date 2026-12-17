"""Write data/seed/foods.json into a FoodItem table from this machine.

Normally not needed: every deploy runs the seed-foods Lambda, which does this whenever foods.json changes.
Use this for a table the deploy doesn't own, with credentials that can write to DynamoDB:
    python -m services.nutrition.seed.load_food_table --dry-run
    python -m services.nutrition.seed.load_food_table --table FoodItem-xxxx-NONE
"""

from __future__ import annotations

import argparse
import json

from services.nutrition.food_table import items, write


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--table")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    if args.dry_run or not args.table:
        rows = items()
        print(f"{len(rows)} items (dry run; pass --table to write); first:\n{json.dumps(rows[0], default=str, indent=2)}")
        return
    print(f"wrote {write(args.table)} items to {args.table}")


if __name__ == "__main__":
    main()
