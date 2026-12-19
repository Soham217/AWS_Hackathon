"""Settings read from the environment (TRANSCRIBER_*). Defaults are safe for a developer machine."""
from __future__ import annotations

import os
from dataclasses import dataclass, field

# Matches the browser recorder: at most 60 seconds, at most 5 MB (backend/src/utils/audioType.ts).
MAX_SECONDS = 60
MAX_BYTES = 5 * 1024 * 1024


def _bool(value: str | None, default: bool) -> bool:
    if value is None or value == "":
        return default
    return value.strip().lower() in ("1", "true", "yes", "on")


def _pairs(value: str) -> dict:
    """"hi=repo/id,ta=other/id" -> {"hi": "repo/id", "ta": "other/id"}. Empty string = no overrides."""
    out = {}
    for item in filter(None, (x.strip() for x in value.split(","))):
        code, _, name = item.partition("=")
        if not name.strip() or len(code.strip()) != 2:
            raise ValueError("TRANSCRIBER_LANGUAGE_MODELS must look like hi=owner/model,ta=owner/model")
        out[code.strip().lower()] = name.strip()
    return out


@dataclass(frozen=True)
class Settings:
    #: Default speech-to-text model. Used for every language that has no entry in `language_models`.
    model: str = "small"
    #: Small multilingual Whisper used only to identify the language (a 2-way hi/en choice is easy for it and it
    #: costs ~1/3 of `small`). Empty = identify with `model` itself.
    lid_model: str = "base"
    #: Language code -> model that transcribes that language. Hindi: a Hindi fine-tune of Whisper small
    #: (CC-BY-4.0) that scored a WER of 0.00-0.03 on the test sentences against 0.30 for stock small.
    language_models: dict = field(default_factory=lambda: {"hi": "collabora/faster-whisper-small-hindi"})
    compute_type: str = "int8"
    #: ISO 639-1 codes Whisper may choose between. The detected-language probabilities are compared
    #: only across this list, so a Hindi clip cannot come back as Urdu (or any other language).
    languages: tuple[str, ...] = ("hi", "en")
    host: str = "127.0.0.1"
    port: int = 8765
    lazy_load: bool = False
    #: Transcriptions that may run at once. Each holds the model's working memory and several CPU threads.
    max_concurrency: int = 1
    #: How long a request waits for a free slot before getting 503 "busy".
    queue_wait_seconds: float = 45.0
    max_seconds: float = MAX_SECONDS
    #: Browsers add a little container padding; allow this much beyond max_seconds.
    duration_tolerance_seconds: float = 1.0
    max_bytes: int = MAX_BYTES
    #: 1 = greedy decoding. On this CPU it is ~1.5x faster than beam 5 with the same key words recovered.
    beam_size: int = 1
    vad_filter: bool = True
    #: 0 lets CTranslate2 choose (all performance cores).
    cpu_threads: int = 0
    model_dir: str | None = None

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> "Settings":
        e = os.environ if env is None else env
        d = Settings()
        langs = tuple(x.strip().lower() for x in e.get("TRANSCRIBER_LANGUAGES", ",".join(d.languages)).split(",") if x.strip())
        s = Settings(
            model=e.get("TRANSCRIBER_MODEL", d.model),
            lid_model=e.get("TRANSCRIBER_LID_MODEL", d.lid_model),
            language_models=_pairs(e["TRANSCRIBER_LANGUAGE_MODELS"]) if "TRANSCRIBER_LANGUAGE_MODELS" in e else dict(d.language_models),
            compute_type=e.get("TRANSCRIBER_COMPUTE_TYPE", d.compute_type),
            languages=langs,
            host=e.get("TRANSCRIBER_HOST", d.host),
            port=int(e.get("TRANSCRIBER_PORT", d.port)),
            lazy_load=_bool(e.get("TRANSCRIBER_LAZY_LOAD"), d.lazy_load),
            max_concurrency=int(e.get("TRANSCRIBER_MAX_CONCURRENCY", d.max_concurrency)),
            queue_wait_seconds=float(e.get("TRANSCRIBER_QUEUE_WAIT_SECONDS", d.queue_wait_seconds)),
            beam_size=int(e.get("TRANSCRIBER_BEAM_SIZE", d.beam_size)),
            vad_filter=_bool(e.get("TRANSCRIBER_VAD_FILTER"), d.vad_filter),
            cpu_threads=int(e.get("TRANSCRIBER_CPU_THREADS", d.cpu_threads)),
            model_dir=e.get("TRANSCRIBER_MODEL_DIR") or None,
        )
        s.validate()
        return s

    def validate(self) -> None:
        if not self.languages:
            raise ValueError("TRANSCRIBER_LANGUAGES must list at least one language code")
        if not all(len(c) == 2 and c.isalpha() for c in self.languages):
            raise ValueError("TRANSCRIBER_LANGUAGES must be comma separated two-letter codes, for example hi,en")
        if not 1 <= self.max_concurrency <= 4:
            raise ValueError("TRANSCRIBER_MAX_CONCURRENCY must be between 1 and 4")
