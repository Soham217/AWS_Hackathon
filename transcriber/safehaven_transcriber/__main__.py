"""Entry point: python -m safehaven_transcriber. Binds to 127.0.0.1 unless TRANSCRIBER_HOST says otherwise."""
import logging

import uvicorn

from .config import Settings
from .main import create_app


def run() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    settings = Settings.from_env()
    # access_log off: request lines are not needed and nothing about the audio is ever logged.
    uvicorn.run(create_app(settings), host=settings.host, port=settings.port, access_log=False, log_level="info")


if __name__ == "__main__":
    run()
