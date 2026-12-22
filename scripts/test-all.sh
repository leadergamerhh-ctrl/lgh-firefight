#!/usr/bin/env bash
# Runs every Firefight test and prints a plain-English summary. Linux/CI: bash scripts/setup-linux-dev.sh once first.
#   bash scripts/test-all.sh           everything (generates the test recordings and mock media if missing)
#   bash scripts/test-all.sh --quick   skips the slow Rust pipeline test and the UI tests
# The test recordings are SHA-256 hashed before and after the whole run: if any byte changed, the run fails.
set -uo pipefail
cd "$(dirname "$0")/.."
QUICK=0
[ "${1:-}" = "--quick" ] && QUICK=1
pass=(); fail=()
step() {
  local name="$1"; shift
  echo; echo "━━ $name"
  local t0=$SECONDS
  if "$@"; then pass+=("$name ($((SECONDS - t0)) s)"); else fail+=("$name"); fi
}

[ -f fixtures/media/ff-h264-4trk.mp4 ] || bash scripts/make-fixtures.sh
[ -f fixtures/media/ff-callout.mp4 ] || node scripts/make-speech-fixture.mjs --out fixtures/media
hash_media() { ( cd fixtures/media && find . -maxdepth 1 \( -name '*.mp4' -o -name '*.mkv' \) -print0 | sort -z | xargs -0 sha256sum ); }
before=$(hash_media)

step "Types (tsc)" npm run --silent typecheck
step "Lint (eslint)" npm run --silent lint
step "Unit + property tests (vitest)" npx vitest run
if [ $QUICK = 1 ]; then
  step "Rust tests (no pipeline)" cargo test --manifest-path src-tauri/Cargo.toml --lib --test safety
else
  step "Rust tests (incl. real FFmpeg pipeline + safety audit)" cargo test --manifest-path src-tauri/Cargo.toml
  step "Real pipeline on the fixtures" bash scripts/pipeline-truth.sh
  step "Callout: real transcription vs ground truth (WER, word times, fight)" node scripts/callout-truth.mjs
  step "Ground truth, Auto rough cut, XML round trip" npm run --silent test:truth
  [ -f fixtures/mock-public/mock-media/index.json ] || bash scripts/make-mock-media.sh
  step "Mock build for UI tests" npm run --silent build:mock
  step "UI tests (Playwright, Chromium)" npx playwright test --reporter=line
  step "Browser edition build" npm run --silent build:web
  step "Browser edition on the fixture recordings (Playwright, real decoding)" npx playwright test -c playwright.web.config.ts --reporter=line
  if [ -x src-tauri/target/release/lgh-firefight ] && command -v tauri-driver >/dev/null && command -v xvfb-run >/dev/null; then
    step "Real app smoke (built release, WebDriver)" xvfb-run -a node scripts/gui-smoke.mjs
    step "Real app: Music Board" xvfb-run -a node scripts/gui-smoke-music.mjs
  else
    echo; echo "━━ Real app smoke skipped: needs a release build (npx tauri build --no-bundle), tauri-driver and xvfb-run"
  fi
fi

after=$(hash_media)
echo; echo "━━ Test recordings unchanged"
if [ "$before" = "$after" ]; then pass+=("Test recordings byte-identical (SHA-256, $(echo "$before" | wc -l) files)"); else fail+=("Test recordings CHANGED"); diff <(echo "$before") <(echo "$after"); fi

echo; echo "════════ Summary"
for p in "${pass[@]}"; do echo "  ✔ $p"; done
for f in "${fail[@]}"; do echo "  ✘ $f"; done
echo "  ${#pass[@]} passed, ${#fail[@]} failed"
[ ${#fail[@]} = 0 ]
