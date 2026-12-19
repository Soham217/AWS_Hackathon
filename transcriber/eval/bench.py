"""Model comparison. Usage: python eval/bench.py <model> [compute_type]. Prints JSON; one process per model so memory is clean."""
import json
import pathlib
import re
import sys
import time
import unicodedata

import jiwer
import psutil
from faster_whisper import WhisperModel

HERE = pathlib.Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
from safehaven_transcriber.engine import decode_audio  # noqa: E402

ALLOW = ["hi", "en"]


def norm(t: str) -> str:
    t = unicodedata.normalize("NFD", t.lower())
    t = t.replace("\u093c", "")  # drop nukta so ड़/ड compare equal
    t = unicodedata.normalize("NFC", t)
    t = re.sub(r"[\u0964\u0965.,!?;:\"'()\-]", " ", t)  # danda and punctuation
    return " ".join(t.split())


KEYWORDS = {
    "en": {"six": ["six", "6"], "red": ["red"], "jacket": ["jacket"], "blue": ["blue"], "backpack": ["backpack", "back pack"], "boy": ["boy"]},
    "hi": {
        "six": ["छह", "छः", "छे", "6"],
        "red": ["लाल"],
        "jacket": ["जैकेट", "जॅकेट", "जैकिट", "जेकेट"],
        "blue": ["नीला", "नीली", "नीले"],
        "bag": ["बैग", "बेग"],
        "boy": ["लडका", "लडके", "बेटा"],
    },
}


def recall(lang, text):
    n = norm(text)
    kws = KEYWORDS[lang]
    hit = [k for k, alts in kws.items() if any(norm(a) in n for a in alts)]
    return len(hit), len(kws)


def load(path):
    a = decode_audio(str(path), 2000)
    if path.name.startswith("gandhi"):
        a = a[120 * 16000 : 135 * 16000]  # a 15 s window of the 1947 recording
    return a


def main():
    model_name = sys.argv[1]
    compute = sys.argv[2] if len(sys.argv) > 2 else "int8"
    proc = psutil.Process()
    t0 = time.perf_counter()
    model = WhisperModel(model_name, device="cpu", compute_type=compute)
    load_s = time.perf_counter() - t0
    rss_loaded = proc.memory_info().rss / 2**20
    manifest = json.loads((HERE / "manifest.json").read_text(encoding="utf-8"))
    clips = [(HERE / "audio" / m["file"], m["language"], m["reference"], m["source"]) for m in manifest]
    human = sorted((HERE / "human").glob("hi_*.ogg")) + sorted((HERE / "human").glob("gandhi*"))
    clips += [(p, "hi", None, "Wikimedia Commons real human Hindi " + p.name) for p in human]
    list(model.transcribe(load(clips[0][0]), language="hi")[0])  # warm-up, not timed
    out = []
    for path, lang, ref, src in clips:
        audio = load(path)
        dur = len(audio) / 16000
        t = time.perf_counter()
        _, _, all_probs = model.detect_language(audio)  # Whisper's own language probabilities over ~99 languages
        probs = dict(all_probs)
        raw_top = max(probs, key=probs.get)
        chosen = max(ALLOW, key=lambda c: probs.get(c, 0.0))
        segs, _ = model.transcribe(audio, language=chosen, beam_size=5, condition_on_previous_text=False)
        text = " ".join(s.text.strip() for s in segs).strip()
        elapsed = time.perf_counter() - t
        row = {
            "clip": path.name, "src": src, "dur": round(dur, 1), "secs": round(elapsed, 1), "rtf": round(elapsed / dur, 2),
            "raw_top": raw_top, "raw_top_p": round(probs[raw_top], 3), "restricted": chosen,
            "p_hi": round(probs.get("hi", 0), 3), "p_en": round(probs.get("en", 0), 3), "p_ur": round(probs.get("ur", 0), 3),
            "lang_ok": chosen == lang, "text": text,
        }
        if ref:
            row["wer"] = round(jiwer.wer(norm(ref), norm(text)), 3)
            row["kw"] = "%d/%d" % recall(lang, text)
        out.append(row)
    print(json.dumps({"model": model_name, "compute": compute, "load_s": round(load_s, 1), "rss_loaded_mb": round(rss_loaded),
                      "peak_mb": round(proc.memory_info().peak_wset / 2**20), "clips": out}, ensure_ascii=False))


if __name__ == "__main__":
    main()
