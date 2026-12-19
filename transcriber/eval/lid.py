import sys, time
sys.path.insert(0, "eval")
from bench import HERE, load
from faster_whisper import WhisperModel
clips = sorted((HERE / "audio").glob("*.ogg")) + sorted((HERE / "human").glob("gandhi*"))
for name in ("tiny", "base"):
    m = WhisperModel(name, device="cpu", compute_type="int8")
    m.detect_language(load(clips[0]))
    for p in clips:
        a = load(p); t = time.perf_counter()
        _, _, probs = m.detect_language(a); d = dict(probs)
        print(f"{name:5} {p.name:20} hi={d['hi']:.2f} en={d['en']:.2f} ur={d['ur']:.2f} pick={'hi' if d['hi']>d['en'] else 'en'} {time.perf_counter()-t:.1f}s", flush=True)
