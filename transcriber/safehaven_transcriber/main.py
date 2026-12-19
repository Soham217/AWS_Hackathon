"""Local transcription service. Audio in, transcript out. Nothing is stored and no audio or text is logged."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import tempfile
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .config import Settings
from .engine import AudioError, Engine, decode_audio

log = logging.getLogger("safehaven.transcriber")

# Containers the browser recorder produces, plus the formats Polly and phones commonly give.
ALLOWED_TYPES = ("audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/flac", "video/webm", "video/mp4")


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)


def create_app(settings: Settings | None = None, engine: Engine | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    engine = engine or Engine(settings)
    slots = asyncio.Semaphore(settings.max_concurrency)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if not settings.lazy_load:
            await run_in_threadpool(engine.load)
            log.info("model %s (%s) loaded", settings.model, settings.compute_type)
        yield

    app = FastAPI(title="SafeHaven local transcriber", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.settings = settings
    app.state.engine = engine

    @app.get("/health")
    async def health() -> dict:
        return {
            "status": "ok",
            "model": settings.model,
            "lidModel": settings.lid_model or settings.model,
            "languageModels": settings.language_models,
            "computeType": settings.compute_type,
            "languages": list(settings.languages),
            "modelLoaded": engine.loaded,
            "maxConcurrency": settings.max_concurrency,
        }

    @app.post("/transcribe")
    async def transcribe(request: Request):
        """Body: raw audio with an audio/* Content-Type, or multipart/form-data with an `audio` file part."""
        declared = request.headers.get("content-length")
        # Multipart framing adds a few hundred bytes; the exact size is checked again on the audio itself.
        if declared is not None and declared.isdigit() and int(declared) > settings.max_bytes + 4096:
            return _error(413, "audio_too_large", f"The recording is larger than {settings.max_bytes // (1024 * 1024)} MB")

        ctype = request.headers.get("content-type", "").split(";")[0].strip().lower()
        fd, path = tempfile.mkstemp(prefix="sh-", suffix=".bin")
        try:
            with os.fdopen(fd, "wb") as out:
                if ctype == "multipart/form-data":
                    form = await request.form(max_files=1, max_fields=2)
                    part = form.get("audio")
                    if part is None or not hasattr(part, "read"):
                        return _error(400, "audio_missing", "Send the recording as the `audio` form field")
                    size = 0
                    while chunk := await part.read(1 << 20):
                        size += len(chunk)
                        if size > settings.max_bytes:
                            return _error(413, "audio_too_large", "The recording is larger than 5 MB")
                        out.write(chunk)
                else:
                    if ctype not in ALLOWED_TYPES:
                        return _error(415, "unsupported_media_type", "Send audio/webm, audio/ogg or audio/mp4, or multipart/form-data")
                    size = 0
                    async for chunk in request.stream():
                        size += len(chunk)
                        if size > settings.max_bytes:
                            return _error(413, "audio_too_large", "The recording is larger than 5 MB")
                        out.write(chunk)
            if size == 0:
                return _error(400, "audio_missing", "The recording is empty")

            try:
                await asyncio.wait_for(slots.acquire(), timeout=settings.queue_wait_seconds)
            except asyncio.TimeoutError:
                return _error(503, "busy", "The transcriber is busy, try again shortly")
            try:
                max_len = settings.max_seconds + settings.duration_tolerance_seconds
                audio = await run_in_threadpool(decode_audio, path, max_len)
                result = await run_in_threadpool(engine.transcribe, audio)
            finally:
                slots.release()
        except AudioError as exc:
            return _error(422, exc.code, str(exc))
        finally:
            with contextlib.suppress(OSError):
                os.remove(path)  # the upload never outlives the request

        return {
            "text": result.text,
            "language": result.language,
            "languageProbability": round(result.language_probability, 4),
            "durationSeconds": round(result.duration_seconds, 2),
            "model": result.model,
        }

    return app
