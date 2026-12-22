# ECLIPSE SLASH: MUSIC BOARD (swipe for music that fits the clip and hits on your eliminations)

**Recommended model: Opus 5.5. Effort: high.** (New music library, mood matching, a beat-sync engine, an elimination finder, a new swipe hand, a new track and two export paths. The sync maths and the "never claim a kill" rule need careful reasoning. If your weekly limit runs low, switch to **Sonnet 5.5 on high effort after Stop point A** (end of M3); the later milestones reuse patterns that already exist.)

> **Upgrade prompt for Claude Code.** Paste this whole file into Claude Code inside the Eclipse Slash repo (`lgh-firefight`, Tauri 2 + React + Rust). It was written against **2.7.33** (commit `59e5584`: track menu fix). It works whether or not the "Move the SFX track anywhere" upgrade (`sfxLaneAt`, target 2.8) has been run. Read `CLAUDE.md` first and follow every hard rule in it. Work milestone by milestone (§10) without asking between them, until every acceptance criterion in §9 is met, Hayden stops you, or you hit a genuine blocker (§11).
>
> **Budget note for Hayden:** every milestone ends with a commit and a tick in `docs/MUSIC_BOARD_PROGRESS.md`, so you can stop at any time and paste this file again to carry on. **Stop point A** = after M3 (you can swipe songs that fit and they land on your kills). **Stop point B** = after M5 (Premiere export done).

---

## 0. Mission (what Hayden asked for, in his words)

> "I want a music one too that works very similar to the sound effects board, where I can swipe left and swipe right, the same thing. But also, I want to make sure that the music syncs with the eliminations, with the kills that I get. But the music has to match the clip."

So, for the selected clip (or a run of clips):

1. **Three song cards**, each a track from Hayden's **own local music folders**, already **lined up** with that clip, with one honest line saying why it fits and how it lines up.
2. **Swipe right = keep** (the only way music is ever approved). **Swipe left = throw it away and deal a new one into that same slot.** **Re-roll = replace every card that isn't kept.** Same feel, same directions, same keys pattern as SFX Board · Swipe Picks.
3. **It must match the clip**: a hype drop never lands on an emotional moment; a chill lo-fi bed never gets dealt on a 4-elim fight; a funny fail gets something that sounds funny or deflated, not a victory anthem.
4. **It must sync to his eliminations**: the song's beat, hits and **drop** land on the moments he gets eliminations, at frame accuracy, without ever moving or cutting his footage. The music moves to fit the kills, never the other way round.

Feature name in the UI: **Music Board** (panel header "MUSIC BOARD · SWIPE PICKS"). The sync engine is called **Elim Sync** in the UI. Internal code name: `musicboard`.

---

## 1. Start here (recon before any code)

1. **Resume first.** If `docs/MUSIC_BOARD_PROGRESS.md` exists, read it and continue from the first unticked milestone.
2. **Protect work in progress.** `git status`, `git log -5`. Uncommitted changes are Hayden's: never stash, reset, checkout over or delete them. Run the test suite: if green, commit them as `wip: as found` and continue; if red, stop and tell Hayden which tests fail (genuine blocker). Note the version in `package.json` / `tauri.conf.json`.
3. **Find the real code** (use `rg`, don't print whole folders). These are leads from reading 2.7.33; verify each one:
   - **Swipe Picks (SFX):** `src/sfxboard/swipepicks/{session.ts, deal.ts, directions.ts, commands.ts, strip.ts, spotMode.ts}`, `src/ui/sfxboard/{SfxPanel.tsx, SwipeSfxTray.tsx, swipepicks/*}`. The hand lives in the project (`sfx.picks[clipId].hand`) so every swipe is one undo step, and `serialise()` strips the hand. `soundDirs()` maps the clip swipe directions to card actions.
   - **Clip swipe review:** `src/swipe/{deck.ts, gestures.ts, trackpad.ts, gamepad.ts, Card.tsx, sfx.ts}` (`DIRS`, `DirMap`, `SwipeAct`).
   - **SFX engine to copy the *shape* of (not the data):** `src/sfxboard/engine/{context.ts, fit.ts, palette.ts, picks.ts, taste.ts, features.ts}`, `src/sfxboard/library/{autoTag.ts, synonyms.ts}`, Rust `src-tauri/src/sfxboard/{scan.rs, cmd.rs}`.
   - **Music analysis that already exists:** Rust `src-tauri/src/cinematic/music.rs` (`decode`, `analyse_file`, `analyse` → `MusicAnalysis {bpm, confidence, beats_ms, downbeat_idx, bars_idx, phrases_idx, drop_ms, energy_per_beat, peaks}`, `list_folder`, `click_track`) and TS `src/cinematic/{music.ts (gridOf, foldBpm, MusicFix: tap tempo, ½×/2×, downbeat, drop, offset), musicStore.ts}`. **Reuse this analyser and the fix model. Do not write a second beat tracker.** Extend it (§4.2) with a version bump so cached analyses re-run.
   - **Game audio evidence:** `src/analysis/measure.ts` (`detectHits` → `hitTimes`, shot-like sound times per track), `src/analysis/lanes.ts`, `src/analysis/activity.ts`, `src/analysis/classify.ts` (FIGHT / TALK / QUIET… segments, `reaction`, `hits`, `booms`, `intensity`), `src/core/types.ts` (`Segment`, `Role` already includes `"music"`).
   - **Tracks:** `src/edit/model.ts` (`TimelineTrack` kind `"free"`, `AudioClip`, `AudioFile`, `syncLock`), `src/tracks/{ops.ts, importAudio.ts, freeClips.ts, syncLock.ts, apply.ts}`, `FREE_TRACK_COLOURS.music` in `src/theme/palette.ts`, and `sfxLaneAt` if the Track Move upgrade is in.
   - **Export:** `src/export/xmeml.ts` (`Audio Levels` written only when ≠ 0 dB; fades go as clip markers because "Premiere's import of keyframed levels from XML isn't reliable enough"), `src/export/septracks/*` (Separate tracks, WAV mode), `src/export/{csv.ts, edl.ts, soundCueSheet.ts}`, golden files in `src/export/golden/`.
   - **Callout words** (`src/callout/*`), the shared undo history, `src/state/keys.ts` (shortcut map with conflict check), Settings (`src/settings/*`, `src/ui/settings/*`, backup), theme tokens and the token lint (`scripts/check-tokens.mjs`), the Motion setting (Full / Reduced / Off) and UI sounds.
   - **Cinematic Open** music (`activeOf(p)?.music`): the intro has its own song. Music Board never places music inside the intro's range and never changes its song.
4. Where this prompt names something differently from the code, **use the code** and write the mapping in `DEVLOG.md`. The repo is the truth; this prompt is the intent.
5. Run the full suite once and record the baseline in the progress file (known flaky tests, such as the Callout timing test, are recorded as flaky, never weakened or skipped).

---

## 2. Hard rules

1. **Preserve everything.** Every existing feature, shortcut, setting, export and test keeps working. SFX Board, Swipe Picks, Spot mode, Drag Anywhere, clip swipe review, tracks, Separate tracks, Cinematic Open and Callout behave exactly as before. Projects open unchanged; schema changes only **add optional fields**. With no kept music, **every export is byte-identical** to before (golden tests prove it).
2. **Hayden decides.** A keep (swipe right, the Keep key or button) is the **only** way a song gets onto the timeline. No auto-accept, no "keep all", no timer, nothing from Auto rough cut, no approval on re-roll. Dealt cards are Pending and never reach a track, a marker or an export.
3. **Never claim a kill the app hasn't been told about.** `CLAUDE.md` rule 5 ("Honest evidence: ≈ N shot-like sounds, never kills") stays. The app *finds* **Possible elims** (with a confidence and the evidence it used); only Hayden turns one into an **Elim** (confirm, or mark it himself). UI text says "possible elim" for anything unconfirmed, and why-lines only say "your elim" for confirmed ones. Add this one clarifying line under rule 5 in `CLAUDE.md`: *"Music Board: detections are 'possible elims'; only Hayden's confirmed or hand-placed marks are called elims."* Property-test it (§8).
4. **Never touch his footage edit.** Elim Sync moves, trims and splices **only the music**. It never moves, trims, ripples or speeds up a video clip, and never changes the recording's audio tracks.
5. **Protect emotional clips.** On clips tagged **Emotional**, **Cinematic** or anything on the protected list: no comedy or hype moods are dealt, no drop is placed, and sync is "Soft" (phrases only) unless Hayden overrides that clip (🛡 shown, logged, undoable). Calm, cinematic or sad music is still allowed, or nothing. Comedy never undercuts emotion.
6. **Must fit or stay empty.** A card is only dealt if its **mood fit** passes the threshold (§4.3). If fewer than 3 songs pass, show fewer cards and an honest line. Never pad the hand.
7. **His files, read-only. Local only.** Songs come only from music folders Hayden chose. Songs and footage are read, never copied, converted, renamed, moved or deleted. The only new files are in Eclipse Slash's own folders (analysis cache, optional rendered music WAV in the export folder, which is written like the existing Separate tracks WAVs). No network requests (CSP unchanged), no telemetry, nothing uploaded. No song ID / Content ID lookups online.
8. **$0, no AI.** All matching and syncing is deterministic, explainable scoring on the PC. If an AI step is ever proposed later: show exactly what is sent and its cost, get Hayden's click for every run, stay under his $25/month cap. For now write AI ideas in the final report only.
9. **Honest evidence.** Why-lines name measured things ("drop lands on your 3rd elim at 1:42.6", "128 BPM, high energy", "4 of 4 elims on a hit"). Never "this goes hard", never an invented kill, word or timestamp.
10. **Look:** existing Eclipse tokens only (black panels, graphite, Corona Gold `--gold` as the single accent, `FREE_TRACK_COLOURS.music` for the music lane). No hard-coded colours (token lint stays green). Reuse the Swipe Picks card and animation tokens; Motion setting respected everywhere.
11. **Never claim something works until it's implemented and tested.** Never delete, skip or weaken a test.
12. **Don't publish a release.** Bump the version once at the end to the next minor after what you found (e.g. 2.8.0 → 2.9.0, or 2.7.x → 2.8.0) and write it in the progress file. Hayden ships it himself.

## 3. Work efficiently (Hayden's usage is limited)

`rg` to find code; don't print big files. While working, run only the tests you touched plus `npm run typecheck`; full suite at the end of each milestone. Playwright screenshots (mock build, 1920×1080) only of: the music hand, a card mid-swipe, the elim review strip, the sync detail view, a protected clip, Settings → Music Board. Short `DEVLOG.md` entries (what, why, risk). One commit per milestone (`musicboard: M2 elim finder`) with the trailers from `CLAUDE.md`, and a "resume here" line in the progress file.

---

## 4. Feature spec (10 parts each)

### 4.1 Music library

1. **Objective.** Know every song in Hayden's music folders well enough to match mood and sync to beats.
2. **UX.** Settings → **Music Board** → Music library: `Add folder…` (any number, include-subfolders toggle), per-folder **licence** (Safe for YouTube · Needs credit · Unknown, default Unknown), status ("86 songs · 71 analysed · scanning…"), Rescan, Remove folder (list only, files untouched). Library table: name, length, BPM, energy line, mood chips, licence badge, drop (yes/no + time), ★ favourite, 🚫 never suggest, click to preview. Editable per song: moods, BPM fix (tap tempo, ½× / 2×), downbeat, drop (reusing the Cinematic Open `MusicFix` controls and component if it can be reused, not copied), "Has vocals" toggle, credit line.
3. **Technical.** Scan in the existing Rust job queue at lowest priority (`.wav .mp3 .ogg .flac .m4a .aiff`), cancellable, resumable, incremental by path + size + mtime, content hash like SFX Board. Index `music-library.json` in the app data folder (separate from `sound-library.json`). Per song run the existing `cinematic::music::analyse_file` once (cached by content hash) plus the additions in §4.2. Auto-tag moods from folder and file names through a synonym table (`src/musicboard/library/synonyms.ts`, same style as the SFX one) into: **Hype**, **Aggressive**, **Epic**, **Tense**, **Dark**, **Funny/Quirky**, **Chill**, **Sad/Emotional**, **Victory**, **Cinematic/Ambient**, **Uncategorised**; then refine with measured features (BPM, mean energy, energy range, brightness) using a small, documented rule table (e.g. ≥ 140 BPM and high energy ⇒ add Hype; ≤ 90 BPM and low energy ⇒ add Chill). Hayden's edits are never overwritten by a rescan.
4. **UI.** Existing Settings layout and table components; licence badge uses existing chip styles (Unknown = muted, with tooltip "Check this song is OK for YouTube before you upload").
5. **Files.** `src-tauri/src/musicboard/{mod.rs, scan.rs, cmd.rs}` (calls `cinematic::music`), `src/musicboard/library/{autoTag.ts, synonyms.ts, store.ts}`, `src/ui/musicboard/MusicLibrarySettings.tsx`.
6. **Dependencies.** Bundled FFmpeg only. No new crates or packages unless truly unavoidable (write why; MIT/Apache only).
7. **Errors.** Drive offline → songs Offline (never dealt), "Your music folder is offline (E:\…)". Unreadable file → listed with reason, skipped. Low beat confidence (< 0.4, `UNSURE`) → song still usable for mood, card says "Beat unsure: tap the tempo in the library to sync it", and it's only dealt in Soft sync. 2,000+ songs → responsive, progress, cancel.
8. **Tests.** Generated fixture songs (§8.1) give known BPM / drop within tolerance; autoTag table tests (30+ names); edits survive rescan; offline handling.
9. **Acceptance.** Hayden points it at a folder and sees songs with BPM, mood, drop and licence; nothing in the folder changes.
10. **Preserve.** Cinematic Open's song picker and analysis cache keep working; a song analysed by either is reused by the other (same cache key, version bump handled).

### 4.2 Hit points in a song (extend the existing analyser)

1. **Objective.** Know *where* in a song the moments are that can land on a kill.
2. **UX.** In the library preview, the waveform shows bars (thin ticks), phrases (taller ticks), **hits** (gold dots) and the **drop** (gold diamond).
3. **Technical.** Extend `MusicAnalysis` (bump `version`) with: `hitsMs: {ms, strength 0–1, kind: 'downbeat'|'accent'|'drop'|'stop'}[]` from onset strength (spectral flux) peaks that sit on or within 30 ms of the beat grid, ranked by strength; `stopsMs` (sudden near-silence after loud, a "cut-out" that works for a fail); `brightness` and `energyRange` for mood. Keep `analyse()` pure and unit-tested on synthetic signals. TS side: `src/musicboard/engine/hits.ts` builds a **hit map** from the analysis + Hayden's `MusicFix` (so his tap-tempo or dragged drop wins).
4. **UI.** Reuse the existing waveform renderer.
5. **Files.** `src-tauri/src/cinematic/music.rs` (additive), `src/cinematic/music.ts` (types only), `src/musicboard/engine/hits.ts`.
6. **Dependencies.** None.
7. **Errors.** No drop found → `dropMs: null`, the song can still sync on hits. Very short song (< 20 s) → usable only on clips shorter than it.
8. **Tests.** Synthetic click/kick tracks with a known drop and known accents → detected within ±20 ms; existing Cinematic Open music tests unchanged and green.
9. **Acceptance.** On the fixture songs, bars, hits and the drop are where the generator put them.
10. **Preserve.** Existing `MusicAnalysis` fields keep their meaning; Cinematic Open's assembler output is unchanged for the same song (snapshot tests).

### 4.3 What the clip needs (mood matching)

1. **Objective.** Every dealt song fits what is actually happening in the clip.
2. **UX.** Hayden configures nothing. A **"Vibe: Fight"** chip above the hand shows what Music Board thinks the clip is; click it to change (Fight/Hype, Clutch/Epic, Tense/Sneaky, Funny/Chaos, Fail/Letdown, Victory, Chill/Explore, Emotional, Cinematic) and the hand re-deals (one undo step, remembered for that clip). Hover the fit meter for the breakdown ("Matches: 4 possible elims, high intensity · Hype + Aggressive · 150 BPM · not used yet").
3. **Technical.** Pure TS in a Web Worker (`src/musicboard/engine/{context.ts, vibe.ts, palette.ts, fit.ts}`), modelled on the SFX engine.
   - **Clip context** from data the app already has: tags (Funny, Clutch, Fail, Cinematic, Hook, Ending, Emotional, custom), segment labels inside the range (FIGHT share, `intensity`, `hits`, `booms`, ★ reaction), elims in range (count, spacing, confirmed or possible), talk share (mic/party voice activity), Callout words, range length, neighbours.
   - **Vibe detection** (ranked, with confidence): Hayden's tags win (Clutch ⇒ Clutch/Epic; Fail ⇒ Fail/Letdown; Emotional ⇒ Emotional). Otherwise: FIGHT with ≥ 2 elims or intensity ≥ 4 ⇒ Fight/Hype; last elim followed by "let's go / gg / no way / yes" ⇒ Victory; long QUIET with few hits ⇒ Tense/Sneaky or Chill/Explore (by talk share); Funny tag or a fail pattern (fight stops, voice burst within 3 s) ⇒ Funny/Chaos or Fail. Word lists editable in Settings, seeded with these defaults.
   - **Vibe → mood palette** (editable table, "Reset to defaults"): Fight/Hype → Hype, Aggressive, Epic · Clutch/Epic → Epic, Hype, Cinematic · Tense → Tense, Dark · Funny/Chaos → Funny/Quirky, Hype · Fail → Funny/Quirky, Sad (ironic), stops · Victory → Victory, Hype, Epic · Chill/Explore → Chill, Cinematic · Emotional → Sad/Emotional, Cinematic, Chill · Cinematic → Cinematic, Epic (soft). **Contradiction list** (hard filter): no Hype/Aggressive/Funny on Emotional or protected clips; no Chill on Fight/Hype with ≥ 3 elims; no Victory on Fail; no Funny on Clutch.
   - **Mood fit score** 0–100: vibe/mood match (0–40) + tempo fit (0–15: fights like 120–175 BPM, chill ≤ 100, tense 70–110; folded with `foldBpm`) + energy fit (0–15: clip intensity ↔ song energy) + **sync quality** from §4.4 (0–20) + Hayden's taste (−20…+15) + favourite (+5) − repetition penalty (same song already kept in this video: −40; same folder/artist within 3 min: −10) − vocals penalty when the range is ≥ 40 % talk (−10; vocals fight his commentary). Deal threshold 45 (Settings: Loose 35 / Normal 45 / Strict 60).
   - Speed: ranking a 2,000-song library for one range ≤ 300 ms in the worker; each deal ≤ 16 ms.
4. **UI.** Existing chip and tooltip components.
5. **Files.** As above, plus Settings → Music Board → Matching.
6. **Dependencies.** None.
7. **Errors.** No analysis yet for the recording → vibe from tags only, with "Analysis still running; cards may change". No transcript → match without words, say so in the breakdown.
8. **Tests.** Table-driven vibe tests on synthetic segments/words for every vibe; contradiction filter as a property test; threshold respected; deterministic (same input → same hand).
9. **Acceptance.** On the fixture 4-elim fight the first hand is Hype/Aggressive/Epic; on the Emotional fixture there is zero hype or funny music; on the fail fixture there is no Victory song.
10. **Preserve.** Analysis outputs and transcripts are read, never changed.

### 4.4 Elims and Elim Sync (the heart of it)

1. **Objective.** The song's hits land on Hayden's eliminations, frame-accurate, with the drop on the one that matters most.
2. **UX.**
   - **Where elims come from**, in this order of trust:
     1. **Hayden's marks:** a new key, **Mark elim** (propose `Shift+K` or `E`; check the real map, `K` is Stop and `M` is marker) drops an Elim mark at the playhead on the recording (source time, so it follows the clip through edits). Shown as a small gold crosshair on the timeline ruler and on the clip. Removable, draggable by a frame, undoable.
     2. **The elim sound finder (teach it once):** Fortnite plays a distinct elimination confirm sound on the game track. In Settings → Music Board → Elims (or by right-clicking a confirmed Elim mark → "This is what an elim sounds like"), Hayden picks 1–3 examples. The app builds a template (log-mel or spectral fingerprint of ~400 ms, from his game track only) and scans every game track locally for matches (normalised cross-correlation, threshold adjustable: Fewer / Normal / More), excluding regions the bleed detector flags. Templates are saved in app data per game ("Fortnite"), not per project, so he teaches it once.
     3. **Fallback guess:** end of a burst of shot-like sounds (`hitTimes`) followed by ≥ 1.5 s without shots, inside a FIGHT segment. Low confidence.
   - Everything from 2 and 3 is a **Possible elim** (hollow crosshair, confidence shown). **Elim review strip:** "6 possible elims in this fight. Check them?" opens a mini swipe deck (same gestures and direction mapping as clip swipe review): each card plays −2 s…+1 s around it; **keep direction = it's an elim** (confirmed), **cut direction = not an elim**, "Later" = leave it possible. Keyboard and gamepad work as in clip swipe review. Confirms and rejections also teach the finder (rejected matches lower that template's weight near similar sounds).
   - By default Elim Sync uses **confirmed elims only**. Setting: "Also sync to possible elims I haven't checked" (off). If a range has possible but no confirmed elims, the card says "Synced to the beat only. 4 possible elims to check →" and the link opens the review strip.
   - **The hero elim:** the last confirmed elim in the range gets the drop by default (the finishing kill). Hayden can right-click any Elim → "Put the drop here" (★ hero, one per range).
   - **Sync styles** (per card, switchable with a small segmented control; default from Settings):
     - **Natural** (default): one continuous piece of the song. Elim Sync picks *where in the song to start* so the drop hits the hero elim and as many other elims as possible land on hits.
     - **Tight:** like Natural, plus **bar-jump splices**: the song is cut only on bar lines (with a 10 ms equal-power crossfade, never within 2 bars of the drop and never inside the first or last bar), jumping forward or back by whole beats so each remaining elim lands on a hit. Max splices: 1 per 8 s of music (Settings: 0–3 per 8 s). This is how editors make every kill hit; the footage never changes.
     - **Drop only:** just the drop on the hero elim; the rest plays as it falls.
     - **Soft:** start and end on phrase lines, no drop targeting (forced on protected clips unless overridden).
   - **Start and end:** music starts on a bar or phrase line, either at the range start or a pre-roll before it (fade-in ≤ 1 bar if it starts mid-phrase), and ends at the range end on a fade (default 1 beat) or, if within 1 bar, on the next phrase end ("ends on the phrase"). Never runs into the Cinematic Open intro range or into the next clip that already has kept music.
   - **Cards show sync:** each song card has a mini waveform of the *placed* section with gold ticks where elims fall and a diamond for the drop, plus the sync line, e.g. "Drop on your 3rd elim · 4 of 4 elims on a hit · Natural". `[` / `]` cycle the next-best sync options for the focused song (different start points), as one undo step each.
3. **Technical.**
   - **Elim model** (project, optional): `p.music.elims: {id, mediaKey, srcMs, source: 'hayden'|'finder'|'guess', status: 'possible'|'confirmed'|'rejected', confidence, hero?: boolean}[]`. Source-time anchored like `SfxCue`; mapped to sequence frames through the existing clip mapping; an elim inside a cut-away part of the recording is simply not in range.
   - **Finder:** Rust `src-tauri/src/musicboard/elims.rs`, streaming over the game track(s) through the existing decode path at 16 kHz mono, in the job queue, cancellable; target ≥ 60× real time on the SER8 (a 2-hour recording in ≤ 2 min). Results cached per media key + template version. The fallback guess is pure TS from `hitTimes` and segments.
   - **Sync solver** `src/musicboard/engine/sync.ts`, pure and deterministic. Inputs: range (sequence frames), elim times (sequence ms, with hero), the song's hit map, style, fps. For **Natural**: candidate song offsets = every beat position such that the drop (or the strongest hit if no drop) lands on the hero elim, plus every bar start (for songs with no usable drop); score each offset by Σ over elims of the best hit within tolerance (on-hit ≤ 1 frame at the sequence rate → full credit, ≤ 60 ms → ¾, ≤ 120 ms → ¼, weighted by hit strength and drop > accent > downbeat), minus penalties (starts mid-phrase, song runs out before the range ends, ends mid-bar). Return the top 5. For **Tight**: start from the best Natural offset and greedily, left to right, insert a bar-line splice before each missed elim if a whole-beat jump makes it land, respecting the splice limits; result is a list of song pieces `{songInMs, songOutMs, seqStartFrames}`. Everything snapped to sequence frames so Premiere gets exactly the same alignment.
   - Report `syncScore` (0–1) and `onHit`/`total` to the fit score (§4.3, 0–20 points).
4. **UI.** Elim crosshairs on the timeline use `--gold` (confirmed solid, possible hollow at reduced opacity, hero with a small star). When a previewed song's hit lands on an elim, the crosshair does one short gold pulse (the signature detail; off with Motion Off). Sync detail view (click the sync line): a zoomed strip with the range, elims, song bars, hits and splices, so Hayden can see why it lines up.
5. **Files.** `src-tauri/src/musicboard/elims.rs`, `src/musicboard/elims/{store.ts, guess.ts, review.ts}`, `src/musicboard/engine/sync.ts`, `src/ui/musicboard/{ElimReview.tsx, SyncDetail.tsx}`, timeline drawing additions (crosshairs) in the existing canvas layer.
6. **Dependencies.** None new.
7. **Errors.** No game track identified → finder unavailable, "Tell Eclipse Slash which track is the game audio (Tracks)". No template yet → "Teach it the elim sound: mark one elim, then right-click it". No elims at all in range → sync to beat/phrases only and say so. Song too short for the range → Tight can loop by whole phrases (Settings, off by default) or the card says "Song ends 0:12 before the clip; it fades out".
8. **Tests.** Solver unit tests: synthetic 128 BPM grid with a drop and elims placed exactly on beats → Natural lands all of them and the drop on the hero; elims off-grid by half a beat → Tight fixes them with ≤ the allowed splices, splices only on bar lines; protected range → Soft, no drop; determinism; frame snapping at 60 and 59.94 fps. Property tests (fast-check): the solver never changes any video clip or source audio; splices are always on bar lines; no piece is shorter than 1 beat; total music never exceeds the range plus the allowed fades. Finder: generated game track with a synthetic "elim chime" inserted at known times among gunshot-like noises → recall ≥ 90 %, false positives ≤ 1 per 10 min at Normal. **Honesty property:** nothing labelled "elim" in UI strings, why-lines or exports unless its status is confirmed or its source is Hayden.
9. **Acceptance.** On the fixture fight with 4 confirmed elims, the first Hype card in Natural puts the drop on the last elim within 1 frame and at least 3 of 4 elims on hits; Tight gets 4 of 4. Rejecting a possible elim removes it from sync immediately.
10. **Preserve.** Shot-like counts, segments, fights, safe edges and their tests are unchanged; the finder only reads audio.

### 4.5 The music hand (Swipe Picks for songs)

1. **Objective.** Picking music for a clip takes one swipe and feels exactly like SFX Swipe Picks.
2. **UX.**
   - **Open it:** select a clip or several (a range of the sequence) and press **Music Board** (propose `Shift+B`; check the map), or right-click → **Pick music (swipe)**, or the Music Board tab next to the SFX panel. If one clip is selected and it's part of a fight that spans several clips, offer "Use the whole fight (3 clips, 0:48)" as a one-click range.
   - **The hand:** three song cards, best on the left; focused card has a gold border. Each card: song name, mood chips, BPM, length used, licence badge, **sync line**, mini placed-waveform with elim ticks and drop diamond, **why it fits** line, 3-bar fit meter. Under the hand: **Re-roll**, **No music here** (a valid decision), **Done → next range**, "Seen 6 of 23 fitting songs", and the sync style control.
   - **Hear it:** focusing a card auto-previews the range with the song **as it would be placed** (offset, splices, fades), ducked under his voice (§4.7), game audio and SFX audible. `P` replays from the first elim −3 s, `Alt+P` plays the song section alone. Auto-preview on/off in Settings.
   - **Swipe right = Keep.** The card turns gold "Kept", the song pieces appear on the **Music** track (§4.6), and the range shows a small gold ♪ on the timeline. One kept song per range (keeping another asks "Replace the kept song?", one step).
   - **Swipe left = Replace this one:** the card flies off and the next best song is dealt into the **same slot**; the other cards don't move. Nothing left → "No more fitting songs" + [Browse library] (pre-filtered to this vibe's moods).
   - **Re-roll** replaces every non-kept card with unseen songs; when all fitting songs have been seen, "You've seen them all; showing the best again".
   - **Directions follow clip swipe review**, exactly like SFX Swipe Picks (`soundDirs`-style mapping: keep → Keep, cut → Replace, star → Keep + ★ favourite, later → Skip without a dislike). Setting "Use my clip swipe directions" (on) or set Music directions separately.
   - **Input:** mouse/trackpad drag (same thresholds, tilt and colour hints as clip swipes), touch, gamepad (reuse `src/swipe/gamepad.ts`), keys: `1` `2` `3` focus, `→`/`←` keep/replace (respecting directions), `↑`/`↓` mapped extras, Re-roll (propose `Shift+R` scoped to the Music panel only; panel keys work only while the panel has focus), `[`/`]` sync options, `Enter` Done, `Esc` close (everything stays Pending). All rebindable, listed in Settings → Shortcuts under **Music Board**.
   - **Undo:** every keep, replace, skip, re-roll, no-music, vibe change, sync change and elim confirm/reject is exactly one step in the shared undo history.
   - **Queue:** "♪ 3 fights without music" counter; jump to the next one.
3. **Technical.** Mirror the SFX design: the hand lives in the project (`p.music.picks[rangeId].hand`) so undo works, and `serialise()` strips the hand; saved data is decisions only (kept music cue, `rejectedSongIds`, vibe correction). A `rangeId` is derived from the first clip id + range length so it survives saves. Dealing rules: never deal a seen song; at most one song per folder/artist in a hand when the pool allows; the 3 cards span at least 2 moods when the pool allows; order = fit score, ties by fewer uses then name. The ranked pool (with each song's best sync) is computed once per range in the worker and dealt from in order. **Reuse** `deal.ts`/`session.ts` patterns by extracting a small generic hand module (`src/swipepicks-core/*`, generic over the item type) **only if** it can be done without changing SFX behaviour (SFX Swipe Picks tests must stay green unchanged); otherwise write the music versions alongside and note why in `DEVLOG.md`.
   - Taste learning (new `music-taste` in app data, same shape as SFX taste): keep +, replace −, skip 0, per song, mood and vibe; "Reset learning" in Settings.
4. **UI.** Cards ~240 × 170 px (panel) or ~320 × 230 px ("Big cards"); reuse Swipe Picks card surfaces, focus ring, kept state, fly-off/deal-in timings and the "thwip" UI sound (off when UI sounds are off). Titles Chakra Petch uppercase, numbers JetBrains Mono, UI text Inter 13 px. Every control has default, hover, pressed, focus-visible, disabled and selected states; WCAG AA (contrast test covers new token pairs). Works at 1366×768.
5. **Files.** `src/musicboard/swipe/{session.ts, deal.ts, directions.ts, commands.ts}`, `src/ui/musicboard/{MusicPanel.tsx, SongCard.tsx, Hand.tsx}`, shortcut map entries, panel registration.
6. **Dependencies.** None. Preview through the existing mixer (one `AudioBufferSourceNode` per piece + gain + duck envelope; decoded songs in an LRU ≤ 128 MB, decode only the needed section).
7. **Errors.** No music folder → "Point Music Board at your music folder" [Choose folder]. Song missing at preview → "File missing", replaced on next deal, marked offline. Decode fails → "Can't play this file", replaced. Range < 3 s → "Too short for music" (manual browse still allowed). Fewer than 3 fit → show what fits + "Only 2 songs in your library fit a Fight. Tag more songs as Hype / Aggressive in Settings → Music Board."
8. **Tests.** Unit: replace fills the same slot only; re-roll keeps kept slots and never re-deals seen songs until exhausted; directions follow clip swipe settings and the override; every action is one undo step (deep-equal after undo). Property: random swipe sequences never put music on a track without a keep; never a hype/funny song on a protected range without override; no duplicates in a hand. Playwright (mock): select fight → 3 cards → drag right keeps (pieces on the Music track) → drag left replaces slot 2 only → re-roll → `[`/`]` changes sync → keyboard-only run → undo chain → protected clip → Motion Off variant → touch swipe → elim review strip confirm/reject.
9. **Acceptance.** From a selected fight, Hayden keeps a fitting, synced song with one swipe, swaps any single card with one swipe, re-rolls all three, and `Ctrl+Z` reverts each step; nothing gets on the timeline any other way.
10. **Preserve.** SFX Swipe Picks, Spot mode and clip swipe review behave exactly as before.

### 4.6 The Music track (its own lane, respecting track order)

1. **Objective.** Kept music sits on its own track that Hayden can place anywhere, and Premiere gets the same order.
2. **UX.** On the first keep, Music Board creates a free track named **"Music"** (colour `FREE_TRACK_COLOURS.music`, sync lock **on**) if the project doesn't have a Music Board track yet. Where it goes the first time: Settings "Where the Music track starts: Under my recording tracks (default) · At the bottom · Under the SFX lane". After that it's an ordinary track: Hayden moves it with drag or Move up/down, renames it, mutes/solos it, sets its volume; Music Board never moves it again. Kept songs are ordinary `AudioClip`s on it (one per piece), so drag, trim, gain, fades and delete all work as for any free-track clip; editing them by hand marks that cue "edited by you" and Music Board stops re-syncing it.
3. **Technical.** Add optional `musicCueId?: string` to `AudioClip` and `p.music.cues: {id, rangeId, songHash, style, offsetMs, pieces[], elimIds[], heroElimId?, keptAt, editedByHand?: boolean}[]`; the track id is stored in `p.music.trackId`. The song file is registered as an `AudioFile` through the existing import path (read in place, never copied). **Track order:** the Music track is just one more entry in `p.tracks`, so the existing track order, `moveTrack`, and (if present) the `sfxLaneAt` combined-slot logic already handle it; don't add a second special slot. **Out of sync:** if a later edit (trim, ripple, delete) moves an elim relative to the music (sync lock keeps clips moving together, but a trim inside the range can break it), the cue gets a small "Out of sync" badge and a **Re-sync** button (re-runs the solver for the same song, one undo step). Never re-syncs by itself.
4. **UI.** Track header like other free tracks plus a ♪ badge; music pieces drawn with the music colour, splices as thin gold seams, elim ticks faintly over the clip.
5. **Files.** `src/musicboard/track.ts`, small additive changes in `src/tracks/*` and the timeline clip drawing, `src/edit/model.ts` (optional fields), project migration (adds fields only; check `projectfile.ts` tolerates them, else bump format like earlier additions did).
6. **Dependencies.** None.
7. **Errors.** Hayden deletes the Music track → its cues are removed with it (one undo step), and the next keep creates a new one. Hayden deletes one piece by hand → cue becomes "edited by you".
8. **Tests.** Track created once, in the chosen place; move/reorder works with and without `sfxLaneAt`; out-of-sync detection after a trim; re-sync is one step; migration round-trip; old projects load unchanged.
9. **Acceptance.** Music appears on its own lane, Hayden can drag it anywhere, and that's where Premiere puts it.
10. **Preserve.** Existing free tracks, imports, sync lock and track order behave exactly as before.

### 4.7 Ducking under his voice

1. **Objective.** Music never buries his commentary.
2. **UX.** Settings → Music Board → Ducking: on (default), duck amount −10 dB (range −3…−24), attack 150 ms, release 400 ms, "Duck under: Mic · Party chat" toggles. Preview always uses it.
3. **Technical.** Duck envelope from the existing voice activity on mic/party tracks (no new analysis). Export (§4.8) follows the repo's known Premiere limit: keyframed levels from XML aren't reliable, so the default export does **not** rely on keyframes.
4–10. Reuse the mixer; tests: envelope timing on synthetic VAD; no change to any recording track's gain; acceptance: in preview, music dips under every spoken line in the fixture; preserve existing mixer behaviour.

### 4.8 Export (only what Hayden kept)

1. **Objective.** Premiere gets the music exactly where it was synced, on its own track, in screen order.
2. **UX.** Export → a "Music" row (only shown when there is kept music): **Song clips (default):** each piece as a clip of the original song file on the Music track, at the exact frames, clip gain as set, fades as clip markers (as free-track fades already go), plus one sequence marker per cue: "♪ Song name · Natural · drop on elim at 1:42.6 · Duck: select the music → Essential Sound → Music → Ducking → Generate Keyframes". **One rendered WAV (exact):** Eclipse Slash renders the Music track (pieces, crossfades, fades, ducking) to one WAV in the export folder, the same way Separate tracks writes WAVs, and that WAV goes on the Music track. Separate tracks mode puts the Music track at its screen position like any other track.
3. **Technical.** Song clips go through the existing free-track export path (no new XML structure if it already handles free tracks; add only what's missing). Markers CSV rows for each kept cue and each confirmed elim ("Elim", never for possible ones). New **music cue sheet** `_music_cues.csv` + `.md` (song, file path, licence, credit line, in/out in the song, sequence in/out, style, elims hit) and **`_music_credits.txt`** (one line per kept song with a credit line or licence "Needs credit", ready to paste into the YouTube description; Unknown-licence songs are listed under "Check before upload").
4. **UI.** Existing Export panel row style; the licence warning shows inline when any kept song is Unknown.
5. **Files.** `src/export/{xmeml.ts, csv.ts, edl.ts}` (additive), `src/export/musicCueSheet.ts`, `src/export/septracks/*` (WAV render path reused), golden files.
6. **Dependencies.** Bundled FFmpeg for the WAV render.
7. **Errors.** Song file offline at export → stop with "Music file is offline: …" and offer to export without music. Render failure → plain message with Details.
8. **Tests.** Golden: with zero kept music, every existing export is byte-identical; one golden XML + CSV + cue sheet for a project with a Natural cue and a Tight cue (with splices); frame positions at 60 and 59.94; Separate tracks order with the Music track above, between and below others (with and without `sfxLaneAt`).
9. **Acceptance.** Imported into Premiere (add a step to `docs/PREMIERE_IMPORT_CHECK.md`), the Music track is where it was on screen and the drop hits the hero elim on the same frame as in Eclipse Slash.
10. **Preserve.** Existing exports, SFX tracks and their order are unchanged.

### 4.9 Settings → Music Board

Music library; Matching (strictness, word lists, vibe → mood table, vocals penalty); Elims (taught sounds with play/remove, finder sensitivity, "also sync to possible elims", fallback guess on/off); Sync (default style, max splices, ending: fade / phrase, loop songs off); Ducking; Swipe (use clip directions, auto-preview, card size); Where the Music track starts; Reset learning. Each control has one plain line of explanation; stored with the existing settings mechanism and included in Backup & move. Invalid edits show an inline message and keep the previous value. Tests: round-trip, defaults, reset.

---

## 5. Files and systems affected (summary)

New: `src-tauri/src/musicboard/{mod.rs, scan.rs, cmd.rs, elims.rs}`, `src/musicboard/{library, engine, elims, swipe}/*`, `src/musicboard/track.ts`, `src/ui/musicboard/*`, `src/export/musicCueSheet.ts`, `scripts/make-musicboard-fixtures.mjs`, `docs/MUSIC_BOARD_PROGRESS.md`. Changed (additive only): `cinematic/music.rs` + `music.ts` (hit map, version bump), `edit/model.ts` (optional `music`, `AudioClip.musicCueId`), project migration, timeline drawing (elim crosshairs, music seams), shortcut map, Settings, exporters, `CLAUDE.md` (one line under rule 5), README, `PREMIERE_IMPORT_CHECK.md`, `DEVLOG.md`. Not touched: analysis classifier, Callout, Auto rough cut, SFX engine logic, updater and release workflow.

## 6. Dependencies and integrations

No new packages or crates unless unavoidable (write why; MIT/Apache only). Reuse: `cinematic::music` analyser and `MusicFix`, the SFX Board engine/swipe patterns, clip swipe gestures and gamepad, free tracks and `AudioClip`s, sync lock, the mixer, the shared undo history, the Rust job queue, bundled FFmpeg, Separate tracks WAV writer.

## 7. Error handling (summary)

Per section above. General rule: never block the editor, never lose a decision, explain every empty or partial state in one plain sentence with the fix (use the copy style in `docs/COPY_DECK.md` and add the new lines there), technical detail behind "Show details", everything undoable.

---

## 8. Testing (run in order, fix until green)

1. **Fixtures, generated by script** (`scripts/make-musicboard-fixtures.mjs`, FFmpeg only, nothing downloaded or copyrighted): ~20 short songs synthesised from kicks, snares, pads and noise sweeps at known BPMs (70–170), some with a known drop and accents, some with "vocals-like" midrange tone, named to exercise mood auto-tagging (`hype_trap_150.wav`, `chill_lofi_82.wav`, `sad_piano_70.wav`, `epic_build_drop_128.wav`, `quirky_pizzicato_110.wav`…); a game track with gunshot-like bursts plus a synthetic elim chime at known times; recordings for a 4-elim fight, a fail, an emotional clip, a quiet sneaky stretch.
2. Unit + property tests from each section (Vitest + fast-check), Rust tests for the analyser additions and the finder.
3. Golden export tests (byte-identical without music; new goldens with music).
4. Playwright on the mock build (§4.5 list).
5. Performance: library ranking ≤ 300 ms (2,000 songs), deal ≤ 16 ms, solver ≤ 50 ms per song per range, finder ≥ 60× real time; record results in `PERFORMANCE.md`.
6. Full suite: `bash scripts/test-all.sh`, `cargo test`, `npm run lint` (token lint), typecheck. All green, flaky tests recorded, none weakened.

## 9. Acceptance criteria (all must be true)

1. Hayden adds a music folder; songs show BPM, moods, drop and licence; nothing in the folder changes.
2. He marks or confirms elims; the finder, once taught, finds possible elims that he can confirm or reject in a swipe strip; nothing unconfirmed is ever called an elim.
3. On a fight he gets 3 song cards that fit the vibe, each already lined up, and each card says how many elims land on a hit and where the drop goes.
4. Swipe right keeps (music appears on the Music track), swipe left replaces only that card, re-roll replaces the rest, every step is one undo.
5. In Natural the drop lands on the hero elim within 1 frame; Tight lands every elim it can using only bar-line splices; his footage never changes.
6. Emotional / Cinematic / protected clips never get hype, funny or drop-targeted music unless he overrides that clip.
7. The Music track can be moved anywhere; Premiere gets it in the same position with the same frame alignment, in both Song clips and Rendered WAV modes; music cue sheet and credits file are written.
8. With no kept music, every export is byte-identical to before. All existing tests pass unchanged. No network requests added. Version bumped once, no release published.

## 10. Milestones (commit + progress tick after each)

- **M0** Recon, baseline, progress file, `DEVLOG.md` mapping of names.
- **M1** Music library: scan, analyse (reuse), auto-tag, settings, licence. Hit map extension.
- **M2** Elims: Hayden's marks, the elim sound finder, fallback guess, review strip, honesty rule.
- **M3** Mood matching + Elim Sync (Natural, Drop only, Soft) + the music hand with swipe/keep/replace/re-roll, preview with ducking, Music track creation. **Stop point A.**
- **M4** Tight sync (bar-jump splices), sync detail view, `[`/`]` options, out-of-sync + Re-sync, taste learning.
- **M5** Export: song clips, rendered WAV, markers, music cue sheet, credits, Separate tracks order, goldens. **Stop point B.**
- **M6** Polish: hit pulse, empty states, copy deck lines, shortcuts page, accessibility, Motion variants, performance pass, README + `PREMIERE_IMPORT_CHECK.md` step, version bump, final report.

## 11. Genuine blockers (only these stop you)

Red baseline you didn't cause; a decision that would break a hard rule (for example, sync can't work without moving footage); a Premiere behaviour that makes frame-exact music placement impossible in both export modes. Explain in plain English, give your recommended option, and wait.

## 12. Final report (end of M6, plain English for Hayden)

What was built, what was tested (with numbers), what to try first (5 steps: add music folder → mark or teach an elim → select a fight → swipe → export), what is not perfect yet, and ideas for later (tempo stretch of ±3 % for perfect hits, visual kill-feed detector from the HUD finder, stems so the drop hits harder, AI mood tagging only with cost shown and his approval).
