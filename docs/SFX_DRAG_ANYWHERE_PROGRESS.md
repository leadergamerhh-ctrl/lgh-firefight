# SFX Board · Drag Anywhere: progress

Paste the Drag Anywhere prompt again to carry on. Resume from the first unticked milestone.

## Starting point (M0)

- Repo: lgh-firefight, branch `v2.6` from `main` at `8c9bc5b` (2.5.0 in files, shipped as 2.5.27). Working tree clean; nothing
  uncommitted was found.
- Baseline: the full suite (`bash scripts/test-all.sh`) on this exact commit passed 13 of 13 steps on 17 Dec 2026: vitest
  39 files / 485 tests, Playwright 67, browser edition 3, Rust tests, real-app smoke 28 steps, recordings byte-identical.
  Known timing-sensitive: the Callout timing test (DEVLOG). Nothing flaky new.
- Target version at the end: 2.6.0. Not published by this work (the prompt says Hayden's release workflow ships it).
- Real names (the prompt's names → the code's):
  - cue model → `SfxCue` in `src/sfxboard/types.ts`; it is already anchored to the recording (`mediaKey` + `srcF`), and
    `anchor()` in `src/sfxboard/engine/board.ts` maps it through the current edit (first kept clip covering that frame);
    `orphaned()` lists the rest. `approvedPlaced()` feeds the exporters (`src/sfxboard/exportPlan.ts` → `sfxPlan`) and
    playback (`src/sfxboard/hear.ts`).
  - timeline → one canvas: `src/ui/timeline/Timeline.tsx` (pointer handling, `Drag` union), `draw.ts`, `geometry.ts`
    (`rows()` lays out V1 + audio lanes; `snapFrame()` + `points()` = snapping; key `S`, `prefs.snapping`).
  - drag and drop inside the app → `src/ui/dnd.ts`, pointer-based (Tauri's file drop turns HTML5 drag-and-drop off in
    WebView2), drop targets `data-drop`, event `ff-drop`. The `sfx-sound` payload goes there, not into HTML5 dataTransfer.
  - "Hear approved sounds while playing" → `hear.ts`, a small pool of `HTMLAudioElement`s (no AudioBufferSourceNode cache);
    library preview → `src/sfxboard/preview.ts`.
  - Replace browser → `Replace` in `src/ui/sfxboard/SfxPanel.tsx`; library table → `src/ui/sfxboard/LibrarySettings.tsx`.
  - Swipe Picks → `src/sfxboard/swipepicks/*` + `src/sfxboard/engine/picks.ts` (`picksFor`) + `context.ts` / `fit.ts`.
  - exporters → `src/export/{xmeml,edl,csv,soundCueSheet}.ts`, golden files in `src/export/golden`.
  - sequence markers (`p.seq.markers`) stay at their timeline frame through edits (no op moves them).
- Free keys (global map): `Ctrl+G`, `Shift+Enter` free. `Delete` = Lift; with an SFX block selected it removes the sound
  instead (as it already does for Hayden's own audio clips). `,` / `.` are Swipe Picks panel keys; the lane gets its own
  scope. `S` = snapping (exists). `Alt` on a press = razor in the timeline today; on an SFX block it means duplicate.

## Milestones

- [x] M0 · Recon + baseline
- [x] M1 · SFX lane + anchoring (§4.1 + §4.3)
  - Model: optional `anchor` / `seqF` / `soundEndMs` / `placedBy` / `moved` on `SfxCue`, written only when Hayden moves or
    pins a sound. Old files load and save back byte-for-byte (test). `resolveCuePosition()` is the one mapping the lane,
    playback and every exporter share; free sounds keep their timeline frame through any edit (property test, 200 runs).
  - Lane: under V1, only when a kept sound exists (and the toolbar's "SFX lane" is on); rows stack overlaps (max 3);
    collapse to a strip. Blocks: waveform, name, gold hit tick, 🛡, hatched when the file is missing.
  - Click selects (Delete removes the sound, not the clip), double-click plays from 1 s before the hit, right-click:
    Preview · Play from here · Pin to footage / Pin to timeline time · Duplicate · Remove. Each one Ctrl+Z.
  - Exports: CSV / EDL / cue sheet / XML read the new positions; a sound on a gap exports as a timeline row.
  - Full suite 13/13 (vitest 40 files / 506 tests, Playwright 69, browser 3, Rust, real-app smoke).
  - Still to do for §4.3 (goes in with M2): free sounds shift with ripple edits before them (draft rule written).
- Paused after M1 on 17 Dec 2026 for the Premiere Separate Tracks fix (Hayden's newer prompt); resume at M2 after it.
- [ ] M2 · Drag and move (§4.2)
- [ ] M3 · Smart picks for any spot + export (§4.4 + §4.5) — **Stop point A**
- [ ] M4 · Polish + final verification (2.6.0)

Resume here: M2.
