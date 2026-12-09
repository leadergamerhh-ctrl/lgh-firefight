# Firefight · LGH Studios

**A rough-cut editor for long FPS sessions.** Drop in a 1–6 hour OBS recording. Firefight reads every audio track
separately, finds the fights, the talking, the quiet play and the dead air, and lays the whole session out on a
timeline. Then you cut it down fast, with the keyboard, the mouse, or one clip at a time in Swipe review, and send
it to Premiere Pro.

Everything happens on your PC. No account, no internet, no AI, no cost. Firefight never changes, moves, renames or
deletes your recordings.

---

## Install

**Installer:** run `Firefight_1.0.0_x64-setup.exe`. It installs for your Windows user only, so it doesn't need
admin. Firefight then appears in the Start menu.

**Portable copy:** unzip `Firefight-1.0.0-portable-x64.zip` anywhere you like, for example `E:\Firefight\`, and run
`Firefight.exe`. While the file called `portable` sits next to it, Firefight keeps its cache, backups and settings
in a `Firefight data` folder beside the exe instead of in AppData.

**Or use it in a browser:** the browser edition at https://claude.ai/artifact/6nYdqSd8rtxN9tBfVDWHtC is the same
interface working on your own recordings. Press **Add recordings** (or drop files on the window) and pick your OBS
MP4 or MKV files. The page reads them where they are: nothing is uploaded, copied or changed. It splits OBS's
separate tracks (Game, Mic, Party), runs the same analysis as the desktop app, and then review, Auto rough cut and
exports work as normal. What's different in the browser:
- it's slower than the desktop app: an hour of 1080p60 takes a few minutes to analyse, and longer when OBS's
  keyframe interval is left on "auto";
- the video has to be one the browser can play: H.264 always works; HEVC works where the PC has hardware support,
  and otherwise the analysis still runs but the picture won't play;
- analysis is kept in the browser's storage, but after a page reload you pick the recordings again (browsers don't
  remember file access). Picking all of a project's files at once reconnects every one;
- XML and EDL downloads arrive inside a small .zip, because the page can only hand over common file types;
- Quick render and MP4 copies need the desktop app.

Needs: Windows 10 or 11 (64-bit). WebView2 is already part of Windows 11. No NVIDIA card is needed: video encoding
uses AMD AMF when your PC has it (Radeon 780M on the Beelink SER8), and the CPU otherwise. FFmpeg comes bundled.

## Your first project (2 minutes)

1. **New project**, then **Add recordings**, or drag MKV/MP4 files from Explorer onto the window. Adding a whole
   folder works too.
2. **Check the audio tracks.** Firefight shows every track with a little waveform and its guess: *Game*, *Mic*,
   *Party* or *Mix*. Fix any wrong guess and press OK. It remembers that track layout, so the next recording from
   the same OBS setup skips this step.
3. **Watch the chips** on each recording: READING → PLAYABLE → ANALYSING → READY. You can play and scrub as soon as it
   says PLAYABLE, usually within seconds. MKV files get a quick video-only copy in the cache, made without
   re-encoding.
4. **Read the timeline.** Every clip has a label:
   - ✕ **FIGHT** (orange), protected.
   - ✦ **TALK** (cyan).
   - ⌖ **QUIET PLAY** (violet).
   - ◌ **DOWNTIME** (slate).
   - ··· **DEAD AIR** (dark).
   - **?** **UNSURE** (grey).

   Clips Firefight suggests cutting are hatched red. Hover any clip to see *why*: "≈ 14 shot-like sounds, game 18
   dB over its quiet level". These are honest measurements, not kill counts.
5. **Cut it down** in whichever way suits you:
   - **Swipe review** (`R`): one clip at a time.
   - **Tab / Enter / Backspace**: walk through the suggestions.
   - **Auto rough cut** (`Ctrl+Shift+R`): one click, and undoable in one step.
6. **Export** (`Ctrl+E`) → **Premiere Pro**. In Premiere, use File → Import and pick the `.xml` file.

Firefight autosaves within about a second of every change once the project has a name (`Ctrl+S` the first time).

## How Firefight decides (and what it will never do)

**Labels** come from the audio:
- Talking is found on the Mic and Party tracks.
- Game action is found on the Game track: shot-like sounds, rumbles, and loud passages measured against that
  session's own quiet level.
- The picture adds still and menu-like screens, and low motion.

Fights closer than 8 s join into one. Each fight gets a 2 s lead-in and a 2.5 s tail. Talk that starts within 6 s of
a fight ending is marked ★ REACTION. Every cut point is placed at least 0.5 s from a shot-like sound and outside a
spoken word. Settings → Analysis has presets (FPS, the default; Battle royale; Chill) and every threshold. Changing one
re-labels instantly, without re-reading the audio.

**Suggestions:**
- KEEP for FIGHT, TALK and ★ REACTION.
- CUT for DOWNTIME and DEAD AIR.
- No suggestion for QUIET PLAY and UNSURE, because you decide those.

**Auto rough cut** does exactly the suggestions, in one undo step:
- Keeps fights, talk and reactions.
- Cuts downtime and dead air.
- Handles QUIET PLAY and UNSURE the way you chose in Settings. By default it keeps QUIET PLAY and leaves UNSURE
  for you (the Battle royale preset leaves QUIET PLAY too).

Every decision it makes carries an **AUTO** chip. `Ctrl+Tab` jumps between them. It skips any clip you've already
touched or locked.

**Swipe review** shows every clip in timeline order. Filters (labels, tag, search) and "skip clips shorter than…"
narrow the deck.

| Swipe | Key | What happens |
|---|---|---|
| → keep | `→` | The clip is kept and locked |
| ← cut | `←` | The clip ripples to the Cut pile |
| ↑ star | `↑` | The clip is kept, locked and starred |
| ↓ later | `↓` | The clip is marked for later |

You can swipe with the keys, by dragging the card past 30 % of its width, with a two-finger trackpad swipe, or with a
gamepad. Each swipe is one undo (`Backspace` / `Ctrl+Z`).

**Fights are protected.** No suggestion, bulk action, Auto rough cut or filter will ever cut a FIGHT clip. You can
still cut one by hand: in Swipe review, a fight bounces back on the first ← and a second ← within 3 s cuts it. On the
timeline, a delete asks once. Both are logged.

Nothing is ever really thrown away. Cuts go to the **Cut pile**, where one click puts them back.

## Keyboard map

Premiere-style defaults. Every key can be rebound in Settings → Keys, which warns about clashes and has Reset. Press
`?` in the app for this list.

| Playback | |
|---|---|
| `Space` | Play / pause |
| `J` / `K` / `L` | Reverse / stop / forward. Press `J` or `L` again for 2×, 4×, 8×. Hold `K` with `J`/`L` to creep at ¼ speed |
| `←` / `→` | One frame back / forward (`Shift`: 10 frames) |
| `↑` / `↓` | Previous / next edit point |

| Editing | |
|---|---|
| `I` / `O` / `X` | Mark in / mark out / mark the clip under the playhead |
| `Ctrl+Shift+X` | Clear in and out |
| `Ctrl+K` | Split at the playhead |
| `V` / `C` | Selection tool / razor tool |
| `Q` / `W` | Ripple-trim the start / end to the playhead |
| `Delete` | Lift (leaves a gap) |
| `Shift+Delete` | Ripple delete (the selected clips, or the marked in–out range) |
| `Alt+←` / `Alt+→` | Move the clip one place left / right |
| `Alt+,` / `Alt+.` | Nudge one frame |
| `,` / `.` | Insert / overwrite the source monitor's marked range at the playhead |

| Timeline | |
|---|---|
| `Ctrl+A` / `Ctrl+Shift+A` | Select all / none |
| `=` / `-` / `\` | Zoom in / out / to fit |
| `M` | Marker |
| `S` | Snapping on/off |

| Review | |
|---|---|
| `Tab` / `Shift+Tab` | Next / previous suggestion |
| `Ctrl+Tab` | Next AUTO decision |
| `Enter` / `Backspace` | Accept / reject the suggestion (Backspace lifts a clip that has none) |
| `Ctrl+L` | Keep and lock |
| `T` | Trim to the action |
| `F` | Fight reel: play only the fights |
| `R` | Swipe review |
| `Ctrl+Shift+R` | Auto rough cut… |
| `1`–`8` | Tag (★ Select, Funny, Clutch, Fail, Cinematic, Hook, Ending, Maybe) |

| App | |
|---|---|
| `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`) | Undo / redo |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / save as |
| `Ctrl+O` / `Ctrl+Alt+N` | Open / new project |
| `Ctrl+I` / `Ctrl+E` | Add recordings / export |
| `Ctrl+B` / `F2` | New bin / rename |
| `Ctrl+P` | Command palette |
| `` ` `` | Maximise the panel under the mouse |
| `?` | Keyboard shortcuts |

## Organising

- **Tags:** keys `1`–`8`, editable in the bin.
- **Bins:**
  - Recordings, Selects ★ and Cut pile are built in. `Ctrl+B` makes your own.
  - Drag a bin's tab to reorder it, or press `Alt+←/→` on it.
- **Drag and drop:** drag clips from a bin onto the timeline, where they insert at the nearest edit point. Drag
  timeline clips onto a bin tab to file them.
- **Filters:** labels, tag and text search, in the bin and on the timeline. On the timeline, clips that don't match
  are dimmed.
- **Group by tag** lays the bin out in story order: Hook, your other tags, untagged, Ending. **Send to timeline**
  appends the clips in that order.
- **Notes:** any clip can carry a note, and notes become Premiere markers.

All of this is saved in the `.firefight` project file.

## Export to Premiere Pro

**Export → Premiere Pro** writes a Final Cut Pro 7 XML (the format Premiere imports):
- **V1** holds the video.
- **A1** is Game, **A2** is Mic and **A3** is Party, each linked to its own source track.
- Label colours, notes and markers come across.

**MKV:** Premiere's MKV support is patchy, so the export offers to make a lossless **MP4 copy** first. It is a remux,
not a re-encode. The copy goes next to the original, with the same name and `.mp4`. Firefight never overwrites an
existing file: if one is already there, it picks a new name.

Also on the Export screen:
- **EDL** (CMX 3600).
- **Markers CSV**: one row per clip, with timecodes, label, intensity, tags and note.
- **Quick render**: an MP4 of the rough cut to watch on your phone. It is not for uploading; do the real edit in
  Premiere.

The first time, do the 2-minute check in [PREMIERE_IMPORT_CHECK.md](PREMIERE_IMPORT_CHECK.md).

## Where Firefight keeps its files

| What | Where (installed) |
|---|---|
| Cache: playable copies, proxies, audio tracks, analysis, thumbnails | `%LOCALAPPDATA%\LGH Firefight\cache` |
| Project backups: about one a minute while you work, newest 20 per project | `%LOCALAPPDATA%\LGH Firefight\backups` |
| Crash recovery | `%LOCALAPPDATA%\LGH Firefight\recovery` |
| Settings and keymap | `%LOCALAPPDATA%\LGH Firefight\settings.json` |
| Projects | Wherever you save them (`*.firefight`) |

In the portable copy, all of these are in `Firefight data\` next to `Firefight.exe`.

**To clear the cache**, use Settings → Storage → **Clear cache**. It shows how much space the cache uses. You can
also set a size limit there (default 50 GB). Past it, the recordings you used least recently are removed from the
cache first, never the open project's. Clearing only deletes
Firefight's own cache files. Your recordings and projects are not touched, and anything needed again is simply
rebuilt. Firefight's file-deleting code refuses any path outside its own folders, and that is enforced by tests.

You can also open **File → Backups** to restore any backup.

## Privacy

Firefight makes no network requests at all:
- No telemetry, no update checks, and no web fonts (the fonts are bundled).
- The app's Content Security Policy blocks every outside address.
- Video is served to the window by a tiny server that listens on `127.0.0.1` only.

Tests check all of this on every build.

## For developers

```
npm ci
bash scripts/setup-linux-dev.sh        # Linux: link system FFmpeg as the sidecars
powershell -File scripts\fetch-ffmpeg.ps1   # Windows: pinned FFmpeg 9.1 with AMD AMF, SHA-256 checked
npm run tauri dev
```

To run every test, use `bash scripts/test-all.sh` (Linux) or `powershell -ExecutionPolicy Bypass -File
scripts\test-all.ps1` (Windows). These cover:
- types and lint;
- unit and property tests;
- Rust tests, including a real FFmpeg pipeline on generated recordings and a file-safety audit;
- ground-truth labelling on synthetic sessions;
- the Playwright UI tests;
- the browser edition on the fixture recordings (real decoding in Chromium);
- a SHA-256 check that no test recording changed.

The browser edition: `npm run build:web` (output in `dist-web/`, published as a claude.ai artifact). Its tests,
`npx playwright test -c playwright.web.config.ts`, pick the fixture recordings through the file chooser and check
the browser's own labels against the ground truth and the desktop pipeline.

`npm run tauri build` makes the installer. CI (`.github/workflows/ci.yml`) builds it on Windows, together with the
portable zip.

See also:
- [PERFORMANCE.md](PERFORMANCE.md): measured speeds.
- [DEVLOG.md](DEVLOG.md): decisions and deviations.
- [THIRD_PARTY.md](THIRD_PARTY.md): bundled software and licences.
