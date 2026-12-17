# SFX Board · Swipe Picks: progress

Paste the Swipe Picks prompt again to carry on. Resume from the first unticked milestone.

## Starting point (M0)

- Repo: lgh-firefight, branch `v2.4`, version in files 2.3.0. 2.4 is unreleased; its work so far was committed before Swipe Picks
  started (`aa90c28`: auto-analyse switch + cache-folder back end; earlier: swipe direction remap, OBS layouts in Settings).
- **Starting state A:** SFX Board is built (library scan + index, auto-tag, cue finder, `suggest()`, guards, taste learning,
  `SfxCue`, panel, preview, Replace browser, XML markers / SFX track / EDL / CSV / cue sheet). Swipe Picks reuses all of it.
- Real names (the prompt's names → the code's):
  - swipe directions → `src/swipe/deck.ts` (`SwipeAct`, `DirMap`, `act()`), gestures → `src/swipe/gestures.ts` (`dragView`, `release`, `exitTo`)
  - SFX engine → `src/sfxboard/engine/{cues,suggest,ideas,board,decide,taste,features}.ts`, actions → `src/sfxboard/actions.ts`
  - panel → `src/ui/sfxboard/SfxPanel.tsx` (Inspector tab "sfx"); keys `G` (sound ideas), `Shift+G` (next funny clip); `R` is Swipe review, `Shift+R` is free
  - categories had no Hype / win: added as a new category (additive)
- Baseline: vitest 36 files / 428 tests pass; typecheck + lint (token lint) clean; Rust safety, paths and auto-analyse tests pass.
  Known flaky: none new (the Callout timing test is recorded in DEVLOG as timing-sensitive).
- Target version at the end: 2.5.0 (next minor after 2.4). Not published.

## Milestones

- [x] M0 · Recon + baseline
- [x] M1 · Foundation: not needed, SFX Board found (state A)
- [x] M2 · Context matcher (intent, palette, fit, why-lines): `src/sfxboard/engine/{palette,context,fit,picks}.ts`, 24 tests (fixture fail / win / Emotional, every intent, properties, 5,000 sounds < 150 ms). New category Hype / win.
- [x] M3 · The hand (deal / replace / re-roll / keep / skip / leave clean, directions, preview, undo, export check) — **Stop point A**: `src/sfxboard/swipepicks/*`, `src/ui/sfxboard/swipepicks/*`; 16 deal + 11 project tests (fast-check), 5 Playwright flows (drag, keyboard-only, protected, export, touch + Reduce motion at 1366×768); real-app smoke walks through Swipe Picks. Full suite green, 13 of 13 steps (real-app smoke included) (`4167f28`).
- [x] M4 · Settings + polish: Settings → SFX Board → Swipe Picks, Moment chip correction, cue switcher, Big cards overlay, rebindable panel keys (scope `swipepicks`), right-click "Pick sounds (swipe)", missing/unreadable file swap-out, thwip + gold ring; 3 more project tests, 3 key tests, 4 more Playwright flows.
- [x] M5 · Final verification: version **2.5.0**; privacy guard on every Swipe Picks flow + sound files hash and time checked in the real-app smoke; timings test (hand ≤ 1 s, cached preview ≤ 150 ms, 60 fps keep, see DEVLOG); Hype + family fixtures; README "Swipe Picks: swipe your sound effects"; PREMIERE_IMPORT_CHECK step 10; full suite + release build.

All milestones done. Version 2.5.0.
