"""Cost protection: a per-minute call cap and bounded retries with backoff for throttling."""

from __future__ import annotations

import random
import time
from collections import deque
from collections.abc import Callable
from typing import TypeVar

from botocore.exceptions import ClientError

from . import logging_util as lg

T = TypeVar("T")

THROTTLE_CODES = frozenset({
    "ThrottlingException",
    "ThrottledException",
    "TooManyRequestsException",
    "ProvisionedThroughputExceededException",
    "ServiceUnavailableException",
    "ModelTimeoutException",
    "ModelNotReadyException",
    "RequestLimitExceeded",
    "LimitExceededException",
    "InternalServerException",
})


class CallBudgetExceeded(Exception):
    """The per-minute cap on paid calls is used up; the caller skips this unit of work."""


class CallLimiter:
    """Sliding 60 second window. Every attempt, including retries, counts against the cap."""

    def __init__(self, name: str, max_per_minute: int, clock: Callable[[], float] = time.monotonic) -> None:
        self.name = name
        self.max_per_minute = max_per_minute
        self._clock = clock
        self._calls: deque[float] = deque()

    def _trim(self, now: float) -> None:
        while self._calls and now - self._calls[0] >= 60.0:
            self._calls.popleft()

    def acquire(self) -> None:
        now = self._clock()
        self._trim(now)
        if len(self._calls) >= self.max_per_minute:
            raise CallBudgetExceeded(f"{self.name}: cap of {self.max_per_minute} calls per minute reached")
        self._calls.append(now)

    def used(self) -> int:
        self._trim(self._clock())
        return len(self._calls)


def is_throttle(err: BaseException) -> bool:
    return isinstance(err, ClientError) and err.response.get("Error", {}).get("Code") in THROTTLE_CODES


def call_with_retry(
    fn: Callable[[], T],
    limiter: CallLimiter,
    max_retries: int,
    sleep: Callable[[float], None] = time.sleep,
    base_delay: float = 0.5,
    max_delay: float = 8.0,
    what: str = "aws call",
) -> T:
    """Runs ``fn`` under the call cap. Retries only throttling and transient service errors, at most
    ``max_retries`` times, with full-jitter exponential backoff. Other errors surface immediately."""
    attempt = 0
    while True:
        limiter.acquire()
        try:
            return fn()
        except Exception as err:
            if not is_throttle(err) or attempt >= max_retries:
                raise
            delay = random.uniform(0, min(max_delay, base_delay * (2 ** attempt)))
            lg.warn("throttled, backing off", what=what, attempt=attempt + 1, delaySeconds=round(delay, 2),
                    error=lg.describe_error(err))
            sleep(delay)
            attempt += 1
