"""OpenRouter-hosted API: OpenAI-compatible chat/completions, same transport as the NVIDIA provider.

Only the provider name and the API key source differ (``OPENROUTER_API_KEY``, from the environment or the
gitignored ``.secrets/.env`` outside the deployed container).
"""

from __future__ import annotations

import time
from collections.abc import Callable

from .nvidia import NvidiaProvider


class OpenRouterProvider(NvidiaProvider):
    provider = "openrouter"
    key_name = "OPENROUTER_API_KEY"
    key_hint = ".secrets/.env"

    def __init__(self, settings, api_key: Callable[[], str | None],
                 before_attempt: Callable[[], None] | None = None,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        super().__init__(settings, api_key, before_attempt, sleep)
        # Reasoning models otherwise spend the whole budget thinking and return no answer.
        if settings.reasoning_effort == "off":
            self.extra_body = {"reasoning": {"enabled": False}}
        elif settings.reasoning_effort:
            self.extra_body = {"reasoning": {"effort": settings.reasoning_effort}}
