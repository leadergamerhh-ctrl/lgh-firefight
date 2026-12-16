# Cinematic Open — progress

Resume here: paste the combined prompt again; Part B starts after SFX Board's M5 (see docs/SFX_BOARD_PROGRESS.md
for the recon notes, keys and baseline, which both parts share). Branch **`sfx-cinematic`**.

## Milestones (Part B)
- [x] M6 · Shot finder + HUD detector — Rust 66 + fixture shot finder test, vitest 322, Playwright cinematic.spec; full suite 13/13 (one perf frame-gap check hit its 50 ms limit while other work shared the CPU; re-run alone and the whole UI step re-run: 44/44)
- [x] M7 · Music analysis — Rust music test (cache identical, file unchanged), vitest music grid/fixes
- [x] M8 · Assembler + styles — fast-check properties (bars, HUD rule, protected tags, locks, seeds, acts), snapshots per style
- [x] M9 · The tab — Playwright: build, lock, shuffle, swap + undo, music ½×/2×, versions, shot list; main edit unchanged
- [x] M10 · Export  ← STOP POINT B — DONE-NEEDS-HAYDEN-CHECK (Premiere step 8). Preview MP4 render test (length, 60 fps, sources unchanged); XML read back; main export bytes unchanged (unit + e2e). Full suite 13/13: vitest 363, Rust lib 65 + integration, Playwright 45 + web 3, real-app smoke.
- [x] M11 · Story, sound + signature effects  ← STOP POINT C — DONE-NEEDS-HAYDEN-CHECK (Premiere step 9: animated cards with alpha + SFX track). Unit (captions, hook score, intro sounds incl. the no-comedy-on-protected property, XML byte-identical with no approved sound), e2e (story text, voiceover, intro sounds), effect render tests
- [x] M12 · Experimental text-behind-subject — DONE-NEEDS-HAYDEN-CHECK (quality on real footage). Rust: matte brighter on the figure; effect renders right length/size/rate, recording untouched; frame checked by eye. Matte threaded (80.5 s → 42.9 s, identical frames). Save my style added (unit + e2e)
- [x] M13 · Final verification (both parts) — 2.1.0; real-app smoke phase 3 (SFX Board + Cinematic Open in the built app); perf numbers in DEVLOG (SER8 checks in Blockers); README sections. Full suite 13/13: vitest 394, Rust lib 65 + integration 23, ground truth 56, Playwright 47 + web 3, Callout truth, real-app smoke phases 1–3 (12 + 7 + 8 steps), recordings byte-identical
