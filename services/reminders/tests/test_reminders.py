"""Reminders with no AWS: schedules, who may change what, smart skip, and what reaches the phone."""

import json
from datetime import datetime, timezone

import pytest

from services.reminders import dispatch, handler, schedule, scheduler

NOW = datetime(2026, 12, 18, 12, 30, tzinfo=timezone.utc)  # 18:00 in India, a Friday
ME, TOKEN = "user-1", "ExponentPushToken[abcdefghij0123456789]"
DAILY = {"type": "DAILY", "times": ["18:00"]}


# ───────────── schedules ─────────────

@pytest.mark.parametrize("spec, expected", [
    (DAILY, ["cron(0 18 * * ? *)"]),
    ({"type": "DAILY", "times": ["20:00", "08:00", "08:30"]}, ["cron(0 8,20 * * ? *)", "cron(30 8 * * ? *)"]),
    ({"type": "WEEKLY", "times": ["07:30"], "daysOfWeek": [5, 1, 2, 3, 4]}, ["cron(30 7 ? * MON,TUE,WED,THU,FRI *)"]),
    ({"type": "INTERVAL", "intervalMinutes": 120, "windowStart": "09:00", "windowEnd": "21:00"},
     ["cron(0 9,11,13,15,17,19,21 * * ? *)"]),
    ({"type": "INTERVAL", "intervalMinutes": 90, "windowStart": "09:00", "windowEnd": "13:30"},
     ["cron(0 9,12 * * ? *)", "cron(30 10,13 * * ? *)"]),
    # quiet hours: nothing before 07:00 or from 22:00
    ({"type": "INTERVAL", "intervalMinutes": 60, "windowStart": "05:00", "windowEnd": "08:00"}, ["cron(0 7,8 * * ? *)"]),
    ({"type": "INTERVAL", "intervalMinutes": 60, "windowStart": "20:00", "windowEnd": "23:00"}, ["cron(0 20,21 * * ? *)"]),
    ({"type": "ONCE", "at": "2026-12-18T21:00:00+05:30"}, ["at(2026-12-18T15:30:00)"]),
])
def test_expressions(spec, expected):
    assert schedule.expressions(spec, NOW) == expected


@pytest.mark.parametrize("spec", [
    {"type": "DAILY", "times": []}, {"type": "DAILY", "times": ["25:00"]}, {"type": "DAILY", "times": ["6pm"]},
    {"type": "WEEKLY", "times": ["07:30"], "daysOfWeek": []}, {"type": "WEEKLY", "times": ["07:30"], "daysOfWeek": [8]},
    {"type": "INTERVAL", "intervalMinutes": 5, "windowStart": "09:00", "windowEnd": "21:00"},
    {"type": "INTERVAL", "intervalMinutes": 60, "windowStart": "21:00", "windowEnd": "09:00"},
    {"type": "INTERVAL", "intervalMinutes": 60, "windowStart": "22:30", "windowEnd": "23:30"},
    {"type": "ONCE", "at": "2026-12-18T12:00:00Z"}, {"type": "ONCE"}, {"type": "YEARLY"}, {},
])
def test_unusable_schedules_are_refused_kindly(spec):
    with pytest.raises(schedule.ScheduleError):
        schedule.expressions(spec, NOW)


def test_time_zones():
    assert NOW.astimezone(schedule.zone("Asia/Kolkata")).hour == 18
    with pytest.raises(schedule.ScheduleError):
        schedule.zone("Mars/Olympus")


# ───────────── a small stand-in backend ─────────────

class World:
    def __init__(self):
        self.rows = {"Reminder": {}, "Goal": {}, "DeviceToken": {}}
        self.checks, self.days, self.schedules, self.pushed = [], [], {}, []
        self.tickets = None
        self.receipts = {}
        self.fail_writes = False

    def gql(self, query, v):
        body = query[query.index("{") + 1:].strip() if query.startswith("query") else query[query.index("{") + 1:].strip()
        op = body.split("(")[0].strip()
        for model, rows in self.rows.items():
            if op == f"get{model}":
                return {op: rows.get(next(iter(v.values())))}
            if op in (f"create{model}", f"update{model}"):
                if self.fail_writes:
                    raise RuntimeError("AppSync: down")
                data = next(iter(v.values()))
                key = data.get("id") or data["token"]
                assert (key in rows) == op.startswith("update")
                rows[key] = {**rows.get(key, {}), **data}
                return {op: rows[key]}
            if op == f"delete{model}":
                return {op: rows.pop(next(iter(v.values())))}
        if op == "remindersByOwner":
            return {op: {"items": [r for r in self.rows["Reminder"].values() if r["ownerId"] == v["o"]]}}
        if op == "deviceTokensByOwner":
            return {op: {"items": [r for r in self.rows["DeviceToken"].values() if r["ownerId"] == v["o"]]}}
        rows = self.checks if op == "checkInsByGoalDate" else self.days
        lo, hi = v["d"]["between"]
        return {op: {"items": [r for r in rows if lo <= r["date"] <= hi]}}

    def put(self, name, expression, tz, payload):
        self.schedules[name] = (expression, tz, payload)

    def remove(self, names):
        for n in names:
            self.schedules.pop(n, None)

    def expo(self, path, body):
        if path == "getReceipts":
            return self.receipts
        self.pushed += body
        return self.tickets or [{"status": "ok", "id": f"ticket-{i}"} for i, _ in enumerate(body)]


@pytest.fixture
def world(monkeypatch):
    w = World()
    for module in (handler, dispatch):
        monkeypatch.setattr(module, "gql", w.gql)
        monkeypatch.setattr(module, "now", lambda: NOW)
    monkeypatch.setattr(scheduler, "put", w.put)
    monkeypatch.setattr(scheduler, "remove", w.remove)
    monkeypatch.setattr(dispatch, "expo", w.expo)
    w.rows["Goal"]["g1"] = {"id": "g1", "ownerId": ME, "title": "Fruit", "kind": "HABIT", "target": 2, "unit": "fruits",
                            "comparator": "AT_LEAST", "period": "DAILY"}
    w.rows["Goal"]["g2"] = {"id": "g2", "ownerId": ME, "title": "Protein", "kind": "NUTRIENT", "nutrientKey": "proteinG",
                            "target": 60, "unit": "g", "comparator": "AT_LEAST", "period": "DAILY"}
    w.rows["DeviceToken"][TOKEN] = {"token": TOKEN, "ownerId": ME, "platform": "ANDROID"}
    return w


def call(field, caller=ME, **args):
    return handler.handler({"info": {"fieldName": field}, "identity": {"sub": caller}, "arguments": args}, None)


def save(caller=ME, **over):
    return call("saveReminder", caller, **{"title": "Fruit time", "goalId": "g1", "schedule": DAILY,
                                           "timezone": "Asia/Kolkata", **over})


# ───────────── saving ─────────────

def test_save_edit_pause_and_remove_keep_the_schedules_in_step(world):
    r = save(schedule={"type": "INTERVAL", "intervalMinutes": 90, "windowStart": "09:00", "windowEnd": "13:30"})
    assert r["schedulerNames"] == [f"rem-{r['id']}-0", f"rem-{r['id']}-1"] == sorted(world.schedules)
    assert world.schedules[f"rem-{r['id']}-0"] == ("cron(0 9,12 * * ? *)", "Asia/Kolkata", {"reminderId": r["id"]})

    save(id=r["id"])  # now once a day: the second schedule goes
    assert list(world.schedules) == [f"rem-{r['id']}-0"]
    save(id=r["id"], enabled=False)
    assert world.schedules == {}
    save(id=r["id"], timezone="Europe/London")
    assert world.schedules[f"rem-{r['id']}-0"][1] == "Europe/London"
    call("removeReminder", id=r["id"])
    assert world.schedules == {} and world.rows["Reminder"] == {}


def test_nobody_can_touch_someone_elses_reminder_or_goal(world):
    r = save()
    for attempt in (lambda: save("user-2", id=r["id"]), lambda: call("removeReminder", "user-2", id=r["id"]),
                    lambda: call("snoozeReminder", "user-2", id=r["id"]), lambda: save("user-2")):
        with pytest.raises(ValueError):
            attempt()
    assert len(world.schedules) == 1


def test_a_reminder_that_could_not_be_saved_leaves_no_schedule(world):
    world.fail_writes = True
    with pytest.raises(RuntimeError):
        save()
    assert world.schedules == {}


def test_limits_and_links(world):
    assert save(deepLink="https://evil.example")["deepLink"] is None
    assert save(deepLink="//evil.example")["deepLink"] is None
    assert save(deepLink="/chat/new?q=dinner")["deepLink"] == "/chat/new?q=dinner"
    for _ in range(handler.MAX_REMINDERS - 3):
        save()
    with pytest.raises(ValueError, match="most I can"):
        save()


def test_a_phone_belongs_to_whoever_is_signed_in(world):
    call("registerDevice", "user-2", token=TOKEN, platform="ANDROID")
    assert world.rows["DeviceToken"][TOKEN]["ownerId"] == "user-2"
    with pytest.raises(ValueError):
        call("registerDevice", token="not a token", platform="ANDROID")


# ───────────── firing ─────────────

def test_fires_with_where_the_goal_stands(world):
    r = save()
    world.checks = [{"ownerId": ME, "date": "2026-12-18", "amount": 1}, {"ownerId": ME, "date": "2026-12-17", "amount": 5}]
    assert dispatch.fire(r["id"]) == "sent"
    m, = world.pushed
    assert (m["title"], m["body"], m["categoryId"]) == ("Fruit time", "1 fruit to go today.", "habit")
    assert m["data"] == {"reminderId": r["id"], "goalId": "g1", "url": "/goal/g1"}
    assert world.rows["Reminder"][r["id"]]["lastFiredAt"] == "2026-12-18T12:30:00.000Z"
    assert dispatch.fire(r["id"]) == "repeat"  # delivered twice by the scheduler


def test_nutrient_goal_uses_the_days_totals(world):
    r = save(goalId="g2", title="Protein check", deepLink="/chat/new?q=protein")
    world.days = [{"date": "2026-12-18", "mealCount": 2, "totals": {"proteinG": 41.5, "micros": "{}"}}]
    assert dispatch.fire(r["id"]) == "sent"
    assert world.pushed[0]["body"] == "18.5 g to go today."
    assert world.pushed[0]["data"]["url"] == "/chat/new?q=protein" and world.pushed[0]["categoryId"] == "reminder"


def test_smart_skip(world):
    r = save()
    world.checks = [{"ownerId": ME, "date": "2026-12-18", "amount": 2}]
    assert dispatch.fire(r["id"]) == "skipped" and world.pushed == []
    save(id=r["id"], smartSkip=False)
    assert dispatch.fire(r["id"]) == "sent"


def test_today_is_the_persons_today(world, monkeypatch):
    """At 01:00 in India it is still yesterday in UTC."""
    r = save()
    monkeypatch.setattr(dispatch, "now", lambda: datetime(2026, 12, 18, 19, 30, tzinfo=timezone.utc))
    world.checks = [{"ownerId": ME, "date": "2026-12-18", "amount": 2}]
    assert dispatch.fire(r["id"]) == "sent"


def test_snooze_comes_back_even_for_a_one_time_reminder(world):
    r = save(goalId=None, title="Soak rajma", schedule={"type": "ONCE", "at": "2026-12-18T13:00:00Z"})
    assert dispatch.fire(r["id"]) == "sent"
    assert world.rows["Reminder"][r["id"]]["enabled"] is False  # it's over
    assert call("snoozeReminder", id=r["id"], minutes=30) == "2026-12-18T13:00:00Z"
    expression, _, payload = world.schedules[f"rem-{r['id']}-snooze"]
    assert expression == "at(2026-12-18T13:00:00)" and payload == {"reminderId": r["id"], "snoozed": True}
    world.rows["Reminder"][r["id"]]["lastFiredAt"] = None
    assert dispatch.fire(r["id"], snoozed=True) == "sent"


def test_paused_deleted_and_orphaned_reminders_stay_quiet(world):
    r = save()
    world.rows["Reminder"][r["id"]]["enabled"] = False
    assert dispatch.fire(r["id"]) == "paused"
    assert dispatch.fire("nope") == "gone"
    world.rows["Reminder"][r["id"]]["enabled"] = True
    del world.rows["Goal"]["g1"]
    assert dispatch.fire(r["id"]) == "goal gone"
    assert world.schedules == {} and world.pushed == []


def test_dead_phones_are_forgotten(world):
    dead = {"status": "error", "details": {"error": "DeviceNotRegistered"}}
    r = save()
    world.tickets = [dead]
    assert dispatch.fire(r["id"]) == "refused" and world.rows["DeviceToken"] == {}
    assert not world.rows["Reminder"][r["id"]].get("lastFiredAt")
    # or known only later, from the receipt of the last push
    world.rows["DeviceToken"][TOKEN] = {"token": TOKEN, "ownerId": ME, "lastTicketId": "old"}
    world.receipts = {"old": dead}
    assert dispatch.fire(r["id"]) == "no phone" and world.rows["DeviceToken"] == {}


# ───────────── the Scheduler calls themselves ─────────────

def test_scheduler_requests_are_valid(monkeypatch):
    """Checked against botocore's own model of the API, so a misspelt field fails here and not on AWS."""
    import boto3
    from botocore.stub import Stubber

    for k, v in {"SCHEDULE_GROUP": "g", "DISPATCHER_ARN": "arn:aws:lambda:ap-south-1:1:function:d",
                 "SCHEDULER_ROLE_ARN": "arn:aws:iam::123456789012:role/r"}.items():
        monkeypatch.setenv(k, v)
    c = boto3.client("scheduler", region_name="ap-south-1", aws_access_key_id="x", aws_secret_access_key="x")
    monkeypatch.setattr(scheduler, "_client", c)
    arn = {"ScheduleArn": "arn:aws:scheduler:ap-south-1:123456789012:schedule/g/rem-1-0"}
    with Stubber(c) as s:
        s.add_response("create_schedule", arn)
        scheduler.put("rem-1-0", "cron(0 18 * * ? *)", "Asia/Kolkata", {"reminderId": "1"})
        s.add_client_error("create_schedule", "ConflictException")
        s.add_response("update_schedule", arn)
        scheduler.put("rem-1-0", "at(2026-12-18T13:00:00)", "Asia/Kolkata", {"reminderId": "1"})
        s.add_client_error("delete_schedule", "ResourceNotFoundException")
        scheduler.remove(["rem-1-0"])
        s.assert_no_pending_responses()


def test_micros_key_is_read(world):
    goal = {**world.rows["Goal"]["g2"], "nutrientKey": "vitC_mg"}
    world.days = [{"date": "2026-12-18", "mealCount": 1, "totals": {"micros": json.dumps({"vitC_mg": 33})}}]
    assert dispatch.values_for(goal, NOW.date()) == {"2026-12-18": 33.0}
