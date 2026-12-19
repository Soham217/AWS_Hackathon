"""Structured (JSON lines) logging. Never log image bytes, emails or description text."""

from __future__ import annotations

import json
import logging
import sys
from datetime import datetime, timezone
from typing import Any

_logger = logging.getLogger("safehaven_worker")


def setup_logging(level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(logging.Formatter("%(message)s"))
    _logger.handlers[:] = [handler]
    _logger.setLevel(level)
    _logger.propagate = False


def log(level: str, message: str, **fields: Any) -> None:
    record = {"time": datetime.now(timezone.utc).isoformat(), "level": level, "message": message, **fields}
    _logger.log(getattr(logging, level.upper()), json.dumps(record, default=str))


def info(message: str, **fields: Any) -> None:
    log("info", message, **fields)


def warn(message: str, **fields: Any) -> None:
    log("warning", message, **fields)


def error(message: str, **fields: Any) -> None:
    log("error", message, **fields)


def describe_error(err: BaseException) -> str:
    return f"{type(err).__name__}: {err}"
