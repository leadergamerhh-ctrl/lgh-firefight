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
- [ ] M3 · The hand (deal / replace / re-roll / keep / skip / leave clean, directions, preview, undo, export check) — **Stop point A**
- [ ] M4 · Settings + polish (Swipe Picks settings, Moment chip, Big cards, queue, reduce motion, small screens, touch)
- [ ] M5 · Final verification (full suite, privacy, performance, version, README, Premiere check step)

Resume here: M3 (the hand: `src/ui/sfxboard/swipepicks/*`, deal logic in `src/sfxboard/swipepicks/deal.ts`).
