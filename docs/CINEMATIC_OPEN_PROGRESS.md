# Cinematic Open — progress

Resume here: paste the combined prompt again; Part B starts after SFX Board's M5 (see docs/SFX_BOARD_PROGRESS.md
for the recon notes, keys and baseline, which both parts share). Branch **`sfx-cinematic`**.

## Milestones (Part B)
- [x] M6 · Shot finder + HUD detector — Rust 66 + fixture shot finder test, vitest 322, Playwright cinematic.spec; full suite 13/13 (one perf frame-gap check hit its 50 ms limit while other work shared the CPU; re-run alone and the whole UI step re-run: 44/44)
- [x] M7 · Music analysis — Rust music test (cache identical, file unchanged), vitest music grid/fixes
- [x] M8 · Assembler + styles — fast-check properties (bars, HUD rule, protected tags, locks, seeds, acts), snapshots per style
- [x] M9 · The tab — Playwright: build, lock, shuffle, swap + undo, music ½×/2×, versions, shot list; main edit unchanged
- [x] M10 · Export  ← STOP POINT B — DONE-NEEDS-HAYDEN-CHECK (Premiere step 8). Preview MP4 render test (length, 60 fps, sources unchanged); XML read back; main export bytes unchanged (unit + e2e). Full suite 13/13: vitest 363, Rust lib 65 + integration, Playwright 45 + web 3, real-app smoke.
- [ ] M11 · Story, sound + signature effects  ← STOP POINT C
- [ ] M12 · Experimental text-behind-subject
- [ ] M13 · Final verification (both parts)
