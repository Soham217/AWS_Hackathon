"""Generate real Polly speech for the model comparison. Output: eval/audio/*.ogg + eval/manifest.json"""
import json, pathlib, boto3
out = pathlib.Path(__file__).parent / "audio"; out.mkdir(exist_ok=True)
polly = boto3.client("polly", region_name="us-east-1")
HI_KEY = "लाल जैकेट और नीला बैग वाला छह साल का लड़का"
EN_KEY = "a six year old boy in a red jacket with a blue backpack"
HI_LONG = "मेरा बेटा छह साल का है। उसने लाल जैकेट और नीली जीन्स पहनी है। उसके पास नीला बैग है। वह आखिरी बार मुख्य द्वार के पास दिखा था। कृपया उसे जल्दी ढूंढने में मदद करें।"
EN_LONG = "My son is six years old. He is wearing a red jacket and blue jeans. He has a blue backpack. He was last seen near the main gate. Please help us find him quickly."
clips = [
  ("hi_kajal_short", "Kajal", "hi-IN", HI_KEY, "hi"),
  ("hi_kajal_long", "Kajal", "hi-IN", HI_LONG, "hi"),
  ("en_joanna_short", "Joanna", "en-US", EN_KEY, "en"),
  ("en_joanna_long", "Joanna", "en-US", EN_LONG, "en"),
  ("en_kajal_short", "Kajal", "en-IN", EN_KEY, "en"),
  ("en_kajal_long", "Kajal", "en-IN", EN_LONG, "en"),
]
manifest = []
for name, voice, lang, text, code in clips:
    r = polly.synthesize_speech(Text=text, VoiceId=voice, Engine="neural", LanguageCode=lang, OutputFormat="ogg_vorbis")
    (out / f"{name}.ogg").write_bytes(r["AudioStream"].read())
    manifest.append({"file": f"{name}.ogg", "language": code, "reference": text, "source": f"Amazon Polly {voice} {lang}"})
(out.parent / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
print("ok", len(manifest))
