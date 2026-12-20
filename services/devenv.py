"""Local development only: loads GEMINI_API_KEY (and other keys) from the repo's .env into the environment
without printing them. Lambdas get their keys from Amplify secrets instead."""

import os
from pathlib import Path


def load(keys: tuple[str, ...] = ("GEMINI_API_KEY",)) -> None:
    env = Path(__file__).resolve().parents[1] / ".env"
    if not env.exists():
        return
    for line in env.read_text(encoding="utf-8").splitlines():
        k, _, v = line.partition("=")
        if k.strip() in keys and not os.environ.get(k.strip()):
            os.environ[k.strip()] = v.split(" #")[0].strip().strip('"').strip("'")
