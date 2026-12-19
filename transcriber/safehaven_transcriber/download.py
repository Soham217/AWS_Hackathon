"""Download the configured Whisper model into the local cache: python -m safehaven_transcriber.download"""
from faster_whisper.utils import download_model

from .config import Settings


def run() -> None:
    s = Settings.from_env()
    path = download_model(s.model, cache_dir=s.model_dir)
    print(f"model {s.model} is at {path}")


if __name__ == "__main__":
    run()