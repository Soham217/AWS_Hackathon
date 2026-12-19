"""Unit tests that need neither the model nor AWS."""
import io
import wave

import numpy as np
import pytest
from fastapi.testclient import TestClient

from safehaven_transcriber.config import Settings
from safehaven_transcriber.engine import AudioError, Engine, choose_language, decode_audio
from safehaven_transcriber.main import create_app


def wav_bytes(seconds: float, rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        t = np.arange(int(seconds * rate)) / rate
        w.writeframes((np.sin(2 * np.pi * 440 * t) * 8000).astype(np.int16).tobytes())
    return buf.getvalue()


class FakeEngine(Engine):
    """Never loads a model. Records what it was given."""

    def __init__(self, settings: Settings) -> None:
        super().__init__(settings)
        self.calls = 0

    def load(self):
        return None

    def transcribe(self, audio):
        from safehaven_transcriber.engine import Result

        self.calls += 1
        return Result("hello", "en", 0.99, len(audio) / 16000, self.settings.model)


@pytest.fixture()
def client():
    s = Settings(lazy_load=True)
    with TestClient(create_app(s, FakeEngine(s))) as c:
        yield c


def test_choose_language_restricts_to_allow_list():
    # Whisper ranks Urdu first for this Hindi clip. Only hi and en may compete.
    probs = {"ur": 0.55, "hi": 0.40, "en": 0.01, "ar": 0.04}
    lang, p = choose_language(probs, ("hi", "en"))
    assert lang == "hi"
    assert p == pytest.approx(0.40 / 0.41)


def test_choose_language_handles_missing_and_zero():
    assert choose_language({}, ("hi", "en")) == ("hi", 0.0)
    assert choose_language({"en": 0.2}, ("hi", "en", "es"))[0] == "en"


def test_settings_from_env_and_validation():
    s = Settings.from_env({"TRANSCRIBER_MODEL": "medium", "TRANSCRIBER_LANGUAGES": "hi, EN ,es", "TRANSCRIBER_LAZY_LOAD": "true"})
    assert (s.model, s.languages, s.lazy_load, s.host, s.compute_type) == ("medium", ("hi", "en", "es"), True, "127.0.0.1", "int8")
    with pytest.raises(ValueError):
        Settings.from_env({"TRANSCRIBER_LANGUAGES": "hindi"})
    with pytest.raises(ValueError):
        Settings.from_env({"TRANSCRIBER_MAX_CONCURRENCY": "9"})


def test_decode_accepts_wav_and_resamples(tmp_path):
    p = tmp_path / "a.wav"
    p.write_bytes(wav_bytes(2.0, rate=44100))
    audio = decode_audio(str(p), 60)
    assert audio.dtype == np.float32 and abs(len(audio) - 32000) < 400


def test_decode_rejects_garbage_and_too_long(tmp_path):
    p = tmp_path / "x.bin"
    p.write_bytes(b"this is not audio at all" * 50)
    with pytest.raises(AudioError) as e:
        decode_audio(str(p), 60)
    assert e.value.code == "invalid_audio"
    p.write_bytes(wav_bytes(5.0))
    with pytest.raises(AudioError) as e2:
        decode_audio(str(p), 3)
    assert e2.value.code == "audio_too_long"


def test_health(client):
    body = client.get("/health").json()
    assert body["status"] == "ok" and body["languages"] == ["hi", "en"] and body["modelLoaded"] is False


def test_raw_body_and_multipart_both_work(client):
    wav = wav_bytes(1.5)
    raw = client.post("/transcribe", content=wav, headers={"content-type": "audio/wav"})
    assert raw.status_code == 200
    assert raw.json() == {"text": "hello", "language": "en", "languageProbability": 0.99, "durationSeconds": 1.5, "model": "small"}
    multi = client.post("/transcribe", files={"audio": ("a.wav", wav, "audio/wav")})
    assert multi.status_code == 200 and multi.json()["text"] == "hello"


def test_rejections(client):
    assert client.post("/transcribe", content=b"x", headers={"content-type": "text/plain"}).status_code == 415
    assert client.post("/transcribe", content=b"", headers={"content-type": "audio/wav"}).status_code == 400
    r = client.post("/transcribe", content=b"not audio" * 30, headers={"content-type": "audio/ogg"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_audio"
    assert client.post("/transcribe", files={"other": ("a.wav", wav_bytes(1), "audio/wav")}).status_code == 400


def test_size_limit_5mb(client):
    r = client.post("/transcribe", content=b"\0" * (5 * 1024 * 1024 + 1), headers={"content-type": "audio/wav"})
    assert r.status_code == 413 and r.json()["error"]["code"] == "audio_too_large"


def test_duration_limit_60s(client):
    r = client.post("/transcribe", content=wav_bytes(62, rate=8000), headers={"content-type": "audio/wav"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "audio_too_long"
    ok = client.post("/transcribe", content=wav_bytes(60, rate=8000), headers={"content-type": "audio/wav"})
    assert ok.status_code == 200


def test_temp_files_are_deleted(client, tmp_path, monkeypatch):
    import tempfile

    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    client.post("/transcribe", content=wav_bytes(1), headers={"content-type": "audio/wav"})
    client.post("/transcribe", content=b"junk" * 100, headers={"content-type": "audio/wav"})
    assert list(tmp_path.iterdir()) == []


def test_busy_when_all_slots_taken():
    import threading
    import time

    s = Settings(lazy_load=True, max_concurrency=1, queue_wait_seconds=0.2)
    gate = threading.Event()

    class Slow(FakeEngine):
        def transcribe(self, audio):
            gate.wait(5)
            return super().transcribe(audio)

    results: list[int] = []
    with TestClient(create_app(s, Slow(s))) as c:

        def call():
            results.append(c.post("/transcribe", content=wav_bytes(1), headers={"content-type": "audio/wav"}).status_code)

        t1 = threading.Thread(target=call)
        t1.start()
        time.sleep(0.5)
        t2 = threading.Thread(target=call)
        t2.start()
        t2.join(10)
        gate.set()
        t1.join(10)
    assert sorted(results) == [200, 503]