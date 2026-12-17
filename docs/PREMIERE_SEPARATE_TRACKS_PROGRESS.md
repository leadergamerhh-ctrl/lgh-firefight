# Premiere Separate Tracks — progress (code name `septracks`)

Hayden's words: "When I'm transferring it over to Premiere Pro, I want all of the audio tracks to be separated, not
all of them into one, including the sound effects too."

Commits are named `septracks: Mx …`. No release is published; the version is bumped once, at the end (with Drag
Anywhere, in the unreleased 2.6 branch).

| Milestone | Status |
|---|---|
| M0 · Recon + diagnosis | DONE |
| M1 · WAV extraction | NOT STARTED |
| M2 · XML in both modes + checker + golden files | NOT STARTED |
| M3 · SFX tracks, names, Export dialog section (Stop point A) | NOT STARTED |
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
