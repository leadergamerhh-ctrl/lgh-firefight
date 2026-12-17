# Premiere Separate Tracks — progress (code name `septracks`)

Hayden's words: "When I'm transferring it over to Premiere Pro, I want all of the audio tracks to be separated, not
all of them into one, including the sound effects too."

Commits are named `septracks: Mx …`. No release is published; the version is bumped once, at the end (with Drag
Anywhere, in the unreleased 2.6 branch).

| Milestone | Status |
|---|---|
| M0 · Recon + diagnosis | DONE |
| M1 · WAV extraction | DONE (full suite green: Rust all ok, vitest 508, ground truth 56, Playwright 69 + browser 3, real-app smoke 12+8+8 steps, recordings unchanged 13) |
| M2 · XML in both modes + checker + golden files | DONE (full suite green: vitest 518, ground truth 56, Rust all ok incl. 9 septracks, Playwright 69 + browser 3, real-app smoke, recordings unchanged 13) |
| M3 · SFX tracks, names, Export dialog section (Stop point A) | DONE-NEEDS-HAYDEN-CHECK (full suite green: 13 of 13 steps; vitest 527, ground truth 56, Rust all ok, Playwright 70 + browser 3, real-app smoke incl. the real WAV export, recordings unchanged; the 2-minute Premiere check) |
| M4 · Final verification | NOT STARTED |

## Why Premiere showed everything in one

**In plain English:** Eclipse Slash gave Premiere one file, the recording, and asked Premiere to pull each audio track
out of it. Premiere decides that by itself, using its own settings for files with several audio tracks, and the XML
can't override it. The XML also described the recording's audio too thinly, and in "two mono tracks" mode it
described it wrongly. So Premiere could treat all the recording's audio as one clip. Sound effects only went across
as markers unless a box most people never see was ticked.

The fix that doesn't depend on Premiere's settings: give each audio track its own WAV file (M1–M2). Premiere then
has nothing to work out: one file, one track.

What was checked, cause by cause (letters as in the prompt). "Code" means read in the source and shown by the
golden files. "Not checked in Premiere" means this container has no Premiere, so it is the likely effect, not a
proven one.

| # | Possible cause | Finding |
|---|---|---|
| a | Fewer Premiere tracks than streams, or two tracks pointing at the same stream | **No** in normal (stereo) mode. Every stream on a switched-on track gets its own sequence track and its own `<sourcetrack><trackindex>` (stream + 1); the 2/4/6/8 golden files show this. **Partly yes** in "two mono tracks (L, R)" mode, where the index counts *channels* across the whole file (A1 L = 1, A1 R = 2, A2 L = 3 …) while normal mode counts *streams*. Both can't be what Premiere expects. |
| b | One audio block holding the total channel count | **No.** The file's `<media>` has one `<audio>` per stream, each with its own `<channelcount>`. But in mono mode it writes one 1-channel `<audio>` per *channel*, which describes a file that doesn't exist (a 4 × stereo recording becomes "8 mono streams"). |
| c | Channel layout mismatch | **Yes (code).** No `<layout>` and no `<audiochannel>` labels are written, and every stream is said to be 16-bit 48 kHz whatever it really is. Apple's FCP7 XML reference says `layout` defaults to `stereo`, so a mono Mic stream is described as "1 channel, stereo layout". |
| d | Only the Mix placed | **Opposite, for old projects only.** Projects saved before 1.2 (`tracksLegacy`) still export the pre-1.2 table: Game, Mic, Party, with no Mix (kept byte-identical on purpose until Hayden opens Tracks). Current projects place every ticked stream, Mix included. |
| e | Sound effects not on their own tracks | **Yes (code).** The "SFX Board track" option is off by default (`exportTrack: false`), so kept sounds go across as markers only, with no audio. When it is on, they share one "SFX Board" track (plus extra lanes only where sounds overlap). |
| f | Other: Premiere's own reading of the recording | **Likely the main one (not checked in Premiere).** In link mode every audio clip points at the same video file and names a stream number. How Premiere splits a multi-track file into audio clips is set by its *Default Audio Tracks* preference (per media type: Use File / Mono / Stereo / 5.1 / Adaptive) and the clip's *Modify → Audio Channels*, not by the XML. If Premiere's split doesn't match the XML's, the linked clips fall back to its own idea of the file, which can be one adaptive clip holding every channel. MKV adds a second risk: AAC streams in an OBS-style MKV start about 21 ms *before* the video (encoder priming), and a late stream starts later still, so stream timing is also left to Premiere. |

### Evidence

- `src/export/xmeml.ts`: `srcIndex()` (stream + 1 in stereo mode, a running channel count in mono mode),
  `audioOf()` (one `<audio>` per stream, or one per channel in mono mode), and `oneAudio()` (fixed 16-bit / 48 kHz, no
  layout, no channel labels).
- `src/tracks/trackTable.ts`: `legacyTable()` (Game / Mic / Party only).
- `src/sfxboard/engine/board.ts`: the SFX default `exportTrack: false`; `src/sfxboard/exportPlan.ts`: `wantTrack`.
- Golden `src/export/golden/tracks-4.xml`: 4 stereo `<audio>` blocks, track indexes 1–4, marker
  "A1 = Mix, A2 = Mic, A3 = Game, A4 = Party".
- Fixtures (below), probed with ffprobe: in `st4-late.mkv`, Mix/Mic/Party start at −0.021 s and Game at +0.099 s
  (120 ms late, minus the 21 ms priming). In `st4-late.mp4` the edit list hides the priming: 0.000 s for the
  on-time streams and 0.098 s for Game.
- FCP7 XML reference (Apple, "Final Cut Pro XML Format", Elements page,
  developer.apple.com/library/archive/documentation/AppleApplications/Reference/FinalCutPro_XML/Elements/Elements.html):
  `trackindex` is "An integer specifying the track index in a link element or in a media source"; `channelcount`
  is "the number of audio channels"; `layout` takes `mono` or `stereo`, default `stereo`; `audiochannel` holds
  `sourcechannel` (1 or greater) and `channellabel` (`left`, `right`, `discrete`); items sharing a `groupindex` in a
  `link` are a stereo pair. The reference does **not** say whether `trackindex` counts streams or channels.
  Premiere's own track attributes (`premiereTrackType`, `totalExplodedTrackCount`, `currentExplodedTrackIndex`) are
  not documented there.

## Fixtures

`node scripts/make-septracks-fixtures.mjs [--skip-long]` writes `fixtures/media/septracks/` (git-ignored; about
45 MB, about 70 s). Every channel of every stream has its own tone (311/353, 409/457, 503/557, 613/661, 709/769,
823/877 Hz). There is also a 20 ms 1 kHz pulse at 0 s and every 10 s, at exact sample positions. Each file has a
`<file>.truth.json` that lists streams, titles, channels, tones, start offsets and pulse times.

| File | What it tests |
|---|---|
| `st4.mp4`, `st4.mkv` | 4 stereo streams (Mix, Mic, Game, Party), 8 s |
| `st6.mkv` | 6 stereo streams |
| `st4-mixed.mkv` | Mix stereo, Mic mono, Game stereo, Party mono |
| `st4-late.mp4`, `st4-late.mkv` | Game starts 120 ms after the video |
| `st4-long.mkv` | 10 minutes, 4 streams: sync at the end of a long file |

## Baseline (before any fix)

- Branch `v2.6` at `4544bd2` (Drag Anywhere M1). Full suite 13/13 green: vitest 40 files / 506 tests, Playwright 69,
  browser edition 3 files / 56 tests, Rust (with the real FFmpeg pipeline and safety audit), real-app smoke,
  recordings byte-identical.
- Exports that must stay byte-identical through this work: EDL, CSV, SRT/TXT, the quick MP4 render, and the
  existing golden files in `src/export/golden/` (link-mode XML keeps its bytes unless M2 changes it on purpose; any
  golden change is listed in M2 with its reason).

## M0 · Recon + diagnosis — DONE

- [x] Read the XML exporter, the track table, SFX export plan, Export dialog, probe, FFmpeg runner, safety audit
- [x] Written cause (above), also in DEVLOG.md
- [x] FCP7 XML reference checked and quoted
- [x] `scripts/make-septracks-fixtures.mjs` (FFmpeg only) with truth files
- [x] Baseline recorded

Notes for M1 from recon:
- WAV writing needs the safety audit's allow-list (`src-tauri/tests/safety.rs`). Partial files will follow the
  existing `discard_partial` pattern in `paths.rs` (a fixed suffix, refused for anything else).
- Start alignment, measured on the fixtures (pulse onset in the WAV, sample 0 = video frame 0):
  - Plain `-i file -af aresample=first_pts=0`: MP4 correct, **MKV 1,024 samples (21 ms) late**. FFmpeg shifts the
    whole file so its earliest timestamp (the AAC priming, −21 ms) becomes 0, which moves the video too.
  - With `-copyts` (the file's own timestamps) and `first_pts` at the video's start: on-time streams within a few
    samples of 0 in both containers, and the 120 ms late stream padded with silence. The 10-minute MKV has pulses
    exactly every 480,000 samples from start to end (no drift).
  - MKV stores times in whole milliseconds (−0.021 s for a −21.33 ms priming), so in MKV the start of a stream is only
    known to about ±0.5 ms (±24 samples) by any program, Premiere included. M1's sync tests therefore check
    ±1 sample against FFmpeg's own decode of the file's timeline, and also against the fixture's truth within the
    container's precision.

## M1 · WAV extraction — DONE

`src-tauri/src/septracks.rs` (beside the other FFmpeg jobs: `export.rs` is a single file, so the prompt's
`src-tauri/src/export/audio_extract.rs` became `septracks.rs`). New job kind `wav` in the existing queue (same priority as the
MP4 copy for Premiere: an export Hayden is waiting for; not a "heavy" video job). Commands `export_wavs` and
`export_wav_space`; frontend bindings in all three backends (the browser edition says it needs the desktop app).

- [x] One WAV per (recording, stream): `-copyts -i <recording> -map 0:a:N -af aresample=first_pts=<video start>
      -c:a pcm_s24le -rf64 auto`. Source rate and channels kept (no `-ar`/`-ac`), 24-bit, RF64 past 4 GB (6-hour
      sessions).
- [x] All the whole-stream WAVs of one recording come from one FFmpeg run, so the recording (9–14 GB an hour, mostly
      video) is read once, not once per stream. If that run fails, each WAV is tried on its own, so one undecodable
      stream is skipped and named, and the others still arrive.
- [x] Start offset: WAV sample 0 = the first video frame (late stream padded with silence, AAC priming / early audio
      trimmed). Verified to the sample against FFmpeg's own decode of the file's timeline, at the start and at the end.
- [x] "Only the parts I used": video-frame ranges (handles included) joined in order, each exactly its length
      (`atrim` + `apad`), sample-exact frame boundaries (`round(frame × rate × den / num)`). Default off; the XML side of
      it is M2.
- [x] Names: `<export folder>/<project>_audio/<recording>_A<N>_<TrackName>.wav` (the folder and names are built by the
      frontend in M2; Rust only accepts plain `.wav` names: no folders, not hidden, not a temp name).
- [x] Reuse: `eclipse-slash-wavs.json` in that folder records each WAV with the recording's path, size, modified time,
      stream and ranges, plus the WAV's own size and modified time. A WAV that still matches is reused untouched (the
      re-export test takes well under 5 s).
- [x] Only replaces its own WAVs (by that record); a file it didn't make is left alone and the track is listed as
      skipped with the reason.
- [x] Disk check before writing: needs vs free (+256 MB spare), with a plain-English message that offers another
      folder or "Only the parts I used". `export_wav_space` gives the dialog the same numbers.
- [x] All or nothing: written as `<name>.firefight-part.wav`, renamed into place only when every WAV is done.
      Cancel or failure removes the temp files; an earlier export stays as it was.
- [x] Offline recording / missing stream → listed as skipped with the reason, never dropped silently.
- [x] Safety audit: `discard_partial` now also takes `.firefight-part.wav`; new `paths::replace_own_export` (a
      `.firefight-part.wav` onto a `.wav` in the same folder, after the record check) is on the reviewed list.
- [x] Probe now also keeps each stream's channel layout and start time and the video's start time (additive; old
      caches still load).
- [x] Jobs list shows "4 WAVs written · 2 reused · 1 skipped".

Tests (`src-tauri/tests/septracks.rs`, real FFmpeg on generated recordings, 8 tests, all passing):
- tone separation by FFT on MP4 + MKV with 4 and 6 stereo streams and a mixed mono/stereo file: each WAV holds its
  own tone on each channel at −12 dBFS, every other stream's tones below −60 dB, channels not swapped; channel count
  and 48 kHz kept;
- sync ±1 sample against FFmpeg's decode of the file's own timeline at the first and the last pulse: a stream 120 ms
  late (MP4 and MKV), MKV priming, and a 10-minute file (last pulse exactly 590 s after the first, every stream);
- "only the parts I used": 180 frames → exactly 144,000 samples, each range sample-identical to the whole-stream WAV;
- reuse (untouched, < 5 s), redo after the recording changes (over its own files), a foreign WAV left alone, cancel
  (temp files gone, earlier WAV byte-identical), offline recording and missing stream listed;
- recordings' SHA-256 and modified time unchanged.
Unit tests: frame→sample maths (60 and 59.94 fps, 6 hours without drift), names, FFmpeg arguments, space message.

**Measured** (this container, 4 cores): 10 min × 4 stereo streams → 691 MB of WAV in 7.2–7.5 s (≈ 85× real time),
so about 45 s for 1 hour × 4 streams (target ≤ 2 min; the SER8 number is part of M4).

Decisions:
1. **24-bit, as asked.** AAC can decode a little above full scale when the original was already at 0 dBFS. A 24-bit
   file can't hold that, so those peaks are held at full scale (the tests found this with a deliberately hot test
   tone; with realistic −3 dBFS peaks, WAV and decoder match exactly). 32-bit float would keep them but the prompt
   asks for 24-bit and Premiere handles it everywhere.
2. **MKV timing precision.** MKV stores times in whole milliseconds, so a stream's start in an MKV is only known to
   ±0.5 ms by any program. Sync is exact to what the file says; the truth checks allow the container's 1 ms.
3. **Not yet covered by a test:** the one-at-a-time fallback after a shared run fails (no FFmpeg-made fixture has a
   stream FFmpeg can't decode). The single-WAV path it uses is tested.

## M2 · XML in both modes + checker + golden files — DONE

`src/export/septracks/wavPlan.ts` (which WAVs, their names and folder, frame mapping) and `src/export/xmeml.ts`.

- [x] **WAV mode** (`audio: {mode: "wav", wavs}`): each recording stream's clips read their own WAV (`<file id="wfile-N">`,
      24-bit, the stream's own rate and channel count, `trackindex 1`), still linked to the video clip, which keeps
      reading the recording. Same start/end; in/out the same for whole-stream WAVs.
- [x] **Only the parts I used:** used ranges = every clip's in/out ± 2 s handles, merged; each audio clip's in/out
      is mapped into the joined WAV (`wavFrame`), length unchanged.
- [x] **Stereo split into mono:** one mono WAV per channel (`…_A1_Mix_L.wav`, `…_R.wav`); Rust's WAV job takes a
      `channel` and copies that channel alone (`pan=mono|c0=cN`, tested sample for sample against the stereo WAV).
- [x] **Missing WAV** (skipped: offline, foreign file in the way) → that stream stays on the recording, as in link
      mode; nothing disappears.
- [x] **Link mode fix:** every audio block of a file now declares its layout (FCP7 XML `<layout>` mono/stereo and one
      `<audiochannel>` per channel with `sourcechannel` + `channellabel`) and the stream's real sample rate (probe;
      older projects: 48 kHz). Link mode still depends on Premiere's own split of a multi-stream MP4: WAV mode is the
      default from M3 because it doesn't.
- [x] Link mode with stereo split keeps its channel-per-track description (unchanged; documented in DEVLOG).
- [x] **Checker rule "no merged streams":** within each linked clip group, two tracks reading the same (file,
      audio track) fail unless they are the L/R pair of a split stereo track; several tracks reading a file whose audio
      is one block of more than 2 channels fail.
- [x] Audio clip names in WAV mode carry the track ("FIGHT · rec.mp4 · Mic"); video clip names unchanged.
- [x] Golden files: `tracks-wav-2/4/6/8.xml` new. `tracks-2/4/6/8.xml` and `tracks-free.xml` changed **only** in the
      recording's/audio file's `<audio>` blocks (layout + audiochannel added). `rough-60.xml` (legacy project) is
      byte-identical; EDL and CSV goldens unchanged.

Tests (`src/export/export.test.ts`, "separate tracks as WAV files", 9 new): WAV mode for 2/4/6/8 streams (each
track its own WAV, sourcetrack 1, in/out/start/end match V1, picture still the recording), names safe and unique,
only-the-parts-used mapping, mono split L/R WAVs, missing WAV fallback, legacy bytes, and the checker refusing both
kinds of merged streams (while allowing a split mono pair). Rust: `a_split_channel_is_its_own_mono_wav_sample_for_sample`.

## M3 · SFX tracks, names, Export dialog section — DONE-NEEDS-HAYDEN-CHECK (Stop point A)

- [x] **Sound effects on their own tracks, on by default.** Every kept sound is a real clip (original file, head trim,
      gain) on an SFX track after all other tracks; markers stay. Offline sound → marker only, and the summary says so.
      Layouts (`src/export/septracks/sfxLayout.ts`, greedy by start time onto the lowest free track):
      **SFX 1, SFX 2… only when sounds overlap** (default) · **One track per kind** (SFX · Comedy, SFX · Impact…, in SFX
      Board's category order; overlaps inside a kind go to "SFX · Comedy 2") · **One single SFX track** ("SFX"; a
      sound that would overlap goes on SFX 2). This replaces the old "Also place the sounds on an SFX track" box.
- [x] **Cinematic Open:** intro sounds go on "SFX · Intro" (overflow "SFX · Intro 2"), on by default in both export
      places.
- [x] **Names:** the marker at 0:00 now reads "A1 Game · A2 Mic · A3 Party · A4 Mix · A5 Music · A6 SFX 1" (in the
      sequence's order; split stereo shows "Mix L", "Mix R"). WAV and audio clip names carry the track. The dialog says
      plainly that Premiere may show its own names (Audio 1, 2…).
- [x] **Export dialog → Separate tracks** (`src/ui/septracks/SeparateTracks.tsx`): Separate WAV per track
      (recommended, default) / Link to the original recording (with the "once you've checked it" label); the size and
      time line ("4 tracks × 52 min ≈ 3.1 GB, about 40 s", JetBrains Mono); Only the parts I used; the track map table
      (V1, every audio track with its switch and mono/stereo, SFX rows) and the map line; the Mix hint; skip empty,
      stereo as two mono, SFX layout; summary "N sound effects on K SFX tracks · N markers". The export runs the WAV job
      (the button shows "Writing WAVs… 40%"), then writes the XML; skipped WAVs are named in the toast and their tracks
      read the recording.
- [x] **Remembered per project** (`exportAudio`, optional; older projects open unchanged and get the defaults) and
      **in export presets** (additive fields `audio`, `onlyUsed`, `sfxTrack`, `sfxLayout`; Mix through the existing
      "tracks left out"). Presets run the same WAV job (`src/state/septracks.ts`).
- [x] The browser edition can't write WAVs: the WAV option is disabled there with "Needs the desktop app"; it exports
      link mode.

Tests: `src/export/septracks/m3.test.ts` (layouts with no overlaps on any track, per-kind grouping, single, defaults
and remembered choice, Mix track, mono/stereo, the estimate, the map marker, presets old and new); updated
`sfx.test.ts`, `cinematic.test.ts` (track names, explained in DEVLOG); `tests/e2e/septracks.spec.ts` (default WAV
mode writes one WAV job into `<project>_audio` and the XML points at every WAV; link mode writes none; Mix off and
link remembered; screenshot `test-results/septracks-section.png`); `tests/e2e/sfxboard.spec.ts` updated for the new
default (SFX 1 on, switch it off in the track map → markers only, remembered).

Decisions:
1. "One single SFX track" and the default pack sounds the same way (the prompt asks that nothing overlaps on one
   track either way); they differ in names ("SFX", "SFX 2" vs "SFX 1", "SFX 2").
2. An SFX row's switch turns all SFX tracks on or off together (one switch per lane could drop sounds).
3. The UI lives in `src/ui/septracks/` (where every dialog lives), not `src/export/septracks/`.
4. Toasts now sit behind an open dialog (`src/ui/Toasts.tsx`, `.toasts.behind`). The taller Export dialog put its
   Export button under an old "Auto rough cut done" toast in the real app (the WebDriver smoke caught it: "element
   click intercepted"); Hayden would have hit the same thing. The e2e checks it.

Full-suite fixes after the first M3 run (2 of 13 steps red): `cinematic.spec.ts` expected the intro track's old name
"SFX" (now "SFX · Intro", from the spec); the real-app smoke's export click was covered by a toast (decision 4). The
smoke now also checks the real WAV job end to end: 4 WAVs in `<project>_audio`, no partial file left, each named in
the XML. `editor.spec.ts` "bulk action… never touches fights" saw 5 fights instead of 4 once; it passed 6 of 6 on
repeat and touches nothing M3 changed, so it is a timing flake and was left unchanged (never weakening a test).


## M4 · Final verification — DONE-NEEDS-HAYDEN-CHECK (the Premiere import itself)

- [x] **Too-full drive is caught before anything is written.** `writeWavs` asks the Rust side for the space the WAVs
      need (reused WAVs count nothing) and stops with "Not enough free space on that drive: these WAVs need X and it
      has Y free (Eclipse Slash keeps Z spare)…" shown in the dialog, with "Pick another folder" and "Use only the parts
      I used". Nothing is written.
- [x] **Cancel stops the WAVs.** While the job runs, the footer button reads "Cancel export" and cancels the job; the
      dialog stays open, the toast says "Cancelled. Nothing was exported", and no XML is written.
- [x] **Keyboard only:** arrow keys between the mode radios, Space on "Only the parts I used", Enter on Export (e2e).
- [x] **All three SFX layouts** exported from the real dialog (e2e loops over overlaps / per kind / single).
- [x] **Speed (release build, this container's CPU):** 1 hour × 4 stereo streams → first export **52.7 s**
      (4.15 GB of WAV; target ≤ 120 s), cached re-export **0.00 s** (target ≤ 5 s). Test:
      `cargo test --release --test septracks -- --ignored one_hour` (ignored by default: it builds a 1-hour file).
- [x] Test folders now clean themselves up (`Tmp` guard in `src-tauri/tests/septracks.rs`); earlier runs left ~400 MB
      each in /tmp.
- [x] No change to EDL, CSV or cue-sheet output from this work (`git log` on those exporters shows only Drag Anywhere M1).
- [x] README: "Separate tracks (2.6)" under "Export to Premiere Pro".
- [ ] **Hayden:** import one WAV-mode XML into Premiere Pro and confirm each track is its own lane
      (PREMIERE_IMPORT_CHECK.md). Only Premiere can confirm that; nothing here claims it.

The version bump to 2.6.0 is done once, at the end of Drag Anywhere M4 (it covers both prompts).
