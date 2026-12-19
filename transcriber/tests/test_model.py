"""Real Whisper model on real Polly speech. Skipped (with the reason) when the model is not cached or Polly is unreachable."""
import dataclasses

import pytest
from fastapi.testclient import TestClient

from conftest import EN_SENTENCE, HI_SENTENCE
from safehaven_transcriber.engine import Engine, decode_audio
from safehaven_transcriber.main import create_app


@pytest.fixture(scope="module")
def client(model_settings):
    with TestClient(create_app(model_settings)) as c:
        yield c


def post_ogg(client, audio: bytes):
    return client.post("/transcribe", content=audio, headers={"content-type": "audio/ogg"})


def test_health_reports_loaded_model(client, model_settings):
    h = client.get("/health").json()
    assert h["modelLoaded"] is True and h["model"] == model_settings.model and h["lidModel"] == model_settings.lid_model


def test_hindi_is_detected_and_key_words_transcribed(client, speech, model_settings):
    r = post_ogg(client, speech(HI_SENTENCE, "Kajal", "hi-IN"))
    assert r.status_code == 200
    body = r.json()
    assert body["language"] == "hi" and body["languageProbability"] > 0.5
    assert 2 < body["durationSeconds"] < 8
    assert body["model"] == model_settings.language_models["hi"]  # Hindi goes to the Hindi fine-tune
    for word in ("लाल", "जैकेट", "नीला", "बैग", "छह", "लड़का"):  # red, jacket, blue, bag, six, boy
        assert word in body["text"]


@pytest.mark.parametrize("voice,language", [("Joanna", "en-US"), ("Kajal", "en-IN")])
def test_english_is_detected_and_key_words_transcribed(client, speech, voice, language):
    body = post_ogg(client, speech(EN_SENTENCE, voice, language)).json()
    assert body["language"] == "en"
    text = body["text"].lower()
    for word in ("red", "jacket", "blue", "backpack"):
        assert word in text
    assert "six" in text or "6" in text


def test_multipart_upload_matches_raw_upload(client, speech):
    audio = speech(EN_SENTENCE, "Joanna", "en-US")
    r = client.post("/transcribe", files={"audio": ("clip.ogg", audio, "audio/ogg")})
    assert r.status_code == 200 and r.json()["language"] == "en"


def _engine_sharing_models(client, **changes):
    """A second Engine with different settings that reuses the already loaded models (loading again can exhaust RAM)."""
    shared = client.app.state.engine
    engine = Engine(dataclasses.replace(shared.settings, **changes))
    engine._models = shared._models
    return engine


def test_allow_list_restricts_the_language(client, speech, tmp_path):
    """Whisper must pick from the allow-list only, never a third language such as Urdu."""
    p = tmp_path / "hi.ogg"
    p.write_bytes(speech(HI_SENTENCE, "Kajal", "hi-IN"))
    audio = decode_audio(str(p), 60)
    # Hindi is not allowed: the answer has to be one of the allowed languages.
    only_en = _engine_sharing_models(client, languages=("en", "es"), language_models={})
    assert only_en.transcribe(audio).language in ("en", "es")
    # Urdu is allowed next to Hindi: Hindi speech must still be labelled Hindi.
    with_urdu = _engine_sharing_models(client, languages=("hi", "en", "ur"))
    assert with_urdu.transcribe(audio).language == "hi"


def test_lazy_load_loads_on_first_request(model_settings, speech):
    lazy = dataclasses.replace(model_settings, lazy_load=True, languages=("en",), lid_model="", language_models={}, model=model_settings.lid_model)
    with TestClient(create_app(lazy)) as c:
        assert c.get("/health").json()["modelLoaded"] is False
        assert post_ogg(c, speech(EN_SENTENCE, "Joanna", "en-US")).status_code == 200
        assert c.get("/health").json()["modelLoaded"] is True