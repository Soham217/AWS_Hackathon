"""Open Case polling (DynamoDB safehaven-cases, read-only)."""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from boto3.dynamodb.conditions import Attr


@dataclass(frozen=True)
class OpenCase:
    case_id: str
    portfolio: dict[str, Any]
    expires_at: int | None  # epoch seconds, the Case TTL
    dismissed_sightings: frozenset[str] = field(default_factory=frozenset)
    photo_keys: tuple[str, ...] = ()  # reference photos in S3 (ticket 04)
    face_collection_id: str | None = None  # set by the worker once reference faces are indexed (ticket 07)
    reference_face_count: int = 0


def dismissed_ids(value: Any) -> frozenset[str]:
    """Reads the ``dismissedSightings`` marker written by ticket 09: a list/set of sighting ids, or a map
    keyed by sighting id. Anything else is treated as empty."""
    if isinstance(value, dict):
        return frozenset(str(k) for k in value)
    if isinstance(value, (list, set, tuple, frozenset)):
        return frozenset(str(v) for v in value)
    return frozenset()


def case_from_item(item: dict[str, Any]) -> OpenCase:
    exp = item.get("expiresAt")
    return OpenCase(
        case_id=str(item["caseId"]),
        portfolio=dict(item["portfolio"]),
        expires_at=int(exp) if exp is not None else None,
        dismissed_sightings=dismissed_ids(item.get("dismissedSightings")),
        photo_keys=tuple(str(k) for k in (item.get("photoKeys") or ())),
        face_collection_id=str(item["faceCollectionId"]) if item.get("faceCollectionId") else None,
        reference_face_count=int(item.get("referenceFaceCount") or 0),
    )


class OpenCasePoller:
    """Returns the Cases with status ``open`` that are not past their ``expiresAt``.

    DynamoDB TTL can lag by many hours, so an open Case past ``expiresAt`` is treated as closed here;
    otherwise analysis would run beyond ``caseTimeoutMinutes``. Results are cached for ``poll_seconds``
    of loop time.
    """

    def __init__(self, dynamodb_resource: Any, table_name: str, poll_seconds: float,
                 wall_clock: Callable[[], float] = time.time) -> None:
        self._table = dynamodb_resource.Table(table_name)
        self._poll = poll_seconds
        self._wall = wall_clock
        self._last_poll: float | None = None
        self._cached: list[OpenCase] = []

    def fetch(self) -> list[OpenCase]:
        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {
            "FilterExpression": Attr("status").eq("open"),
            "ConsistentRead": True,
        }
        while True:
            res = self._table.scan(**kwargs)
            items.extend(res.get("Items", []))
            if "LastEvaluatedKey" not in res:
                break
            kwargs["ExclusiveStartKey"] = res["LastEvaluatedKey"]
        now = self._wall()
        cases = [case_from_item(i) for i in items]
        return [c for c in cases if c.expires_at is None or c.expires_at > now]

    def open_cases(self, loop_time: float) -> list[OpenCase]:
        if self._last_poll is None or loop_time - self._last_poll >= self._poll:
            self._cached = self.fetch()
            self._last_poll = loop_time
        return self._cached
