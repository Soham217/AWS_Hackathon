"""End-to-end latency of the service engine (single detection+decode pass). Usage: python eval/latency.py <model> [threads beam ...]"""
import dataclasses
import json
import pathlib
import sys
import time

import psutil

HERE = pathlib.Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
from safehaven_transcriber.config import Settings  # noqa: E402
from safehaven_transcriber.engine import Engine, decode_audio  # noqa: E402

model = sys.argv[1]
combos = [(int(sys.argv[i]), int(sys.argv[i + 1])) for i in range(2, len(sys.argv) - 1, 2)] or [(0, 5)]
clips = ["hi_kajal_long.ogg", "en_joanna_long.ogg", "en_kajal_long.ogg"]
proc = psutil.Process()
for threads, beam in combos:
    s = dataclasses.replace(Settings(), model=model, cpu_threads=threads, beam_size=beam)
    eng = Engine(s)
    t0 = time.perf_counter()
    eng.load()
    load = time.perf_counter() - t0
    eng.transcribe(decode_audio(str(HERE / "audio" / clips[0]), 60))  # warm-up
    rows = []
    for c in clips:
        a = decode_audio(str(HERE / "audio" / c), 60)
        t = time.perf_counter()
        r = eng.transcribe(a)
        rows.append({"clip": c, "dur": round(len(a) / 16000, 1), "secs": round(time.perf_counter() - t, 1), "lang": r.language, "text": r.text[:60]})
    print(json.dumps({"model": model, "threads": threads, "beam": beam, "load_s": round(load, 1), "peak_mb": round(proc.memory_info().peak_wset / 2**20), "rows": rows}, ensure_ascii=False), flush=True)
    del eng
