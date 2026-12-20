"""F10: produce and festivals from the seed files."""

import json
from datetime import date

import pytest

from services.seasonal import calendar as cal

DEC = date(2026, 12, 20)


def test_december_in_punjab():
    c = cal.context(DEC, "Punjabi")
    assert c["season"] == "winter" and c["region"] == "north"
    names = [p["name"] for p in c["produce"]]
    assert names[0] == "Mustard greens" and "Red carrots" in names and "Surti papdi" not in names
    assert [(f["name"], f["days_away"]) for f in c["festivals"]] == [("Christmas", 5), ("New Year's Eve", 11)]


def test_region_decides_the_harvest_festival():
    d = date(2027, 1, 5)
    assert [f["name"] for f in cal.festivals(d, "south")] == ["Pongal"]
    assert [f["name"] for f in cal.festivals(d, "north")] == ["Lohri", "Makar Sankranti"]
    assert {"Lohri", "Pongal"} <= {f["name"] for f in cal.festivals(d, None)}


def test_in_season_reads_ingredient_lines():
    lines = ["500 g gajar, grated", "1 cup green peas", "2 potatoes"]
    assert set(cal.in_season(lines, DEC)) == {"Red carrots", "Green peas"}
    assert cal.in_season(lines, date(2027, 6, 1)) == []
    assert cal.in_season(["1 tsp september mix"], DEC) == []  # "sem" only as a word
    assert cal.in_season(["1 tsp kasuri methi", "1 tsp methi seeds"], DEC) == []
    assert cal.in_season(["1 bunch methi, chopped"], DEC) == ["Fresh fenugreek"]


@pytest.mark.parametrize("month", range(1, 13))
def test_every_month_has_something_everywhere(month):
    for where in (None, "north", "south", "east", "west"):
        assert len(cal.produce(date(2027, month, 10), where)) >= 3, (month, where)


def test_seed_files_are_well_formed():
    data = json.loads((cal.SEED / "seasonal_produce.json").read_text(encoding="utf-8"))
    where = {"north", "south", "east", "west"}
    assert set(data["regions"].values()) == where
    for p in data["produce"]:
        assert p["match"] and p["dish"] and set(p["months"]) <= set(range(1, 13)) and set(p.get("regions", [])) <= where
    days = [f["date"] for f in json.loads((cal.SEED / "festivals_2026_27.json").read_text(encoding="utf-8"))["festivals"]]
    assert days == sorted(days)


def test_several_home_cuisines_cover_all_their_regions():
    assert cal.region("Punjabi, Kashmiri, Gujarati") == "north, west"
    assert cal.region("Other, Bengali") == "east" and cal.region("Other") is None and cal.region("") is None
    winter = date(2026, 12, 20)
    names = lambda where: {p["name"] for p in cal.produce(winter, where)}  # noqa: E731
    assert names("north, west") == names("north") | names("west")
