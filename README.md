# Eclipse Slash · LGH Studios

*Formerly Eclipse Slash.* Same app, new name and a new black-and-gold look. Your projects, settings and backups carry
over, and `.firefight` project files still open (new projects save as `.eclipse`).

**A rough-cut editor for long FPS sessions.** Drop in a 1–6 hour OBS recording. Eclipse Slash reads every audio track
separately, finds the fights, the talking, the quiet play and the dead air, and lays the whole session out on a
timeline. Then you cut it down fast, with the keyboard, the mouse, or one clip at a time in Swipe review, and send
it to Premiere Pro.

Everything happens on your PC. No account, and the only time Eclipse Slash goes online is to check for its own updates
(you can turn that off). No cloud AI, no cost. The only model is the local
speech-to-text model for Callout, bundled with the app. Eclipse Slash never changes, moves, renames or deletes your
recordings.

---

## Install

Download from **the releases page**: https://github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/latest

**Installer:** run `Eclipse-Slash_<version>_x64-setup.exe`. It installs for your Windows user only, so it doesn't need
admin. Eclipse Slash then appears in the Start menu. **From then on it updates itself:** a few seconds after it starts,
it checks for a newer version. If there is one, a card in the bottom-left corner shows what's new. Press **Update
now**: Eclipse Slash saves your project, downloads the update, checks its signature, installs it and reopens. **Later**
puts it off until next time; **Skip this version** stops that version being offered. Settings → Updates has the
switch, the version you have, and **Check now**.

**Portable copy:** unzip `Eclipse-Slash-<version>-portable-x64.zip` anywhere you like, for example `E:\Eclipse Slash\`, and run
`Eclipse Slash.exe`. While the file called `portable` sits next to it, Eclipse Slash keeps its cache, backups and settings
in an `Eclipse Slash data` folder beside the exe instead of in AppData.

**Coming from Firefight 1.x?** Eclipse Slash is Firefight's new name; nothing you made is lost. The update (or the
2.0 installer) installs Eclipse Slash, removes the old Firefight app and its shortcuts, and leaves your data alone. The
first time Eclipse Slash opens it moves `%LOCALAPPDATA%\LGH Firefight` to `%LOCALAPPDATA%\LGH Eclipse Slash` (or a
portable copy's `Firefight data` to `Eclipse Slash data`). If something holds a file open it copies and checks
everything instead and leaves the old folder as it was. Your `*.firefight` projects open as before.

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

The installer is bigger than you might expect (about 340 MB more than without Callout) because Callout's two speech
models ship inside it, so nothing is ever downloaded later.

Needs: Windows 10 or 11 (64-bit). WebView2 is already part of Windows 11. No NVIDIA card is needed: video encoding
uses AMD AMF when your PC has it (Radeon 780M on the Beelink SER8), and the CPU otherwise. FFmpeg comes bundled.

## Your first project (2 minutes)

1. **New project**, then **Add recordings**, or drag MKV/MP4 files from Explorer onto the window. Adding a whole
   folder works too.
2. **Check the audio tracks.** Eclipse Slash shows every track with a little waveform and its guess: *Game*, *Mic*,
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

   Clips Eclipse Slash suggests cutting are hatched red. Hover any clip to see *why*: "≈ 14 shot-like sounds, game 18
   dB over its quiet level". These are honest measurements, not kill counts.
5. **Cut it down** in whichever way suits you:
   - **Swipe review** (`R`): one clip at a time.
   - **Tab / Enter / Backspace**: walk through the suggestions.
   - **Auto rough cut** (`Ctrl+Shift+R`): one click, and undoable in one step.
6. **Export** (`Ctrl+E`) → **Premiere Pro**. In Premiere, use File → Import and pick the `.xml` file.

Eclipse Slash autosaves within about a second of every change once the project has a name (`Ctrl+S` the first time).

## How Eclipse Slash decides (and what it will never do)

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

## Callout: edit by the words

Callout writes down what you and your party say, on your PC, and lets you cut the video by cutting the words.
Open it with the **Callout** tab next to the Inspector, or `Ctrl+T`.

**It listens by itself.** After a recording is analysed, Callout transcribes its Mic and Party tracks (or the Mix,
if that's all there is) in the background with the speech engine bundled in Eclipse Slash. It runs on the Radeon's
Vulkan when it can and on the processor otherwise. It's a background job like the others: it waits while you play
video (Settings → Callout → *Pause while I'm playing video*), shows its progress in Jobs, and picks up where it
stopped after a restart. Nothing leaves your PC.

**Two models, both bundled:**
- **Accurate**, the default, the better one.
- **Fast**, roughly three times quicker and a little less exact.

Callout times Accurate on your PC the first time. If it can't keep up at 8× real time, it tells you and switches to
Fast for new recordings. Change this any time in Settings → Callout.

**Reading the words:**
- Each paragraph shows who's talking: **YOU** (Mic), **PARTY**, or **VOICE** (a mixed track).
- Fillers (*um, uh, er, ah, hmm*) are underlined. Words the engine wasn't sure about have a dotted underline:
  double-click one to fix it.
- `[··· 2.6 s]` marks a pause. `[✕ FIGHT 40 s 🔒]` marks a fight. Click either one to go there.
- The word being played lights up and the text follows the playhead. Scroll it yourself and it waits 5 s before
  following again.

**Cutting by the words:**
- Click a word, then shift-click another (or drag) to select. `Delete` cuts those words from the timeline. It's a
  ripple delete, so no gap is left, and the cut goes to the Cut pile.
- Cuts land in the silence around words, never inside one.
- A small `✂ 1.2 s` pill marks the place. Click it, or press `Alt+R` near it, to put the words back. `Ctrl+Z` works as
  always.
- Fights stay protected: if the words you select run through a fight, Callout asks first, exactly like the
  timeline does.

**Clean up** (`Ctrl+Shift+C`) removes long pauses and fillers in one step:
- You choose:
  - *Pauses longer than 1.0 s*: shorten them to 0.3 s, or remove them.
  - *Fillers*: um, uh, er, ah, hmm.
  - Optional chips for "like", "you know", "I mean", "so" and "basically".
  - *Possible fillers*: short sounds with no word.
  - Scope: the whole timeline, the selected clips, or one recording.
- **Preview first.** What would go is struck through in the text, pause chips show what they shrink to
  (`2.6 s → 0.3 s`), and the summary says how much time it saves. Nothing changes until you press **Clean up**.
- **Review each…** walks through them one by one, playing from a second before: `Enter` remove, `Backspace` keep,
  `Tab` skip, `Esc` stop.
- It is **one undo step**, every piece is tagged **AUTO**, and everything removed is in the Cut pile.
- **It never touches a fight, game action or a locked clip.** Fillers said during gunfire stay. The summary tells you
  how many were left alone and why.
- If someone is talking in a silence (talk the engine missed), that pause is left alone too.

**Find** (`Ctrl+F` in the panel) searches the words:
- Use ↑ / ↓ to step through the hits.
- **Tag all hits** puts a tag on every clip where it was said. **Add hits to bin** makes a bin called *Said "…"*.
- The bins' and timeline's own search boxes find spoken words too.

**Elsewhere in the app:**
- The Inspector shows the first words of the selected clip, with **Open in Callout**.
- Swipe cards can show captions (Settings → Callout).
- **⇆ Swipe this** opens Swipe review on the clips you're reading.

**Exports:**
- **SRT subtitles** and a **TXT transcript**, timed to your edit, not the raw recording. Your word fixes are
  included, and speaker names are optional.
- They appear on the Export screen only once there are words.
- The Premiere XML is unchanged by Callout: it describes the same cuts it always did.

**Honest limits:**
- Measured on the test recording: Accurate got 97 % of the words exactly right on the separate Mic track and 100 % on
  Party, and caught 94 % of the fillers (see PERFORMANCE.md). On a single mixed track it is less exact (about 91 %).
- Very quiet mumbles, overlapping voices and in-game voice lines can be missed or wrong. Words it wasn't sure about are
  marked, never hidden.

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

| Callout | |
|---|---|
| `Ctrl+T` | Open / close the Callout panel (`Ctrl+E` stays Export) |
| `Ctrl+Shift+C` | Clean up pauses and fillers… |
| `Alt+R` | Put back the removed words nearest the playhead |
| In the panel: `Delete` / `Backspace` | Cut the selected words (ripple, into the Cut pile) |
| In the panel: `Tab` / `Shift+Tab` | Next / previous filler or long pause |
| In the panel: `Shift+←` / `Shift+→` | Grow the word selection |
| In the panel: `Ctrl+F` | Find words |
| In the panel: double-click a word | Fix it |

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

All of this is saved in the project file (`.eclipse`, or `.firefight` for projects from Firefight 1.x).

## Export to Premiere Pro

**Export → Premiere Pro** writes a Final Cut Pro 7 XML (the format Premiere imports):
- **V1** holds the video.
- **Every audio track** on the timeline gets its own Premiere track, A1…An in the same order (with the usual OBS
  setup: Mix, Mic, Game, Party), each linked to V1. Music, SFX and voiceover tracks you added follow them. A marker
  at the start lists the track names. On the Export screen you can leave a track out of one export, skip empty
  tracks, or send stereo tracks as two mono tracks. (The EDL carries 2 audio tracks; use the XML for all of them.)
- Label colours, notes and markers come across.

**MKV:** Premiere's MKV support is patchy, so the export offers to make a lossless **MP4 copy** first. It is a remux,
not a re-encode. The copy goes next to the original, with the same name and `.mp4`. Eclipse Slash never overwrites an
existing file: if one is already there, it picks a new name.

Also on the Export screen:
- **EDL** (CMX 3600).
- **Markers CSV**: one row per clip, with timecodes, label, intensity, tags and note.
- **SRT subtitles** and **TXT transcript** (once Callout has words): timed to the edit. Premiere imports the SRT as a
  captions track; the check is in PREMIERE_IMPORT_CHECK.md.
- **Quick render**: an MP4 of the rough cut to watch on your phone. It is not for uploading; do the real edit in
  Premiere.

The first time, do the 3-minute check in [PREMIERE_IMPORT_CHECK.md](PREMIERE_IMPORT_CHECK.md).

## Where Eclipse Slash keeps its files

| What | Where (installed) |
|---|---|
| Cache: playable copies, proxies, audio tracks, analysis, thumbnails, Callout's transcripts (`transcript.json.gz`) | `%LOCALAPPDATA%\LGH Eclipse Slash\cache` |
| Project backups: about one a minute while you work, newest 20 per project | `%LOCALAPPDATA%\LGH Eclipse Slash\backups` |
| Crash recovery | `%LOCALAPPDATA%\LGH Eclipse Slash\recovery` |
| Settings and keymap | `%LOCALAPPDATA%\LGH Eclipse Slash\settings.json` |
| Projects | Wherever you save them (`*.eclipse`; older `*.firefight` files open and save in place) |

In the portable copy, all of these are in `Eclipse Slash data\` next to `Eclipse Slash.exe`.

**To clear the cache**, use Settings → Storage → **Clear cache**. It shows how much space the cache uses. You can
also set a size limit there (default 50 GB). Past it, the recordings you used least recently are removed from the
cache first, never the open project's. Clearing only deletes
Eclipse Slash's own cache files. Your recordings and projects are not touched, and anything needed again is simply
rebuilt. Eclipse Slash's file-deleting code refuses any path outside its own folders, and that is enforced by tests.

You can also open **File → Backups** to restore any backup.

## Privacy

Eclipse Slash makes one kind of network request: the update check, and only if you leave it on (Settings → Updates).
- It asks the public releases page on GitHub for `latest.json`, the newest version's number, notes and signature. It
  sends nothing of yours: no projects, recordings, file names or words. GitHub sees an ordinary download request.
- An update downloads only when you press **Update now**, and installs only if it's signed with LGH Studios' key
  (built into the app; only the build system holds the private half) for the exact version it claims. A changed
  file, another key, or an older build passed off as newer is refused, and nothing is installed.
- The check runs in the app's Rust side with the address fixed in the build. The window itself still can't reach
  the internet.
- No telemetry and no web fonts (the fonts are bundled).
- Callout's speech engine and both models are inside the app. They run on your PC, and the words stay in your cache
  and project file.
- The app's Content Security Policy blocks every outside address.
- Video is served to the window by a tiny server that listens on `127.0.0.1` only.

Tests check all of this on every build, including the real updater refusing tampered, wrongly signed and relabelled
builds.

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
