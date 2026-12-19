"""Hindi-only fine-tuned CTranslate2 models, language forced to hi. Usage: python eval/bench_hi.py <hf-repo-id>"""
import json
import sys
import time

import psutil
from faster_whisper import WhisperModel

sys.path.insert(0, "eval")
from bench import HERE, load, norm, recall  # noqa: E402  (bench.main() is guarded below)

import jiwer  # noqa: E402

model_id = sys.argv[1]
proc = psutil.Process()
t0 = time.perf_counter()
model = WhisperModel(model_id, device="cpu", compute_type="int8")
load_s = time.perf_counter() - t0
manifest = json.loads((HERE / "manifest.json").read_text(encoding="utf-8"))
clips = [(HERE / "audio" / m["file"], m["reference"]) for m in manifest if m["language"] == "hi"]
clips += [(p, None) for p in sorted((HERE / "human").glob("gandhi*"))]
list(model.transcribe(load(clips[0][0]), language="hi", beam_size=1)[0])
rows = []
for path, ref in clips:
    audio = load(path)
    t = time.perf_counter()
    segs, _ = model.transcribe(audio, language="hi", beam_size=1, vad_filter=True, condition_on_previous_text=False)
    text = " ".join(s.text.strip() for s in segs).strip()
    row = {"clip": path.name, "secs": round(time.perf_counter() - t, 1), "text": text}
    if ref:
        row["wer"] = round(jiwer.wer(norm(ref), norm(text)), 3)
        row["kw"] = "%d/%d" % recall("hi", text)
    rows.append(row)
print(json.dumps({"model": model_id, "load_s": round(load_s, 1), "peak_mb": round(proc.memory_info().peak_wset / 2**20), "clips": rows}, ensure_ascii=False))
