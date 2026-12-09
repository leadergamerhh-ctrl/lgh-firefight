#!/usr/bin/env bash
# Test-only: the offline text-to-speech that voices the Callout speech fixture (Piper, MIT; two public-domain /
# CC-BY voices from rhasspy/piper-voices), SHA-256 checked. Never shipped with Firefight.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
env="$root/build-cache/ttsenv"
voices="$root/build-cache/voices"
if [ ! -x "$env/bin/python" ]; then
  python3 -m venv "$env"
  "$env/bin/pip" install -q piper-tts==1.9.0
fi
mkdir -p "$voices"
base="https://huggingface.co/rhasspy/piper-voices/resolve/main/en"
get() {
  local path="$1" sha="$2" out="$voices/$(basename "$1")"
  if [ -f "$out" ] && [ "$(sha256sum "$out" | cut -d' ' -f1)" = "$sha" ]; then return; fi
  curl -sSfL --retry 3 -o "$out.part" "$base/$path"
  [ "$(sha256sum "$out.part" | cut -d' ' -f1)" = "$sha" ] || { rm -f "$out.part"; echo "$path failed its SHA-256 check" >&2; exit 1; }
  mv -f "$out.part" "$out"
}
get en_US/lessac/medium/en_US-lessac-medium.onnx 5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f
get en_US/lessac/medium/en_US-lessac-medium.onnx.json efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0
get en_GB/alan/medium/en_GB-alan-medium.onnx 149984ff0aedb53d9d5a0051f5ce5d0532bca5237d7a8f16ec624d4d98904dd1
get en_GB/alan/medium/en_GB-alan-medium.onnx.json 7031e69a78c5341023de991664157704abc5c2e1e8068cdf0e91c7338fcfe685
echo "Test voices ready"
