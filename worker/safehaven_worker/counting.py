"""Counts the real API calls a boto3 client makes (botocore ``before-call`` event). Nothing is replaced:
the client still talks to AWS. Used for the shutdown summary and by the no-open-Case test."""

from __future__ import annotations

import threading
from collections import Counter
from typing import Any


class CallCounter:
    def __init__(self) -> None:
        self._counts: Counter[str] = Counter()
        self._lock = threading.Lock()

    def attach(self, client: Any) -> Any:
        service = client.meta.service_model.service_name
        client.meta.events.register("before-call.*.*", lambda model, **_: self._add(service, model.name))
        return client

    def record(self, name: str, operation: str = "call") -> None:
        """Counts a call made outside boto3 (the model provider adapter counts every attempt as `llm.call`)."""
        self._add(name, operation)

    def _add(self, service: str, operation: str) -> None:
        with self._lock:
            self._counts[f"{service}.{operation}"] += 1

    def count(self, prefix: str = "") -> int:
        with self._lock:
            return sum(n for k, n in self._counts.items() if k.startswith(prefix))

    def snapshot(self) -> dict[str, int]:
        with self._lock:
            return dict(self._counts)
