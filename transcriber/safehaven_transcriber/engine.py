"""Whisper (faster-whisper / CTranslate2) wrapper: bounded decoding, restricted language choice, one model per process."""
from __future__ import annotations

import threading
from dataclasses import dataclass

import av
import numpy as np

from .config import Settings

SAMPLE_RATE = 16_000


class AudioError(Exception):
    """The upload is not usable audio. `code` is returned to the caller."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Result:
    text: str
    language: str
    language_probability: float
    duration_seconds: float
    model: str


def decode_audio(path: str, max_seconds: float) -> np.ndarray:
    """Decode any container PyAV/ffmpeg understands to 16 kHz mono float32.

    Decoding stops with AudioError as soon as the clip is longer than `max_seconds`, so a small file
    that expands to hours of audio cannot exhaust memory.
    """
    limit = int(max_seconds * SAMPLE_RATE)
    chunks: list[np.ndarray] = []
    total = 0
    try:
        with av.open(path) as container:
            stream = next((s for s in container.streams if s.type == "audio"), None)
            if stream is None:
                raise AudioError("invalid_audio", "The file has no audio track")
            resampler = av.AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
            for frame in container.decode(stream):
                for out in resampler.resample(frame):
                    chunk = out.to_ndarray().reshape(-1)
                    total += chunk.size
                    if total > limit:
                        raise AudioError("audio_too_long", f"The recording is longer than {int(max_seconds)} seconds")
                    chunks.append(chunk)
            for out in resampler.resample(None):
                chunk = out.to_ndarray().reshape(-1)
                total += chunk.size
                if total > limit:
                    raise AudioError("audio_too_long", f"The recording is longer than {int(max_seconds)} seconds")
                chunks.append(chunk)
    except AudioError:
        raise
    except Exception as exc:  # av raises many error types for corrupt or unsupported input
        raise AudioError("invalid_audio", "The file is not a supported audio recording") from exc
    if total == 0:
        raise AudioError("invalid_audio", "The recording contains no audio")
    return np.concatenate(chunks).astype(np.float32) / 32768.0


def choose_language(probs: dict[str, float], allowed: tuple[str, ...]) -> tuple[str, float]:
    """Pick the most probable language among `allowed` and renormalise its probability over that list.

    Whisper ranks ~99 languages. Hindi speech can rank Urdu first (the two share most spoken vocabulary),
    so the unrestricted top choice is not used; only the allowed languages compete.
    """
    scores = {code: float(probs.get(code, 0.0)) for code in allowed}
    best = max(scores, key=lambda c: scores[c])
    total = sum(scores.values())
    return best, (scores[best] / total) if total > 0 else 0.0


class Engine:
    """Holds the Whisper models: one to identify the language, one per language (or the default) to transcribe.

    Language identification and transcription are separate steps, so a language-specific fine-tune can be
    plugged in per language without losing automatic language detection. Loading is thread-safe and happens once.
    """

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._models: dict[str, object] = {}
        self._lock = threading.Lock()

    @property
    def loaded(self) -> bool:
        return bool(self._models)

    def model_names(self) -> list[str]:
        s = self.settings
        names = [s.model, *s.language_models.values()]
        if s.lid_model and len(s.languages) > 1:
            names.insert(0, s.lid_model)
        return list(dict.fromkeys(names))

    def load(self):
        with self._lock:
            if not self._models:
                from faster_whisper import WhisperModel  # imported here so config tests stay light

                s = self.settings
                self._models = {
                    name: WhisperModel(name, device="cpu", compute_type=s.compute_type, cpu_threads=s.cpu_threads, download_root=s.model_dir)
                    for name in self.model_names()
                }
            return self._models

    def _model_for(self, language: str) -> str:
        return self.settings.language_models.get(language, self.settings.model)

    def identify_language(self, models: dict, audio: np.ndarray) -> tuple[str, float]:
        s = self.settings
        if len(s.languages) == 1:
            return s.languages[0], 1.0
        detector = models[s.lid_model or s.model]
        _, _, all_probs = detector.detect_language(audio)
        return choose_language(dict(all_probs), s.languages)

    def transcribe(self, audio: np.ndarray) -> Result:
        models = self.load()
        s = self.settings
        language, probability = self.identify_language(models, audio)
        name = self._model_for(language)
        segments, _ = models[name].transcribe(
            audio, language=language, beam_size=s.beam_size, vad_filter=s.vad_filter, condition_on_previous_text=False
        )
        text = " ".join(seg.text.strip() for seg in segments).strip()
        return Result(text, language, probability, len(audio) / SAMPLE_RATE, name)