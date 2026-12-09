"""Text-to-speech for the Callout test recording on Linux / CI (Windows uses scripts/tts-windows.ps1 instead).

    python scripts/tts-piper.py <list.json> <out-dir>

list.json: [{"id": "w0001", "text": "okay", "voice": 0}, ...]. Writes <out-dir>/<id>.wav (16-bit mono) for every
entry, one word each, so the fixture generator knows exactly where every word starts and ends. Voices come from
FIREFIGHT_PIPER_VOICES (a folder holding en_US-lessac-medium.onnx and en_GB-alan-medium.onnx, see
scripts/setup-linux-dev.sh). Needs the piper-tts package (pinned there).
"""
import json
import os
import sys
import wave

from piper_tts import PiperVoice, SynthesisConfig  # type: ignore

VOICES = ["en_US-lessac-medium.onnx", "en_GB-alan-medium.onnx"]


def main() -> None:
    items = json.load(open(sys.argv[1], encoding="utf-8"))
    out = sys.argv[2]
    os.makedirs(out, exist_ok=True)
    folder = os.environ.get("FIREFIGHT_PIPER_VOICES", os.path.join(os.path.dirname(__file__), "..", "build-cache", "voices"))
    voices = [PiperVoice.load(os.path.join(folder, v)) for v in VOICES]
    # Fixed noise settings so the same words come out the same way every run.
    cfg = SynthesisConfig(noise_scale=0.0, noise_w_scale=0.0)
    for it in items:
        v = voices[it.get("voice", 0) % len(voices)]
        with wave.open(os.path.join(out, f"{it['id']}.wav"), "wb") as w:
            first = True
            for chunk in v.synthesize(it["text"], syn_config=cfg):
                if first:
                    w.setnchannels(1)
                    w.setsampwidth(2)
                    w.setframerate(chunk.sample_rate)
                    first = False
                w.writeframes(chunk.audio_int16_bytes)


if __name__ == "__main__":
    main()
