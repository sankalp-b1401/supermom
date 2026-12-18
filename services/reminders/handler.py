"""saveReminder, removeReminder, snoozeReminder and registerDevice: AppSync Lambda resolvers (plan §F8).

The app can only read the Reminder model: every change comes through here, so a reminder and its
schedules in EventBridge Scheduler always match.
"""

from __future__ import annotations

import json
import logging
import re
import uuid
from datetime import datetime, timezone

from services.reminders import schedule, scheduler
from services.shared.appsync import gql

log = logging.getLogger()
log.setLevel(logging.INFO)

MAX_REMINDERS = 20
SPEC = "type times daysOfWeek intervalMinutes windowStart windowEnd at"
REMINDER = (f"id ownerId goalId title body schedule {{ {SPEC} }} timezone smartSkip enabled schedulerNames lastFiredAt "
            "deepLink createdAt updatedAt")
EXPO_TOKEN = re.compile(r"Expo(nent)?PushToken\[[\w-]{10,80}\]")


def now() -> datetime:
    return datetime.now(timezone.utc)


def get_mine(caller: str, reminder_id: str) -> dict:
    found = gql(f"query G($id: ID!) {{ getReminder(id: $id) {{ {REMINDER} }} }}", {"id": reminder_id})["getReminder"]
    if not found or found.get("ownerId") != caller:
        raise ValueError("That reminder is gone.")
    return found


def mine(caller: str) -> list[dict]:
    page = gql("query L($o: String!) { remindersByOwner(ownerId: $o, limit: 100) { items { id } } }",
               {"o": caller})["remindersByOwner"]
    return [i for i in page["items"] if i]


def save(caller: str, a: dict) -> dict:
    old = get_mine(caller, a["id"]) if a.get("id") else None
    title = (a.get("title") or "").strip()[:60]
    if not title:
        raise ValueError("Give the reminder a name.")
    if a.get("goalId"):
        goal = gql("query G($id: ID!) { getGoal(id: $id) { ownerId } }", {"id": a["goalId"]})["getGoal"]
        if not goal or goal.get("ownerId") != caller:
            raise ValueError("That goal is gone.")
    if not old and len(mine(caller)) >= MAX_REMINDERS:
        raise ValueError(f"{MAX_REMINDERS} reminders is the most I can keep track of. Delete one first.")
    schedule.zone(a.get("timezone"))
    link = a.get("deepLink") or None
    enabled = a.get("enabled") is not False
    spec = {k: v for k, v in (a.get("schedule") or {}).items() if v is not None}
    # A paused one-time reminder may be in the past; it only has to be valid again when it is switched on.
    wanted = schedule.expressions(spec, now()) if enabled else []
    row = {
        "id": old["id"] if old else str(uuid.uuid4()), "ownerId": caller, "goalId": a.get("goalId") or None,
        "title": title, "body": (a.get("body") or "").strip()[:160] or None, "schedule": spec,
        "timezone": a["timezone"], "smartSkip": a.get("smartSkip") is not False, "enabled": enabled,
        "deepLink": link if link and link.startswith("/") and not link.startswith("//") else None,
        "schedulerNames": (old or {}).get("schedulerNames") or [],
    }
    row["schedulerNames"] = scheduler.sync(row, wanted)
    if not row["goalId"]:
        row.pop("goalId")  # an index key can't be null
    op = "update" if old else "create"
    name = op.capitalize()
    try:
        return gql(f"mutation M($input: {name}ReminderInput!) {{ {op}Reminder(input: $input) {{ {REMINDER} }} }}",
                   {"input": row})[f"{op}Reminder"]
    except Exception:
        if not old:
            scheduler.remove(scheduler.names_of(row))
        raise


def delete(caller: str, a: dict) -> dict:
    found = get_mine(caller, a["id"])
    scheduler.remove(scheduler.names_of(found))
    return gql(f"mutation D($id: ID!) {{ deleteReminder(input: {{id: $id}}) {{ {REMINDER} }} }}",
               {"id": found["id"]})["deleteReminder"]


def snooze(caller: str, a: dict) -> str:
    found = get_mine(caller, a["id"])
    until = schedule.snooze_until(now(), a.get("minutes") or 30)
    scheduler.put(scheduler.snooze_name(found["id"]), schedule.at(until), "UTC",
                  {"reminderId": found["id"], "snoozed": True})
    return until.isoformat().replace("+00:00", "Z")


def register(caller: str, a: dict) -> bool:
    """This phone's push token now belongs to whoever is signed in on it."""
    token = a.get("token") or ""
    if not EXPO_TOKEN.fullmatch(token):
        raise ValueError("That isn't a push token.")
    found = gql("query G($t: ID!) { getDeviceToken(token: $t) { token ownerId } }", {"t": token})["getDeviceToken"]
    if found and found.get("ownerId") == caller:
        return True
    op = "update" if found else "create"
    name = op.capitalize()
    gql(f"mutation M($input: {name}DeviceTokenInput!) {{ {op}DeviceToken(input: $input) {{ token }} }}",
        {"input": {"token": token, "ownerId": caller, "platform": a["platform"]}})
    return True


FIELDS = {"saveReminder": save, "removeReminder": delete, "snoozeReminder": snooze, "registerDevice": register}


def handler(event, _context):
    identity = event.get("identity") or {}
    caller = identity.get("sub") or (identity.get("claims") or {}).get("sub")
    if not caller:
        raise ValueError("Sign in to set reminders.")
    field = (event.get("info") or {}).get("fieldName") or event.get("fieldName")
    out = FIELDS[field](caller, event.get("arguments") or {})
    log.info(json.dumps({"field": field}))
    return out
