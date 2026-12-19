"""The NVIDIA API key: the NVIDIA_API_KEY environment variable first. Only outside the deployed container, the
gitignored .secrets/nvidia.env is the fallback. The key is never logged and never written anywhere."""

from __future__ import annotations

import os
from collections.abc import Mapping
from pathlib import Path

KEY_NAME = "NVIDIA_API_KEY"


def is_deployed(env: Mapping[str, str] | None = None) -> bool:
    """True in the deployed container (Dockerfile sets NODE_ENV=production; ECS sets the metadata URI)."""
    e = os.environ if env is None else env
    return (e.get("NODE_ENV") == "production" or e.get("SAFEHAVEN_ENV") == "production"
            or bool(e.get("ECS_CONTAINER_METADATA_URI_V4") or e.get("ECS_CONTAINER_METADATA_URI")))


def local_secrets_file() -> Path:
    return Path(__file__).resolve().parents[3] / ".secrets" / "nvidia.env"


def load_nvidia_api_key(env: Mapping[str, str] | None = None, file: Path | None = None) -> str | None:
    e = os.environ if env is None else env
    from_env = (e.get(KEY_NAME) or "").strip()
    if from_env:
        return from_env
    if is_deployed(e):
        return None
    try:
        text = (file or local_secrets_file()).read_text(encoding="utf-8-sig")
    except OSError:
        return None
    for line in text.splitlines():
        name, sep, value = line.partition("=")
        if sep and name.strip() == KEY_NAME:
            v = value.strip().strip("\"'")
            if v:
                return v
    return None
