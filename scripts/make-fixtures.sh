#!/usr/bin/env bash
# Generates the synthetic test recordings into fixtures/media. Add --long for the 60-minute one.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/make-fixtures.mjs --out fixtures/media "$@"
# Callout's speech fixture (voiced by the test-only Piper TTS: bash scripts/setup-tts.sh once).
node scripts/make-speech-fixture.mjs --out fixtures/media
