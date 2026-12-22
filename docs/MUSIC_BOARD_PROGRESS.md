# Music Board: progress

Prompt: `docs/MUSIC_BOARD_PROMPT.md`. Branch: `music-board` (a push to `main` publishes a release, so the work stays here until Hayden ships it).
Found version: 2.8.0 (commit 936a9d8). Target: 2.9.0, bumped once at the end.

**Resume here:** first unticked milestone below; the design notes say how the parts fit together.

- [x] M0 Recon, baseline, progress file, DEVLOG mapping
- [ ] M1 Music library, hit map
- [ ] M2 Elims: marks, sound finder, fallback guess, review strip, honesty rule
- [ ] M3 Mood matching, Elim Sync (Natural, Drop only, Soft), the hand, preview with ducking, Music track (**Stop point A**)
- [ ] M4 Tight sync, sync detail, `[` `]`, out of sync + Re-sync, taste
- [ ] M5 Export: song clips, rendered WAV, markers, cue sheet, credits, goldens (**Stop point B**)
- [ ] M6 Polish, copy deck, shortcuts, accessibility, motion, performance, docs, version bump, report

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

## Baseline (M0, 2.8.0, before any change)
All green: types, lint, 589 unit tests in 51 files, all Rust tests, Callout speech truth (mic 2.9 % word errors, party 0 %), truth tests (56), 99 of 99 browser tests, 3 of 3 web-edition tests, real-app smoke (13 steps). Fixture recordings byte-identical by SHA-256.
Known flaky from earlier sessions (none failed this time): Rust `analysis_waits_for_audio_and_priorities_hold`, a Callout timing test, `sfxboard.spec.ts` "G opens ideas".
