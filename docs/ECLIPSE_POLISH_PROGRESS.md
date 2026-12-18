# Eclipse Slash polish pass: progress

Branch `polish-2.7` (from v2.6, which is live as 2.6.30). Spec: the UI Polish Pass prompt. Nothing here is published.

- [x] M0 Recon: tokens in `src/theme/tokens.css` + `tokens.ts`, shared components in `src/theme/components.css`, Reduce motion today is one on/off (`prefs.reduceMotion` → `data-motion`), copy deck skeleton in `docs/COPY_DECK.md`
- [x] M1 Motion system: tokens (instant/fast/base/slow/hero, ease-out/in/snap/in-out/linear, stagger, loop speeds) in `tokens.css`; button squeeze + spring-back + primary light sweep, toggle pop, input ring, tab underline grow, menu/dialog/toast entrances, toast time-left hairline that pauses on hover (store timers pause too), slider thumb grow, `.skeleton` shimmer, gold leading edge on progress bars; Motion Full / Reduced / Off (Settings → Look & sound; the old Reduce motion switch stays in step with it; Off stops decoration but busy spinners keep turning); the existing "play the intro" switch is the startup-animation setting. All 46 hard-coded timings in the stylesheets now use tokens, except the intro choreography (rebuilt in M4).
  - Not done in M1 (honest list): tab underline *slides* between tabs (it grows in place instead, CSS only); slider value bubble; dialog and menu *closing* animation (they unmount at once); list stagger classes exist (`.stagger-in`) but no list uses them yet (M3).
- [x] M2 Text pass (Stop point A)
- [x] M3 Screen motion + visual finish
- [x] M4 Signature moments
- [x] M5 Verify, version bump, report

M2 done: errors are plain with Details + Copy details; bare confirmations reworded; copy deck lists every change. Not done: the 762-string inventory table still shows "New = —" for strings that did not change (they were already plain). Checks: tsc, lint, vitest 561, Playwright 81 (one timing flake re-ran green).

M3 done (small): start/editor/swipe screens fade in; the start card rises; swipe cards settle with a spring; the playhead gets a soft glow. Already there before M3 and left as is: timeline slice spark, clip pulse, ripple and SFX ping, swipe card bounce/exit. Not done: lists do not use `.stagger-in` yet; no sliding tab underline; no closing animation for menus and dialogs; no playhead pulse while scrubbing. Checks: tsc, lint, vitest 561, Playwright 81.

M4 done: export-finished corona pulse; gold sweep across the timeline when a scan finishes; faint start-screen ring with one bright arc (60 s a turn); logo ring flares after 2 s of hover; clicking the version in Settings → Updates five times shows "Cut clean. — LGH Studios". All skipped when Motion is Reduced or Off. The start-up eclipse + slash intro already met the spec (1.2 s, skippable, once per launch, has its own on/off switch), so it was left as is. Not done: the sweep is tied to scan-complete only, not to a rough cut being applied; the hover flare and sweep were not looked at on screen.

M5 done: version 2.7.0 (package.json, lock files, Cargo, tauri.conf, ci.yml, packaging test). Full suite: tsc, lint, vitest 562, cargo (all pass), Playwright 81, real-app smoke on a release build (all steps pass, version 2.7.0). Checked in code and tests only; the animations were not looked at on a real screen, and nothing was checked in Premiere.

Finish pass: the first 8 rows of every list rise in one after another; the gold ruler sweep also fires when Auto rough cut is applied. Still not done (on purpose): sliding tab underline, menu/dialog closing animation (they would keep a stale dialog on screen and risk focus bugs), scrub pulse on the playhead. Checks: tsc, lint, vitest 562, Playwright 81.
