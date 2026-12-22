# Music Board: progress

Prompt: `docs/MUSIC_BOARD_PROMPT.md`. Branch: `music-board` (a push to `main` publishes a release, so the work stays here until Hayden ships it).
Found version: 2.8.0 (commit 936a9d8). Target: 2.9.0, bumped once at the end.

**Resume here:** nothing left to build. Version bumped once, 2.8.0 → **2.9.0**. Not published: Hayden ships it himself (merging `music-board` into `main` and pushing makes CI publish it).

- [x] M0 Recon, baseline, progress file, DEVLOG mapping
- [x] M1 Music library, hit map
- [x] M2 Elims: marks, sound finder, fallback guess, review strip, honesty rule
- [x] M3 Mood matching, Elim Sync (Natural, Drop only, Soft), the hand, preview with ducking, Music track (**Stop point A**)
- [x] M4 Tight sync, sync detail, `[` `]`, out of sync + Re-sync, taste
- [x] M5 Export: song clips, rendered WAV, markers, cue sheet, credits, goldens (**Stop point B**)
- [x] M6 Polish, copy deck, shortcuts, accessibility, motion, performance, docs, version bump, report

## Design (decided at M0)
- Project data, all optional: `p.music = { trackId?, elims[], cues[], picks{rangeId: {rejected, vibe, none, hand(stripped on save)}} }`; `AudioClip.musicCueId?`.
- Song identity: `hash` = cache `contentId` (Hayden's edits are kept by it), `key` = cache fingerprint key, so the analysis (`music.json`) is shared with Cinematic Open.
- Library scan and elim finder are job-queue kinds (`music`, `elims`) that only run when nothing else is waiting, like the shot finder.
- The worker gets beat grids lazily (`music_grids`), never the waveforms, so the library list stays small.
- Song pieces start on whole sequence frames in the timeline AND in the song (`songInF`), so XML rounding can't move a hit.
- Tight: every splice ENTERS on a bar line. The outgoing side is cut where the next section must start: with a steady tempo, whole-beat jumps on both sides can never fix an elim that is half a beat off (§8's own test), so this is the only reading that can work. Clean bar-to-bar jumps are preferred whenever they land the elim.
- Songs are decoded by FFmpeg from the start and trimmed (`atrim`), so preview, render and analysis share one timeline even for VBR MP3.
- The program player doesn't play Hayden's own tracks (recordings only, since 1.2). Music Board brings a player for its Music track; other free tracks behave as before.
- Own dealing code (not deal.ts): SFX families are a hard rule there, but a music library is often one folder, so "one song per folder" must be soft.
- Out of sync: a cue stores which song time each elim landed on; if a later edit changes that by more than a frame, it says so.
- Possible elims are worked out again each time and never saved; only Hayden's marks, confirms and "not an elim" answers are in the project. Possible crosshairs only show once Music Board is in use (a music folder, a taught sound or a first mark), so nothing changes on screen for someone who never opens it.
- The finder only listens to a track whose role is "game". The guess is only used for recordings the finder has no result for. A finder match is dropped when voice bleed covers 5 of its 8 frames.
- Allowing comedy sounds on a protected clip (SFX Board) does not allow hype music there: that is its own click.
- Ranking runs in a worker. What he taught by keeping and swapping is frozen while he works on one range and vibe, so cards never reshuffle under him.
- A kept song starts at -6 dB (clip gain), and the preview plays at the same level.
- "Song clips" export cuts straight on the bar line; the 10 ms crossfade is in the preview and the rendered WAV only.
- A hand edit on the Music track marks the song "edited by you" and Music Board leaves it alone. All its clips gone = the kept song is removed.

## M1 to M4 check (one tree, all four together)
Green: types, lint, unit tests, all 115 Rust tests, 108 of 108 browser tests (9 new), pipeline and speech truth. The real-app smoke needs a release build and runs alone at M6.
Elim finder on the generated game track: 97 % found, 0 wrong in 20 minutes, about 100x real time (debug build).

## M5 check
Green: types, lint, 723 unit tests (golden exports without music byte-identical; new goldens with music), 116 Rust tests, 109 of 109 browser tests, 3 of 3 web-edition tests. `scripts/e2e-shards.sh` runs the browser tests in two parts at once.

## M6 check (final tree)
Green: types, lint, 724 unit tests, 117 Rust tests, 56 truth tests, pipeline and speech truth, 3 of 3 web-edition tests, 108 of 109 browser tests, the older real-app check (13 + 8 + 10 steps) and the new real-app Music Board check (8 steps: folder, elims by E, cards, hear, keep, save, both Premiere modes, cue sheet, credits). The 7 test recordings and every test song are byte-identical by SHA-256.
**Red on this machine: `perf.spec.ts` "Callout on a 60,000-word timeline"**: the slowest 5 % of scroll frames took 50 ms, the limit is under 50. Not from Music Board: the untouched 2.8.0 build failed it 3 of 3 the same day on the same machine, M5 failed 2 of 3 and this tree 3 of 3, with about the same number of slow frames (37; 27 to 34; 27 to 41). It passed here at M0 and M5. The test and its limit are unchanged; look at it again if it's red on another machine. **It was red on GitHub too, which stopped the first release run. Fixed since: 16.8 ms (DEVLOG, "2.9 Callout scrolling").**
Older tests changed only for the version number, the new optional `board_music` field (plus added checks), one safety note's wording and the test port. No network calls were added.

## Baseline (M0, 2.8.0, before any change)
Green: types, lint, 589 unit tests in 51 files, all Rust tests, Callout speech truth (mic 2.9 % word errors, party 0 %), truth tests (56), 99 of 99 browser tests, 3 of 3 web-edition tests, web build. Fixture recordings byte-identical by SHA-256.
Real-app smoke: phases 1 and 2 passed; phase 3 (SFX Board + Cinematic Open) timed out after 4 steps, waiting for the Premiere XML while I was compiling Rust on the same machine. Run again alone on the same unchanged 2.8.0 build, phase 3 passed in full (10 steps, about 13 minutes including a software 1080p60 render). An earlier version of this note said "all green", which was wrong.
Known flaky from earlier sessions (none failed this time): Rust `analysis_waits_for_audio_and_priorities_hold`, a Callout timing test, `sfxboard.spec.ts` "G opens ideas".
