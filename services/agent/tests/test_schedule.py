"""P5-1: the kitchen scheduler."""

import random
from datetime import datetime, timedelta, timezone

import pytest

from services.agent import schedule as sc

IST = timezone(timedelta(hours=5, minutes=30))
NOW = datetime(2026, 12, 20, 17, 58, 30, tzinfo=IST)
KITCHEN = {"BURNER": 2, "PARAAT": 1, "PRESSURE_COOKER": 1, "OVEN": 0, "MICROWAVE": 0}


def s(task, minutes, resource="NONE", hands_on=None, after=None):
    return {"task": task, "duration_min": minutes, "resource": resource,
            **({} if hands_on is None else {"hands_on": hands_on}), **({} if after is None else {"depends_on": after})}


FOUR = [
    {"name": "Rajma", "steps": [s("Pressure cook", 35, "PRESSURE_COOKER", False), s("Masala", 15, "BURNER", True),
                                s("Simmer together", 20, "BURNER", False)]},
    {"name": "Rice", "steps": [s("Rinse and soak", 15, "NONE", False), s("Cook", 18, "BURNER", False)]},
    {"name": "Aloo gobhi", "steps": [s("Chop", 10), s("Cook", 25, "BURNER", False)]},
    {"name": "Rotis", "best_fresh": True, "steps": [s("Knead", 10, "PARAAT"), s("Rest the dough", 20, "NONE", False),
                                                    s("Roll and cook", 20, "BURNER", True)]},
]


def check(dishes, kitchen, cooks=1):
    """Every rule the plan must keep, checked minute by minute."""
    p = sc.plan(dishes, kitchen, ["Riya"] * (cooks - 1))
    _, flat, _, _ = sc.read(dishes)
    placed = {(x.dish, x.task): x for x in p["steps"]}
    assert len(placed) == len(flat)
    for x in flat:
        for a in x.after:
            assert placed[(flat[a].dish, flat[a].task)].end <= placed[(x.dish, x.task)].start
    have = {**kitchen, "COOK": cooks}
    for t in range(p["minutes"]):
        used: dict = {}
        burners = []
        for x in p["steps"]:
            if x.start <= t < x.end:
                for n in x.needs:
                    used[n] = used.get(n, 0) + 1
                if "BURNER" in x.needs:
                    burners.append(x.unit)
        assert all(used[n] <= have[n] for n in used), (t, used)
        assert len(burners) == len(set(burners))  # no two pots on one burner
        hands = [x.who for x in p["steps"] if x.start <= t < x.end and x.hands_on]
        assert None not in hands and len(hands) == len(set(hands))  # nobody does two jobs at once
    return p


def test_four_dishes_on_two_burners():
    p = check(FOUR, KITCHEN)
    assert p["minutes"] <= 100  # the plan's example: "about 1h 40m"
    ends = {p["names"][d]: max(x.end for x in p["steps"] if x.dish == d) for d in range(4)}
    assert ends["Rotis"] == p["minutes"]  # hot rotis last


def test_more_burners_never_make_it_slower():
    assert sc.plan(FOUR, {**KITCHEN, "BURNER": 4}, ["Riya"])["minutes"] <= sc.plan(FOUR, KITCHEN)["minutes"]


def test_waiting_steps_free_the_cook():
    dishes = [{"name": "Dal", "steps": [s("Pressure cook", 30, "PRESSURE_COOKER", False)]},
              {"name": "Salad", "steps": [s("Chop", 10)]}]
    assert check(dishes, KITCHEN)["minutes"] == 30


def test_steps_can_run_side_by_side_when_they_say_so():
    halwa = [{"name": "Dum aloo", "steps": [s("Boil potatoes", 20, "BURNER", False, []), s("Gravy", 15, "BURNER", True, []),
                                            s("Combine", 10, "BURNER", False, [1, 2])]}]
    assert check(halwa, KITCHEN)["minutes"] == 30
    assert check(halwa, {**KITCHEN, "BURNER": 1})["minutes"] == 45


@pytest.mark.parametrize("seed", range(40))
def test_random_kitchens_keep_every_rule(seed):
    r = random.Random(seed)
    dishes = [{"name": f"D{d}", "best_fresh": r.random() < 0.3,
               "steps": [s(f"s{n}", r.randint(1, 40), r.choice(["BURNER", "PARAAT", "PRESSURE_COOKER", "NONE"]),
                           r.random() < 0.5, None if r.random() < 0.6 else r.sample(range(1, n + 1), r.randint(0, n)))
                         for n in range(r.randint(1, 6))]} for d in range(r.randint(1, 6))]
    check(dishes, {**KITCHEN, "BURNER": r.randint(1, 4)}, r.randint(1, 2))


def test_problems_are_explained():
    bake = [{"name": "Cake", "steps": [s("Bake", 30, "OVEN", False)]}]
    for dishes, words in (([], "at least one dish"), ([{"name": "X", "steps": []}], "no steps"), (bake, "needs an oven"),
                          ([{"name": "L", "steps": [s("a", 5, after=[2]), s("b", 5, after=[1])]}], "circle")):
        with pytest.raises(sc.PlanError, match=words):
            sc.plan(dishes, KITCHEN)


def test_clock_and_deadline():
    t = sc.when(60, NOW)
    assert f"{t['start']:%H:%M}" == "18:00" and f"{t['ready']:%H:%M}" == "19:00" and t["late"] == 0
    t = sc.when(60, NOW, ready_by="20:00")
    assert f"{t['start']:%H:%M}" == "19:00" and t["late"] == 0
    t = sc.when(90, NOW, ready_by="19:00")
    assert t["late"] == 30 and f"{t['ready']:%H:%M}" == "19:30"
    assert sc.when(60, NOW, ready_by="13:00")["ready"].day == 21  # 1 pm has passed: tomorrow
    with pytest.raises(sc.PlanError):
        sc.when(60, NOW, ready_by="evening")


def test_card_and_result():
    p = sc.plan(FOUR, KITCHEN)
    t = sc.when(p["minutes"], NOW, ready_by="19:00")
    c, r = sc.card(p, t), sc.result(p, t)
    assert c["lanes"][:3] == ["Burner 1", "Burner 2", "Paraat"] and len(c["items"]) == 10
    assert c["totalMin"] == max(i["end"] for i in c["items"]) and c["lateMin"] > 0
    assert "Not possible" in r["deadline"] and len(r["timeline"]) == 10


def test_missing_times_are_owned_up_to():
    p = sc.plan([{"name": "Tea", "steps": [{"task": "Boil", "resource": "BURNER"}]}], KITCHEN)
    assert p["minutes"] == 5 and "assumed" in sc.result(p, sc.when(5, NOW))["guessed_times"]


def test_a_helper_takes_a_share_and_has_a_row():
    p = check(FOUR, KITCHEN, 2)
    c = sc.card(p, sc.when(p["minutes"], NOW))
    assert c["people"] == ["You", "Riya"] and p["minutes"] <= sc.plan(FOUR, KITCHEN)["minutes"]
    work = [sum(i["end"] - i["start"] for i in c["items"] if i.get("who") == n) for n in (0, 1)]
    assert min(work) >= 15 and all(("who" in i) == i["handsOn"] for i in c["items"])
    r = sc.result(p, sc.when(p["minutes"], NOW))
    assert "who_does_what" in r and any("(Riya)" in x or "Riya:" in x for x in r["timeline"])
    assert "who_does_what" not in sc.result(sc.plan(FOUR, KITCHEN), sc.when(90, NOW))


def test_jobs_go_to_whoever_they_said():
    dishes = [{**FOUR[3], "by": "sister"}, FOUR[2]]
    p = sc.plan(dishes, KITCHEN, [{"name": "sister", "only_jobs_given": True}])
    who = {(p["names"][x.dish], p["people"][x.who]) for x in p["steps"] if x.hands_on}
    assert who == {("Rotis", "Sister"), ("Aloo gobhi", "You")}
    with pytest.raises(sc.PlanError, match="isn't one of the people"):
        sc.plan(dishes, KITCHEN)
    alone = sc.plan(FOUR[2:3], KITCHEN, ["Riya", "riya"])
    assert alone["people"] == ["You", "Riya", "Riya 2"] and "Nothing for" in sc.result(alone, sc.when(35, NOW))["who_does_what"]
