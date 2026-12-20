"""The kitchen scheduler (plan §F5): which step happens when, so several dishes get done with the burners, vessels and
hands there are. Plain arithmetic, no AI: the model splits dishes into steps, this does the timing.

A step needs one piece of equipment for its whole length, and one pair of hands too if it is hands-on. A pressure
cooker sits on a burner, so it takes both. Steps of a dish run in order unless `depends_on` says otherwise.

Planning backwards from serving time usually beats planning forwards: everything then finishes close to the meal, and
the rotis come last. Both are tried with a few priority rules, and the plan that is shortest with the least food
standing around wins.
"""

from __future__ import annotations

import re
import math
from dataclasses import dataclass
from datetime import datetime, timedelta

EQUIPMENT = {"BURNER": "Burner", "PRESSURE_COOKER": "Pressure cooker", "PARAAT": "Paraat", "OVEN": "Oven",
             "MICROWAVE": "Microwave", "NONE": "Counter"}
MAX_DISHES, MAX_STEPS, MAX_MINUTES = 10, 60, 24 * 60
DEFAULT_MINUTES = 5  # a step nobody gave a time for


class PlanError(ValueError):
    """The dishes can't be planned as given. The message tells the model what to change."""


@dataclass
class Step:
    dish: int
    task: str
    minutes: int
    resource: str
    hands_on: bool
    after: list[int]  # indexes into the flat step list
    start: int = 0
    unit: int = 0  # which burner, from 0

    @property
    def end(self) -> int:
        return self.start + self.minutes

    @property
    def needs(self) -> list[str]:
        out = [] if self.resource == "NONE" else [self.resource]
        if self.resource == "PRESSURE_COOKER":
            out.append("BURNER")
        return out + (["COOK"] if self.hands_on else [])


FRESH = re.compile(r"\b(roti|chapati|phulka|naan|puri|poori|paratha|dosa|pakora|bhatura|kulcha)", re.I)


def read(dishes: list[dict]) -> tuple[list[str], list[Step], list[bool], int]:
    """The model's dishes as steps → (names, steps, "best fresh" flags, how many times were guessed)."""
    if not dishes:
        raise PlanError("Give at least one dish with its steps.")
    if len(dishes) > MAX_DISHES:
        raise PlanError(f"Plan at most {MAX_DISHES} dishes at once.")
    names, steps, fresh, guessed = [], [], [], 0
    for d, dish in enumerate(dishes):
        name = str(dish.get("name") or f"Dish {d + 1}").strip()[:60]
        raw = [s for s in dish.get("steps") or [] if isinstance(s, dict) and str(s.get("task") or "").strip()]
        if not raw:
            raise PlanError(f"“{name}” has no steps. Give its steps, or a recipe_id from their book that has them.")
        names.append(name)
        fresh.append(bool(dish.get("best_fresh")) or bool(FRESH.search(name)))
        base = len(steps)
        for n, s in enumerate(raw):
            minutes = s.get("duration_min")
            if not isinstance(minutes, (int, float)) or isinstance(minutes, bool) or minutes <= 0:
                minutes, guessed = DEFAULT_MINUTES, guessed + 1
            resource = str(s.get("resource") or "NONE").upper()
            if resource not in EQUIPMENT:
                resource = "NONE"
            after = s.get("depends_on")
            if isinstance(after, list):
                after = sorted({int(a) for a in after if isinstance(a, (int, float)) and 1 <= a <= len(raw)})
                if any(a == n + 1 for a in after):
                    raise PlanError(f"“{name}”: step {n + 1} can't depend on itself.")
                after = [base + a - 1 for a in after]
            else:
                after = [base + n - 1] if n else []
            hands_on = s.get("hands_on")
            steps.append(Step(d, str(s["task"]).strip()[:80], min(math.ceil(minutes), MAX_MINUTES), resource,
                              # unsaid: work at the counter or paraat is done by hand, a pot on the stove mostly waits
                              hands_on if isinstance(hands_on, bool) else resource in ("NONE", "PARAAT"), after))
    if len(steps) > MAX_STEPS:
        raise PlanError(f"That's {len(steps)} steps. Merge small ones: at most {MAX_STEPS} in one plan.")
    return names, steps, fresh, guessed


def _tails(minutes: list[int], follows: list[list[int]], names: list[str], dish: list[int]) -> list[int]:
    """Longest path from each step to the end, its own time included. Raises if steps wait for each other in a loop."""
    out: list[int | None] = [None] * len(minutes)
    visiting: set[int] = set()

    def walk(i: int) -> int:
        if out[i] is None:
            if i in visiting:
                raise PlanError(f"“{names[dish[i]]}”: its steps wait for each other in a circle.")
            visiting.add(i)
            out[i] = minutes[i] + max((walk(j) for j in follows[i]), default=0)
        return out[i]

    for i in range(len(minutes)):
        walk(i)
    return out  # type: ignore[return-value]


def _place(steps: list[Step], waits: list[list[int]], rank: list[tuple], have: dict[str, int]) -> list[int]:
    """List scheduling: whenever something frees up, start the best-ranked ready step that fits. → start times."""
    start: list[int | None] = [None] * len(steps)
    free = dict(have)
    running: list[tuple[int, int]] = []  # (end, step)
    done: set[int] = set()
    t = 0
    while len(done) < len(steps):
        ready = [i for i in range(len(steps)) if start[i] is None and all(a in done for a in waits[i])]
        for i in sorted(ready, key=lambda i: rank[i]):
            if all(free[n] > 0 for n in steps[i].needs):
                for n in steps[i].needs:
                    free[n] -= 1
                start[i] = t
                running.append((t + steps[i].minutes, i))
        t = min(end for end, _ in running)
        for end, i in [r for r in running if r[0] == t]:
            running.remove((end, i))
            done.add(i)
            for n in steps[i].needs:
                free[n] += 1
    return start  # type: ignore[return-value]


def _units(steps: list[Step], have: dict[str, int]) -> None:
    """Which burner each step is on, keeping a dish on the same one where possible."""
    for kind in ("BURNER", "PARAAT", "OVEN", "MICROWAVE", "PRESSURE_COOKER"):
        busy_until = [0] * have.get(kind, 0)
        last_dish = [-1] * len(busy_until)
        for s in sorted((s for s in steps if kind in s.needs), key=lambda s: s.start):
            free = [u for u, t in enumerate(busy_until) if t <= s.start]
            u = next((u for u in free if last_dish[u] == s.dish), free[0])
            busy_until[u], last_dish[u] = s.end, s.dish
            if kind != "PRESSURE_COOKER":
                s.unit = u


def plan(dishes: list[dict], equipment: dict[str, int], cooks: int = 1) -> dict:
    """→ {"names", "steps" (placed, in time order), "minutes", "guessed"}. Raises PlanError."""
    names, steps, fresh, guessed = read(dishes)
    have = {k: max(0, int(v)) for k, v in equipment.items()} | {"COOK": max(1, int(cooks))}
    for s in steps:
        for n in s.needs:
            if have.get(n, 0) < 1:
                what = EQUIPMENT.get(n, n).lower()
                raise PlanError(f"“{names[s.dish]}” needs a{'n' if what[0] == 'o' else ''} {what}, and there isn't one. "
                                "Change that step or the dish.")
    waits = [s.after for s in steps]
    follows: list[list[int]] = [[] for _ in steps]
    for i, s in enumerate(steps):
        for a in s.after:
            follows[a].append(i)
    minutes, dish = [s.minutes for s in steps], [s.dish for s in steps]
    to_end, from_start = _tails(minutes, follows, names, dish), _tails(minutes, waits, names, dish)

    tries = [_place(steps, waits, [(-to_end[i], i) for i in range(len(steps))], have)]
    for rank in (lambda i: (not fresh[dish[i]], -from_start[i], i), lambda i: (-from_start[i], i)):
        back = _place(steps, follows, [rank(i) for i in range(len(steps))], have)
        total = max(b + m for b, m in zip(back, minutes))
        tries.append([total - b - m for b, m in zip(back, minutes)])

    def cost(start: list[int]) -> float:
        total = max(s + m for s, m in zip(start, minutes))
        ends = [max(start[i] + minutes[i] for i in range(len(steps)) if dish[i] == d) for d in range(len(names))]
        return total + sum((0.5 if fresh[d] else 0.05) * (total - e) for d, e in enumerate(ends))

    best = min(tries, key=cost)
    first = min(best)
    for s, at in zip(steps, best):
        s.start = at - first
    _units(steps, have)
    return {"names": names, "steps": sorted(steps, key=lambda s: (s.start, s.dish)), "guessed": guessed,
            "minutes": max(s.end for s in steps), "equipment": have}


def clock(text: str | None, now: datetime) -> datetime | None:
    """"19:30" → the next time it is 19:30. None if it isn't a time."""
    try:
        h, m = (int(x) for x in str(text).strip().split(":")[:2])
        at = now.replace(hour=h, minute=m, second=0, microsecond=0)
    except (ValueError, TypeError):
        return None
    return at if at > now - timedelta(minutes=10) else at + timedelta(days=1)


def when(minutes: int, now: datetime, start_at: str | None = None, ready_by: str | None = None) -> dict:
    """Puts the plan on the clock: from `start_at`, or ending at `ready_by`, or from the next five minutes."""
    soon = now.replace(second=0, microsecond=0) + timedelta(minutes=(5 - now.minute % 5) % 5)
    due = clock(ready_by, now) if ready_by else None
    begin = clock(start_at, now) if start_at else None
    if ready_by and not due or start_at and not begin:
        raise PlanError("Give times as HH:MM in 24-hour form, like 19:30.")
    late = 0
    if due:
        latest = due - timedelta(minutes=minutes)
        earliest = begin or soon
        late = max(0, round((earliest - latest).total_seconds() / 60))
        # Cutting it fine helps nobody: with under 45 minutes to spare, start now and be ready early.
        begin = earliest if late or not begin and latest - earliest < timedelta(minutes=45) else latest
    begin = begin or soon
    return {"start": begin, "ready": begin + timedelta(minutes=minutes), "late": late}


def _span(a: datetime, s: Step) -> str:
    return f"{a + timedelta(minutes=s.start):%H:%M}–{a + timedelta(minutes=s.end):%H:%M}"


def lane(s: Step, have: dict[str, int]) -> str:
    """Where a step shows on the timeline: "Burner 1", "Paraat", "You"."""
    kind = "BURNER" if s.resource == "PRESSURE_COOKER" else s.resource
    if kind == "NONE":
        return "You" if s.hands_on else "Resting"
    return f"{EQUIPMENT[kind]} {s.unit + 1}" if have.get(kind, 0) > 1 else EQUIPMENT[kind]


def result(p: dict, t: dict) -> dict:
    """What the model reads: short lines, in order."""
    longest = max(range(len(p["names"])), key=lambda d: sum(s.minutes for s in p["steps"] if s.dish == d))
    out = {
        "total_minutes": p["minutes"], "start": f"{t['start']:%H:%M}", "ready": f"{t['ready']:%H:%M}",
        "say_when": f"Cooking starts at {t['start']:%H:%M}: say that time, never 'start now' unless it is the time now.",
        "timeline": [f"{_span(t['start'], s)} {lane(s, p['equipment'])}: {p['names'][s.dish]}, {s.task}"
                     for s in p["steps"]],
        "note": "The app shows this as a timeline card. Don't repeat every step: give the total, the finish time and "
                "the two or three moves that matter.",
    }
    if t["late"]:
        out["deadline"] = (f"Not possible: {t['late']} minutes too late even starting now. “{p['names'][longest]}” "
                           "takes the longest: suggest simplifying or dropping it.")
    if p["guessed"]:
        out["guessed_times"] = f"{p['guessed']} steps had no time, so {DEFAULT_MINUTES} minutes each was assumed."
    return out


def card(p: dict, t: dict) -> dict:
    """COOKING_TIMELINE card data for the app. Times are minutes from `startAt`."""
    order = {"Burner": 0, "Paraat": 1, "Oven": 2, "Microwave": 3, "You": 4, "Resting": 5}
    lanes = sorted({lane(s, p["equipment"]) for s in p["steps"]}, key=lambda x: (order[x.split(" ")[0]], x))
    return {
        "startAt": t["start"].isoformat(), "readyAt": t["ready"].isoformat(), "totalMin": p["minutes"],
        "lateMin": t["late"], "dishes": p["names"], "lanes": lanes,
        "items": [{"dish": s.dish, "task": s.task, "lane": lanes.index(lane(s, p["equipment"])), "start": s.start,
                   "end": s.end, "handsOn": s.hands_on,
                   **({"tool": "Pressure cooker"} if s.resource == "PRESSURE_COOKER" else {})} for s in p["steps"]],
    }
