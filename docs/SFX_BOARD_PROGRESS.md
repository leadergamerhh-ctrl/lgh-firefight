# SFX Board — progress

Resume here: paste the "ECLIPSE SLASH + SFX BOARD + CINEMATIC OPEN" prompt again; it continues from the first
unticked milestone. Work happens on the branch **`sfx-cinematic`** (pushing it builds and publishes nothing; merging
into `main` ships it). Target version: **2.1.0** (first release with SFX Board).

## Milestones (Part A)
- [x] M0 · Recon + baseline (this file + docs/CINEMATIC_OPEN_PROGRESS.md)
- [x] M1 · Sound library — full suite 13/13 (vitest 285, Rust incl. real-file library test, Playwright 38, smoke)
- [x] M2 · Suggestion engine — full suite 13/13 (vitest 297; 5,000-sound library test < 250 ms)
- [x] M3 · Panel, preview, decisions — full suite 12/13, then the UI step re-run alone 40/40 (vitest 298); see DEVLOG 40 on two timing-sensitive tests
- [x] M4 · Export  ← STOP POINT A — full suite 13/13 (vitest 308, Playwright 41). Needs Hayden: PREMIERE_IMPORT_CHECK.md step 7
- [x] M5 · SFX Board polish — full suite 13/13 (vitest 313, Playwright 43 + browser edition, Rust, GUI smoke 12 + Callout steps)

## Where things really are (M0 recon, commit 89108b0 = 2.0.22)
- **Tags:** `Project.tags: TagDef[] {id, name, color}`; defaults in `src/edit/model.ts` `DEFAULT_TAGS`: 1 ★ Select,
  2 Funny, 3 Clutch, 4 Fail, 5 Cinematic, 6 Hook, 7 Ending, 8 Maybe. Quick keys `tag1`…`tag8` = the Nth tag in the
  list (`src/ui/commands.ts` `run()` → `toggleTag`). Clips carry `tags: number[]` (tag ids). There is **no
  Emotional tag yet**: SFX Board adds it (id 9, no quick key; tags 9+ have no key in the real keymap).
- **Edits + undo:** `edit(f, label)` in `src/state/store.ts` commits a whole-project snapshot to
  `src/edit/history.ts` (500 steps). Every change (timeline, bin, swipe review) goes through it, so "subscribe to the
  tag change" = watch `useApp` `h.present` and diff clip tags.
- **Project file:** `src/edit/projectfile.ts`, format `lgh-firefight-project` v4 with a migration table. SFX Board
  adds v5 (`sfx` section + Emotional tag). Extensions `.eclipse` / `.firefight`.
- **Analysis on the page:** `MediaRt.safety` (`src/state/analysis.ts`): per 50 ms frame `voice` (talk), `gameSt`
  (game short-term dB), `gameBase`, `hitTimes` (shot-like sounds), plus `Project.segments[key]` (labels incl. FIGHT,
  `reaction` ★). Cue detection reads these; nothing in the classifier changes.
- **Callout words:** `src/state/callout.ts` (transcripts per recording, word times).
- **Playback/mixer:** `src/ui/playback/engine.ts` (two decks, `<audio>` per track through Web Audio gains). Free
  tracks (music/SFX) are not played by the program player yet, so "hear approved sounds" schedules its own
  Web Audio buffers in time with the playhead.
- **Media server:** `src-tauri/src/media/server.rs` (127.0.0.1, token). SFX Board adds a `/sfx/{id}` route that
  serves only files in the sound library index.
- **Jobs:** `src-tauri/src/media/jobs.rs` (per-recording kinds). The library scan runs on its own low-priority
  thread (not a recording job), one at a time, cancellable, paused while video plays.
- **Inspector tabs:** `src/ui/Inspector.tsx` `PanelTabs` (Inspector / Callout via `useCallout.tab`).
- **Settings:** `src/ui/dialogs/Settings.tsx` (left nav: analysis, keys, app, cache, callout, updates).
- **Exporters:** `src/export/xmeml.ts` (Premiere), `edl.ts`, `csv.ts` (markers), Callout `src/callout/export.ts`;
  dialog `src/ui/dialogs/Export.tsx`; golden files `src/export/golden/`.
- **Screens:** `intro | start | editor` + swipe overlay. Cinematic Open will be a new editor workspace.

## Keys (checked against `src/state/keys.ts`)
- `G` Suggest sounds for the selected clip · `Shift+G` next clip that needs a sound decision (both free, global).
- SFX Board panel (only while it has focus): `P` preview, `Alt+P` sound alone, `,` / `.` nudge cue (`Shift` = 10),
  `Enter` approve, `Shift+Backspace` reject, **`Alt+E` replace** (the spec's `Alt+R` is already Callout's
  "put back words", so it moved), `Esc` leaves.
- `Alt+O` Cinematic Open (free).

## Baseline
Full suite on 2.0.22 (branch point 89108b0) before any SFX Board code, `bash scripts/test-all.sh`: **13 passed, 0 failed**.
- vitest 221/221 · Rust 52 lib + 2 pipeline + 6 safety + 7 updater · truth 56/56 · Playwright 37/37 · browser edition 3/3
- Real app WebDriver smoke 12 steps + Callout phase 8 steps · Callout WER mic 2.9 %, party 0.0 % · test recordings byte-identical
