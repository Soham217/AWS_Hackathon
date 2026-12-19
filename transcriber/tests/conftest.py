"""Shared fixtures. Real model, real Polly speech: tests skip with a clear reason when either is unavailable."""
from __future__ import annotations

import os
import pathlib
import sys

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))

from safehaven_transcriber.config import Settings  # noqa: E402

HI_SENTENCE = "लाल जैकेट और नीला बैग वाला छह साल का लड़का"
EN_SENTENCE = "a six year old boy in a red jacket with a blue backpack"


def make_settings(**over) -> Settings:
    base = Settings.from_env({k: v for k, v in os.environ.items() if k.startswith("TRANSCRIBER_")})
    return Settings(**{**base.__dict__, "host": "127.0.0.1", "lazy_load": False, **over})


@pytest.fixture(scope="session")
def model_settings() -> Settings:
    """Settings for the real model. Skips when the model is not in the local cache (tests never download)."""
    s = make_settings()
    try:
        from faster_whisper.utils import download_model

        from safehaven_transcriber.engine import Engine

        for name in Engine(s).model_names():
            download_model(name, local_files_only=True, cache_dir=s.model_dir)
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"Whisper model '{name}' is not downloaded ({type(exc).__name__}). Run: python -m safehaven_transcriber.download")
    return s


@pytest.fixture(scope="session")
def polly():
    """Real Amazon Polly. Skips when AWS credentials or the network are unavailable."""
    try:
        import boto3

        client = boto3.Session(profile_name=os.environ.get("AWS_PROFILE", "safehaven")).client("polly", region_name="us-east-1")
        client.synthesize_speech(Text="ok", VoiceId="Joanna", Engine="neural", OutputFormat="mp3")
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"Amazon Polly is not reachable ({type(exc).__name__}: {str(exc)[:120]}). Set AWS_PROFILE to a profile with polly:SynthesizeSpeech")
    return client


@pytest.fixture(scope="session")
def speech(polly):
    """Callable (text, voice, language) -> Ogg bytes, cached for the session."""
    cache: dict[tuple[str, str, str], bytes] = {}

    def make(text: str, voice: str, language: str) -> bytes:
        key = (text, voice, language)
        if key not in cache:
            r = polly.synthesize_speech(Text=text, VoiceId=voice, Engine="neural", LanguageCode=language, OutputFormat="ogg_vorbis")
            cache[key] = r["AudioStream"].read()
        return cache[key]

    return make
