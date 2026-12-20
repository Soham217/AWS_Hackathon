"""API keys for the model providers: the environment variable first. Only outside the deployed container,
the gitignored ``.secrets`` files are the fallback (``nvidia.env`` then ``.env`` for NVIDIA, ``.env`` for OpenRouter).
The keys are never logged and never written anywhere."""

from __future__ import annotations

import os
from collections.abc import Mapping
from pathlib import Path

NVIDIA_KEY_NAME = "NVIDIA_API_KEY"
OPENROUTER_KEY_NAME = "OPENROUTER_API_KEY"


def is_deployed(env: Mapping[str, str] | None = None) -> bool:
    """True in the deployed container (Dockerfile sets NODE_ENV=production; ECS sets the metadata URI)."""
    e = os.environ if env is None else env
    return (e.get("NODE_ENV") == "production" or e.get("SAFEHAVEN_ENV") == "production"
            or bool(e.get("ECS_CONTAINER_METADATA_URI_V4") or e.get("ECS_CONTAINER_METADATA_URI")))


def local_secrets_file() -> Path:
    return Path(__file__).resolve().parents[3] / ".secrets" / "nvidia.env"


def local_env_file() -> Path:
    return Path(__file__).resolve().parents[3] / ".secrets" / ".env"


def _read_key(name: str, file: Path) -> str | None:
    try:
        text = file.read_text(encoding="utf-8-sig")
    except OSError:
        return None
    for line in text.splitlines():
        key, sep, value = line.partition("=")
        if sep and key.strip() == name:
            v = value.strip().strip("\"'")
            if v:
                return v
    return None


def _load(name: str, file: Path, env: Mapping[str, str] | None = None) -> str | None:
    e = os.environ if env is None else env
    from_env = (e.get(name) or "").strip()
    if from_env:
        return from_env
    if is_deployed(e):
        return None
    return _read_key(name, file)


def load_nvidia_api_key(env: Mapping[str, str] | None = None, file: Path | None = None) -> str | None:
    key = _load(NVIDIA_KEY_NAME, file or local_secrets_file(), env)
    if key is None and file is None and not is_deployed(os.environ if env is None else env):
        key = _read_key(NVIDIA_KEY_NAME, local_env_file())  # one .secrets/.env for every provider key
    return key


def load_openrouter_api_key(env: Mapping[str, str] | None = None, file: Path | None = None) -> str | None:
    return _load(OPENROUTER_KEY_NAME, file or local_env_file(), env)
