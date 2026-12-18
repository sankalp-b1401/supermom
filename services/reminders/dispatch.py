"""The dispatcher: EventBridge Scheduler calls it with {"reminderId"} when a reminder is due (plan §F8).

Loads the reminder, its goal and the person's phones; skips if the goal is already met; otherwise sends a push through
Expo. Never raises for a push Expo refused, so a retry can't send the same nudge twice to the phones that got it.
"""

from __future__ import annotations

import json
import logging
import re
import urllib.request
from datetime import datetime, timezone

from services.goals import values
from services.goals.evaluate import evaluate
from services.reminders import scheduler
from services.reminders.handler import REMINDER
from services.reminders.schedule import ScheduleError, zone
from services.shared.appsync import gql

log = logging.getLogger()
log.setLevel(logging.INFO)

EXPO = "https://exp.host/--/api/v2/push/"
REPEAT_S = 120  # the scheduler may deliver twice; two real firings are always further apart
PERIOD_NOW = {"DAILY": "today", "WEEKLY": "this week", "MONTHLY": "this month"}
GOAL = "id ownerId title kind nutrientKey target targetMax unit comparator period startDate active"


def now() -> datetime:
    return datetime.now(timezone.utc)


def values_for(goal: dict, today) -> dict[str, float]:
    return values.values_for(goal, today, gql)


def number(n: float) -> str:
    return f"{n:,.0f}" if abs(n) >= 100 else f"{round(n, 1):g}"


def body_for(reminder: dict, goal: dict | None, progress: dict | None) -> str:
    """The person's own words, or where the goal stands right now."""
    if reminder.get("body"):
        return reminder["body"]
    if not goal:
        return "You asked me to remind you."
    name = goal.get("unit") or ""
    if progress["remaining"] == 1:
        name = re.sub(r"(ss)es$|s$", r"\1", name)  # "1 glass", "1 fruit"
    unit = f" {name}" if name else ""
    left, when = number(progress["remaining"]), PERIOD_NOW[goal["period"]]
    if goal["comparator"] == "AT_MOST":
        return f"{left}{unit} left {when}."
    return f"{left}{unit} to go {when}."


def message(token: str, reminder: dict, goal: dict | None, body: str) -> dict:
    habit = bool(goal) and goal["kind"] == "HABIT"
    link = reminder.get("deepLink") or (f"/goal/{goal['id']}" if goal else "/goals")
    return {"to": token, "title": reminder["title"], "body": body, "sound": "default", "priority": "high",
            "channelId": "reminders", "ttl": 3600, "categoryId": "habit" if habit else "reminder",
            "data": {"reminderId": reminder["id"], "goalId": goal["id"] if goal else None, "url": link}}


def expo(path: str, body) -> dict:
    req = urllib.request.Request(EXPO + path, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as res:
        return json.loads(res.read())["data"]


def gone(result: dict | None) -> bool:
    """Expo says the app was uninstalled or its token replaced."""
    return bool(result) and result.get("status") == "error" and \
        (result.get("details") or {}).get("error") == "DeviceNotRegistered"


def forget(token: str) -> None:
    gql("mutation D($t: ID!) { deleteDeviceToken(input: {token: $t}) { token } }", {"t": token})


def phones(owner: str) -> list[str]:
    """The person's push tokens, dropping any whose last push came back undeliverable."""
    rows = gql("query T($o: String!) { deviceTokensByOwner(ownerId: $o, limit: 20) { items { token lastTicketId } } }",
               {"o": owner})["deviceTokensByOwner"]["items"]
    rows = [r for r in rows if r]
    tickets = [r["lastTicketId"] for r in rows if r.get("lastTicketId")]
    receipts: dict = {}
    if tickets:
        try:
            receipts = expo("getReceipts", {"ids": tickets})
        except Exception as e:  # noqa: BLE001 - only a clean-up: the nudge matters more
            log.warning("receipts: %s", e)
    keep = []
    for r in rows:
        if gone(receipts.get(r.get("lastTicketId"))):
            forget(r["token"])
        else:
            keep.append(r["token"])
    return keep


def send(messages: list[dict]) -> int:
    sent = 0
    for m, ticket in zip(messages, expo("send", messages)):
        if ticket.get("status") == "ok":
            sent += 1
            gql("mutation U($i: UpdateDeviceTokenInput!) { updateDeviceToken(input: $i) { token } }",
                {"i": {"token": m["to"], "lastTicketId": ticket.get("id")}})
        elif gone(ticket):
            forget(m["to"])
        else:
            log.warning("push refused: %s", (ticket.get("details") or {}).get("error") or ticket.get("message"))
    return sent


def fire(reminder_id: str, snoozed: bool = False) -> str:
    r = gql(f"query G($id: ID!) {{ getReminder(id: $id) {{ {REMINDER} }} }}", {"id": reminder_id})["getReminder"]
    if not r:
        return "gone"  # deleted while this was on its way
    if not r.get("enabled") and not snoozed:  # a snoozed one-time reminder is already over; pausing drops snoozes
        return "paused"
    t = now()
    last = r.get("lastFiredAt")
    if last and (t - datetime.fromisoformat(last.replace("Z", "+00:00"))).total_seconds() < REPEAT_S:
        return "repeat"

    goal = progress = None
    if r.get("goalId"):
        goal = gql(f"query G($id: ID!) {{ getGoal(id: $id) {{ {GOAL} }} }}", {"id": r["goalId"]})["getGoal"]
        if not goal or goal.get("ownerId") != r["ownerId"]:
            scheduler.remove(scheduler.names_of(r))  # its goal was deleted: nothing left to remind about
            return "goal gone"
        try:
            local = t.astimezone(zone(r["timezone"]))
        except ScheduleError:
            local = t
        progress = evaluate(goal, values_for(goal, local.date()), local)
        # Met already: nothing to nudge. Over a limit: a reminder would only be a telling-off.
        if r.get("smartSkip") is not False and progress["status"] in ("ACHIEVED", "OVER"):
            return "skipped"

    to = phones(r["ownerId"])
    if not to:
        return "no phone"
    body = body_for(r, goal, progress)
    sent = send([message(token, r, goal, body) for token in to])
    if sent:
        gql("mutation U($i: UpdateReminderInput!) { updateReminder(input: $i) { id } }",
            {"i": {"id": r["id"], "lastFiredAt": t.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                   # a one-time reminder is over once it has fired (its schedule deletes itself)
                   **({"enabled": False} if r["schedule"]["type"] == "ONCE" and not snoozed else {})}})
    return "sent" if sent else "refused"


def handler(event, _context):
    result = fire(event["reminderId"], bool(event.get("snoozed")))
    log.info(json.dumps({"reminderId": event["reminderId"], "result": result}))
    return result
