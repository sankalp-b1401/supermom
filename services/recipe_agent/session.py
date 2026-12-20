"""What the agent remembers between the cook's messages: the source notes, the draft, what was asked and answered.

Saved to S3 as agent-sessions/{jobId}/{turn}.json, where `turn` is the ImportJob's agentTurn: the number of the
message the cook is replying to. Each turn reads one file and writes the next, so when Step Functions retries a turn
it starts from the same state instead of applying the reply twice. The app can't read this folder.
"""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field, fields

from services.recipe_agent import rules

MAX_NOTES = 40_000
CHAT_KEPT = 12


@dataclass
class Session:
    jobId: str
    sourceType: str
    turn: int = 0  # messages the agent has sent that wait for the cook
    notes: str = ""  # what the source says, as read by read_source
    meta: dict = field(default_factory=dict)  # title, creator, url of the source
    language: str = "English"  # the input's, and so the recipe's (wording.language)
    amounts: list[dict] = field(default_factory=list)  # each ingredient's amount as read a second time
    draft: dict | None = None
    asked: dict[str, int] = field(default_factory=dict)  # gap id → how many replies about it weren't usable
    blank: dict[str, str] = field(default_factory=dict)  # gap id → label: the cook said to leave it blank
    resolved: list[str] = field(default_factory=list)  # "other:" gaps the cook's answer settled
    confirmed: dict = field(default_factory=dict)  # "check:" gap id → the value the cook confirmed
    offered: dict[str, dict] = field(default_factory=dict)  # gap id → the estimate shown to the cook
    reviewed: str = ""  # the ingredient lines the final check last looked at (duplicates.signature)
    reviewed: str = ""  # the ingredient lines the final check last looked at (duplicates.signature)
    chat: list[dict] = field(default_factory=list)  # [{"role": "cook" | "supermom", "text"}]

    def gaps(self) -> list[dict]:
        return rules.gaps(self.draft, settled=set(self.blank) | set(self.resolved), confirmed=self.confirmed)

    def say(self, role: str, text: str) -> None:
        self.chat = [*self.chat, {"role": role, "text": text[:2000]}][-CHAT_KEPT:]

    def dumps(self) -> str:
        return json.dumps(asdict(self), ensure_ascii=False)

    @classmethod
    def loads(cls, raw: str | bytes) -> Session:
        known = {f.name for f in fields(cls)}
        return cls(**{k: v for k, v in json.loads(raw).items() if k in known})


def _key(job_id: str, turn: int) -> str:
    return f"agent-sessions/{job_id}/{turn}.json"


def _s3():
    import boto3

    return boto3.client("s3")


def load(job_id: str, turn: int) -> Session:
    obj = _s3().get_object(Bucket=os.environ["IMPORT_BUCKET"], Key=_key(job_id, turn))
    return Session.loads(obj["Body"].read())


def save(s: Session) -> None:
    _s3().put_object(Bucket=os.environ["IMPORT_BUCKET"], Key=_key(s.jobId, s.turn), Body=s.dumps().encode(),
                     ContentType="application/json")
