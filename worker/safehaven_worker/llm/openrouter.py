"""OpenRouter-hosted API: OpenAI-compatible chat/completions, same transport as the NVIDIA provider.

Only the provider name and the API key source differ (``OPENROUTER_API_KEY``, from the environment or the
gitignored ``.secrets/.env`` outside the deployed container).
"""

from __future__ import annotations

from .nvidia import NvidiaProvider


class OpenRouterProvider(NvidiaProvider):
    provider = "openrouter"
    key_name = "OPENROUTER_API_KEY"
    key_hint = ".secrets/.env"
