"""Structured JSON log lines for the edge gateway (one object per line on stdout)."""

from __future__ import annotations

import json
from typing import Any


def log_event(level: str, message: str, **fields: Any) -> None:
    print(json.dumps({"level": level, "message": message, **fields}, default=str), flush=True)
