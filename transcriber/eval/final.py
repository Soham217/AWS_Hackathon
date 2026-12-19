import sys, time, psutil
sys.path.insert(0, ".")
from safehaven_transcriber.config import Settings
from safehaven_transcriber.engine import Engine, decode_audio
p = psutil.Process(); e = Engine(Settings())
t = time.perf_counter(); e.load(); print("load %.1fs rss=%dMB" % (time.perf_counter() - t, p.memory_info().rss / 2**20))
e.transcribe(decode_audio("eval/audio/hi_kajal_short.ogg", 60))
for c in ("hi_kajal_long.ogg", "en_joanna_long.ogg", "en_kajal_long.ogg", "hi_kajal_short.ogg"):
    a = decode_audio("eval/audio/" + c, 60); t = time.perf_counter(); r = e.transcribe(a)
    print("%-20s %.1fs audio  -> %.1fs  %s p=%.2f  | %s" % (c, len(a) / 16000, time.perf_counter() - t, r.language, r.language_probability, r.text[:50]), flush=True)
print("peak=%dMB" % (p.memory_info().peak_wset / 2**20), "battery", )
