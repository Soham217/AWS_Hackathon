"""Makes a provider message safe to log and to show: removes API keys and bearer tokens, base64 payloads
(images) and anything past 300 characters. Request bodies are never included in the first place."""

from __future__ import annotations

import re
from collections.abc import Iterable

MAX_LENGTH = 300

_BEARER = re.compile(r"Bearer\s+[A-Za-z0-9._~+/=-]+", re.IGNORECASE)
_NVAPI = re.compile(r"nvapi-[A-Za-z0-9_-]+")
_DATA_URL = re.compile(r"data:[a-z]+/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+", re.IGNORECASE)
_LONG = re.compile(r"[A-Za-z0-9+/=]{200,}")
_SPACE = re.compile(r"\s+")


def sanitise(message: str, secrets: Iterable[str | None] = ()) -> str:
    out = message
    for s in secrets:
        if s and len(s) >= 8:
            out = out.replace(s, "[redacted]")
    out = _BEARER.sub("Bearer [redacted]", out)
    out = _NVAPI.sub("[redacted]", out)
    out = _DATA_URL.sub("[image data removed]", out)
    out = _LONG.sub("[long data removed]", out)
    out = _SPACE.sub(" ", out).strip()
    return out[:MAX_LENGTH] + "..." if len(out) > MAX_LENGTH else out
