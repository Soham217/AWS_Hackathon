"""Bounded retries with full-jitter exponential backoff, and the per-minute model call cap."""

from __future__ import annotations

import random
import time
from collections.abc import Callable
from typing import TypeVar

from .types import LlmProviderError

T = TypeVar("T")


def with_retry(fn: Callable[[int], T], max_retries: int, sleep: Callable[[float], None] = time.sleep,
               before_attempt: Callable[[], None] | None = None, base_delay: float = 0.5, max_delay: float = 8.0,
               rand: Callable[[], float] = random.random) -> tuple[T, int]:
    """Runs ``fn(attempt)``; retries only ``LlmProviderError`` with ``retryable`` (429, 5xx, timeouts, network
    errors), at most ``max_retries`` times. ``before_attempt`` runs before every attempt, retries included
    (the worker uses it for the call cap and the call counter; it may raise to stop). Anything else surfaces
    at once. Returns the value and the number of attempts."""
    attempt = 0
    while True:
        if before_attempt is not None:
            before_attempt()
        try:
            return fn(attempt), attempt + 1
        except LlmProviderError as err:
            if not err.retryable or attempt >= max_retries:
                raise
            sleep(rand() * min(max_delay, base_delay * (2 ** attempt)))
            attempt += 1
