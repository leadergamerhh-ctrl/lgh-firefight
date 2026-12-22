# Firefight (LGH Studios): instructions for Claude Code

Firefight is a Windows desktop rough-cut editor for long FPS recordings. The user docs are in README.md; decisions
and deviations are in DEVLOG.md; measured speeds are in PERFORMANCE.md.

## Hard rules (from the master prompt, §1)
1. Never touch originals. No code path modifies, moves, renames or deletes a recording. The only deletes go
   through `paths::remove_own_*`, inside Firefight's own folders. `src-tauri/tests/safety.rs` audits every file
   mutation; a new one must be reviewed and added there with a reason.
2. Local only. No network requests at runtime (CSP-blocked, fonts bundled, server bound to 127.0.0.1), with one
   exception Hayden approved (DEVLOG 36): the update check, from Rust only (`src-tauri/src/update.rs`), to the public
   installers repo, switchable off in Settings → Updates, sending nothing of his. `src/safety.test.ts` lists every
   `fetch(`; `src-tauri/tests/safety.rs` locks the updater down.
3. Fights are protected. No suggestion, bulk action or Auto rough cut ever cuts a FIGHT. Cutting one by hand takes
   one confirm and is logged. This is property-tested.
4. Hayden decides. Auto is one undo step and tags its decisions AUTO.
5. Honest evidence: "≈ N shot-like sounds", never kills.
   Music Board: detections are "possible elims"; only Hayden's confirmed or hand-placed marks are called elims.
6. No cloud AI, no cost. The only model is the local speech-to-text model for Callout, bundled with the app.
7. Never claim something works until it is implemented and its tests pass. Never delete, skip or weaken a test.
8. Plain English in the UI, with technical detail behind "Show details".
9. Original LGH identity (Night Drop).

## Stack
Tauri 2 (Rust, `src-tauri/`) · React 18 + TypeScript strict + Vite · Zustand v5 · Canvas 2D timeline ·
FFmpeg/FFprobe sidecars.

Zustand selectors must not return new arrays or objects: use a module constant such as `NONE`.

## Commands
- Everything: `bash scripts/test-all.sh` (Linux; run `bash scripts/setup-linux-dev.sh` once first) ·
  `powershell -ExecutionPolicy Bypass -File scripts\test-all.ps1` (Windows)
- Types and lint: `npm run typecheck` · `npm run lint`
- Unit and property tests: `npm test`
- Ground truth: `bash scripts/pipeline-truth.sh && npm run test:truth`
- Callout's real speech engine on the spoken fixture: `node scripts/callout-truth.mjs [--fast]` (word error rate,
  timing, filler recall, speed → `test-results/callout.json`)
- Rust: `cargo test --manifest-path src-tauri/Cargo.toml`. This includes `tests/pipeline.rs` (real FFmpeg) and
  `tests/safety.rs`.
- UI tests: `npm run build:mock && npx playwright test`. These run against the mock backend with media from the real
  pipeline (`bash scripts/make-mock-media.sh`).
- Test recordings: `node scripts/make-fixtures.mjs [--long]`
- Mock-only test hooks: `window.__ffApp`, `window.__ffPlay`, `window.__ffCallout`, `window.__ff` (`speech: true` turns
  the mock speech engine on), `window.__ffDrawMs`

## Git
- Commit messages end with the Co-Authored-By and Claude-Session trailers.
- Never force-push.
- Push with `git -c push.negotiate=true push -u origin main`.
