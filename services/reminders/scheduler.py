"""The reminder group in EventBridge Scheduler: schedules named rem-{reminderId}-{n}, plus rem-{reminderId}-snooze."""

from __future__ import annotations

import json
import os

_client = None


def client():
    global _client
    if _client is None:
        import boto3

        _client = boto3.client("scheduler")
    return _client


def put(name: str, expression: str, tz: str, payload: dict) -> None:
    once = expression.startswith("at(")
    args = {
        "Name": name, "GroupName": os.environ["SCHEDULE_GROUP"],
        "ScheduleExpression": expression, "ScheduleExpressionTimezone": "UTC" if once else tz,
        "FlexibleTimeWindow": {"Mode": "OFF"}, "State": "ENABLED",
        "ActionAfterCompletion": "DELETE" if once else "NONE",
        "Target": {
            "Arn": os.environ["DISPATCHER_ARN"], "RoleArn": os.environ["SCHEDULER_ROLE_ARN"],
            "Input": json.dumps(payload),
            # A late nudge is worse than none: give up after 10 minutes.
            "RetryPolicy": {"MaximumEventAgeInSeconds": 600, "MaximumRetryAttempts": 2},
        },
    }
    try:
        client().create_schedule(**args)
    except client().exceptions.ConflictException:
        client().update_schedule(**args)


def remove(names) -> None:
    for name in names:
        try:
            client().delete_schedule(Name=name, GroupName=os.environ["SCHEDULE_GROUP"])
        except client().exceptions.ResourceNotFoundException:
            pass


def snooze_name(reminder_id: str) -> str:
    return f"rem-{reminder_id}-snooze"


def names_of(reminder: dict) -> list[str]:
    return [*(reminder.get("schedulerNames") or []), snooze_name(reminder["id"])]


def sync(reminder: dict, expressions: list[str]) -> list[str]:
    """Makes the reminder's schedules match, and returns their names. No expressions (paused) removes them all."""
    names = [f"rem-{reminder['id']}-{n}" for n in range(len(expressions))]
    for name, expression in zip(names, expressions):
        put(name, expression, reminder["timezone"], {"reminderId": reminder["id"]})
    remove([n for n in names_of(reminder) if n not in names])
    return names
