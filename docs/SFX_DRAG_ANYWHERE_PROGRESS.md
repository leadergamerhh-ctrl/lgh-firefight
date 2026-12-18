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
- [x] M2 · Drag and move (§4.2)
  - **From anywhere to anywhere:** every Swipe Picks card (pending or kept) and every library row ("Add sound here…" /
    Browse library) has a ⠿ grip. Drag it over the timeline: a ghost block (60 %, gold outline), a gold drop line from
    the ruler down with the time and what it snaps to, and the V1 clip under it outlined. After a 300 ms rest it plays
    quietly (−10 dB, 1.5 s; Settings option `dragPreview`). Drop = kept there, one undo step, toast with Undo.
  - A pending card dropped = kept and moved in one undo step; the hand shows "Kept · on the timeline at 0:25.0".
  - **Snapping** (S toggles, Shift while dragging ignores it, 8 px): playhead, clip starts/ends, words and word ends,
    voice starts/stops, game hits, markers, other sounds' hits.
  - **Blocks:** drag the middle to move (Alt = copy), the edges to trim (head keeps the hit put, Ctrl keeps the start
    instead), the top line up/down for the level (3 px = 1 dB, −30…+12, 0.5 dB steps). Cursors and tooltips per zone.
  - **Keyboard:** with a sound selected on the lane `,` `.` nudge a frame, `<` `>` ten frames (rebindable); otherwise
    `,` `.` stay Insert / Overwrite. Shift+Enter in the cards puts the focused card on the playhead.
  - **Guards:** a comedy sound dropped on a protected clip asks one line ("This clip is Cinematic. Add a comedy sound
    anyway?" — Enter adds, Esc cancels) and logs the clip's override; nothing is added before the answer. Repetition
    and density only warn in the toast. Missing file → "relink" toast; past the end → pulled back, and it says so.
  - **Ripple (§4.3 rest):** free sounds now shift with ripple edits before them; lifts, edits after them and moving a
    clip don't carry them (`src/sfxboard/drag/ripple.ts`, applied in `store.edit()`; property test 150 runs).
  - Tests: `src/sfxboard/drag/m2.test.ts` (16), `tests/e2e/sfxdrag.spec.ts` (+3: card drag + Shift+Enter; library drag
    + guard ask; move / Alt copy / nudges / trim / level, each undone).
  - Decisions: Shift (not Alt) skips snapping, because Alt at the press means copy. Cards get a grip so a drag isn't
    confused with the swipe gesture. The library drag source is the in-panel browser (the Settings library table sits
    in a modal dialog over the timeline). The hand counts kept sounds project-wide so a card moved elsewhere stays kept.
- [x] M3 · Smart picks for any spot + export (§4.4 + §4.5) — **Stop point A**
  - **Pins:** Ctrl+G at the playhead, right-click a clip → "Pick sounds for this spot", or drag the ♪ Pin grip from
    the SFX Board header onto the timeline. A gold eclipse-ring pin with a stem and "Picks for 0:12.4" on the lane;
    the panel shows three cards for that moment (clip, words, voice and game around the pin). Same keys and swipes as
    the per-clip hand; Keep puts the attack on the pin; swipe left remembers the sound as turned down for that clip;
    Re-roll and the Moment picker work. Esc or "Remove pin" clears it; nothing is added. Pins are UI state only:
    never saved, never exported (unit test checks the saved project).
  - **On a gap:** "No footage here, so nothing to match against", Big moment / Transition sounds, Moment settable.
    Within 0.25 s of a cut: allowed, with "Near a cut: the sound may spill into the next clip."
  - **Suggest for this spot / Swap sound…** (block menu, and a toast button for 4.5 s after a drop or move): three
    cards for that block's spot, or the library list; keeping one swaps it in place — same id, anchor, hit point and
    trims; Hayden's gain is kept if he changed it, otherwise the new sound's suggested level. One undo step.
    Library picks for a spot ask first for comedy on a protected clip (logged override), like a drop.
  - **Hearing:** playback starts each sound at its block (lead = hit − file start, head and tail trims, gain);
    `playWindow` test: start within ±1 frame.
  - **Export:** markers, SFX track clips (with `<in>`/`<out>` from head and tail trims, and gain), EDL comments,
    markers CSV and cue sheet all read `resolveCuePosition`. The cue sheet gains "Placed by"
    (Suggested/Swipe/Dragged/Library) only when a sound was dragged, moved, swiped or picked from the library.
    Goldens: no sounds and kept-never-moved are unchanged (existing goldens pass byte for byte); new
    `drag-track.xml`, `drag.edl`, `drag-markers.csv`, `drag_sound_cues.csv`, `drag_sound_cues.md`.
  - Tests: `spotMode.test.ts` (8: "oh no" → fail sounds, "let's go" → hype, protected → no comedy, gap, near cut,
    attack on pin + pins not saved, swap keeps gain/timing, skipped), `dragExport.test.ts` (3), e2e +3 (pin + keep
    + undo and Esc; Suggest + Swap + ♪ pin drag; Swap sound… library + Browse/Close).
  - Added to PREMIERE_IMPORT_CHECK.md: "2.6 Drag Anywhere: the 3-minute check".
- [x] M4 · Polish + final verification (2.6.0)
  - Settings → SFX Board → **Drag Anywhere**: SFX lane shown, quiet drag preview, snap to words / talking / game hits,
    "Moment here looks like…" note (all on by default; searchable in Settings).
  - **"Moment here looks like Hype · Suggest for this spot?"** in the move toast when a kept sound lands on a
    different kind of moment and its category doesn't fit there (`momentNote`, unit-tested; the toast's
    "Suggest for this spot" button is right there).
  - Spot cards take keyboard focus on open (1/2/3, arrows, Esc at once) and give it back to the timeline on close.
  - Checks: 1366×768 + Reduce motion e2e (settings saved, a block moves with one undo, the spot cards fit, no ping),
    privacy (every new e2e flow asserts zero off-machine requests), timings on a 2-hour / 200-sound edit (see
    PERFORMANCE.md), real-app smoke extended with drag → pin → keep → nudge → export.
  - Version bumped once to **2.6.0** (also covers Premiere Separate Tracks). README: "Drag Anywhere: put sounds exactly
    where you want" and the new keys in the keyboard map.
  - Not done: dragging a block onto the panel to remove it (Delete or right-click → Remove the sound do it; this was
    optional in the prompt's file list, not an acceptance item).

All milestones done. Needs Hayden: the 3-minute Premiere check (PREMIERE_IMPORT_CHECK.md, "2.6 Drag Anywhere").

## Final full suite (2.6.0, with the cache folder and the 8+4-track run)

13/13 passed: tsc, eslint, vitest 46 files / 556 tests, Rust (106 test binaries' results all ok, incl. safety audit),
real pipeline, Callout ground truth, ground truth 56, mock build, Playwright 80, browser edition 3, real-app smoke
(phase 1: 13 steps, Callout: 8 steps, SFX Board + Cinematic Open: 10 steps, including a real pointer drag of a kept
sound onto the timeline, a Ctrl+G pin kept and nudged, and an XML with 2 SFX markers), recordings byte-identical.
