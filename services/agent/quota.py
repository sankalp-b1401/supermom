"""Daily agent quota (plan §F5 "Safety, cost & quality"): 60 messages per user per day, counted in UsageCounter.

One atomic DynamoDB update per message: it creates the day's counter if needed and adds 1, but only while the
count is under the limit, so two quick messages can't both slip past it. Days are India days (Asia/Kolkata).
The record is written in Amplify's shape (id, __typename, timestamps) so the app can read it over AppSync, and it
expires two days later (TTL).
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import boto3
from botocore.exceptions import ClientError

DAILY_MESSAGES = 60
MAX_CHARS = 2000
MAX_TOOL_CALLS = 8  # per turn; enforced by the agent loop (P3-2)
IST = timezone(timedelta(hours=5, minutes=30))


class QuotaExceeded(Exception):
    """Today's messages are used up. The message is safe to show."""


@dataclass(frozen=True)
class Usage:
    used: int
    limit: int = DAILY_MESSAGES

    @property
    def remaining(self) -> int:
        return max(0, self.limit - self.used)


def today(now: datetime | None = None) -> str:
    return (now or datetime.now(timezone.utc)).astimezone(IST).date().isoformat()


def _table():
    return boto3.resource("dynamodb").Table(os.environ["USAGE_TABLE"])


def take_message(user_id: str, now: datetime | None = None, table=None) -> Usage:
    """Count one message for today, or raise QuotaExceeded if the day's limit is reached."""
    now = now or datetime.now(timezone.utc)
    day = today(now)
    stamp = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    try:
        out = (table or _table()).update_item(
            Key={"id": f"{user_id}#{day}"},
            UpdateExpression=(
                "SET ownerId = :o, #d = :d, #tn = :tn, createdAt = if_not_exists(createdAt, :now), "
                "updatedAt = :now, #ttl = :ttl ADD messages :one"
            ),
            ConditionExpression="attribute_not_exists(messages) OR messages < :max",
            ExpressionAttributeNames={"#d": "date", "#tn": "__typename", "#ttl": "ttl"},
            ExpressionAttributeValues={
                ":o": user_id,
                ":d": day,
                ":tn": "UsageCounter",
                ":now": stamp,
                ":ttl": int((now + timedelta(days=2)).timestamp()),
                ":one": 1,
                ":max": DAILY_MESSAGES,
            },
            ReturnValues="UPDATED_NEW",
        )
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
            raise QuotaExceeded(
                f"That's all {DAILY_MESSAGES} messages for today. Supermom will be back tomorrow!"
            ) from e
        raise
    return Usage(used=int(out["Attributes"]["messages"]))
