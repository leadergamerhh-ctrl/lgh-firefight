# Eclipse Slash polish pass: progress

Branch `polish-2.7` (from v2.6, which is live as 2.6.30). Spec: the UI Polish Pass prompt. Nothing here is published.

- [x] M0 Recon: tokens in `src/theme/tokens.css` + `tokens.ts`, shared components in `src/theme/components.css`, Reduce motion today is one on/off (`prefs.reduceMotion` → `data-motion`), copy deck skeleton in `docs/COPY_DECK.md`
- [x] M1 Motion system: tokens (instant/fast/base/slow/hero, ease-out/in/snap/in-out/linear, stagger, loop speeds) in `tokens.css`; button squeeze + spring-back + primary light sweep, toggle pop, input ring, tab underline grow, menu/dialog/toast entrances, toast time-left hairline that pauses on hover (store timers pause too), slider thumb grow, `.skeleton` shimmer, gold leading edge on progress bars; Motion Full / Reduced / Off (Settings → Look & sound; the old Reduce motion switch stays in step with it; Off stops decoration but busy spinners keep turning); the existing "play the intro" switch is the startup-animation setting. All 46 hard-coded timings in the stylesheets now use tokens, except the intro choreography (rebuilt in M4).
  - Not done in M1 (honest list): tab underline *slides* between tabs (it grows in place instead, CSS only); slider value bubble; dialog and menu *closing* animation (they unmount at once); list stagger classes exist (`.stagger-in`) but no list uses them yet (M3).
- [x] M2 Text pass (Stop point A)
- [ ] M3 Screen motion + visual finish
- [ ] M4 Signature moments
- [ ] M5 Verify, version bump, report

M2 done: errors are plain with Details + Copy details; bare confirmations reworded; copy deck lists every change. Not done: the 762-string inventory table still shows "New = —" for strings that did not change (they were already plain). Checks: tsc, lint, vitest 561, Playwright 81 (one timing flake re-ran green).
