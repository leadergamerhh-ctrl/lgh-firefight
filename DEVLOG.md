# Firefight dev log

How Firefight was built: the milestones, the decisions, and every place it deviates from the master prompt.

## Milestones

| | What | State |
|---|---|---|
| D0 | Scaffold: Tauri 2 + React 18 + TypeScript strict + Vite, Night Drop design tokens, bundled fonts, strict CSP, CI | Done. The Windows build runs on CI only (see Blockers) |
| D1 | Synthetic test recordings with ground truth: 4-track MP4, 4-track MKV, 3-track HEVC, mix-only, 60-minute 1080p60 | Done |
| D2 | Rust media pipeline: fingerprint → probe → playable (direct or video-only remux) → per-track audio → proxy, job queue, cache, relink, loopback range server | Done |
| D3 | Rust analysis (loudness, transients, voice, motion, still-screen) + TypeScript classifier in a Web Worker | Done |
| D4 | Edit model: frame-accurate ops, one-step undo for every batch, suggestions, Auto rough cut, Cut pile, fight protection | Done |
| D5 | Editor UI: start screen, bin, source and timeline monitors, canvas timeline, inspector, settings, rebindable keys | Done |
| D6 | Swipe review: keys, drag, trackpad, gamepad, 3 preloaded players, fight bounce | Done |
| D7 | Organising (tags, bins, filters, drag and drop, story grouping), projects, autosave, backups, crash restore, exports | Done |
| D8 | Tests, safety audit, performance, packaging, docs | Done, except the parts that need Windows hardware (see Blockers) |
| C0 | Callout's speech engine: whisper.cpp v1.9.6 built as two sidecars (Vulkan, processor), two bundled models with SHA-256 checks | Done. The Vulkan build runs on CI only; its speed on the 780M is a Hayden check |
| C1 | Spoken test recording with exact ground truth for every word, filler and pause (voiced at test time, never shipped) | Done |
| C2 | Rust transcription job: talk-only chunks, resumable, Vulkan → processor fallback, DTW word timing checked against the audio, hallucination guards | Done |
| C3 | Callout core: ripple word deletes, Clean up planner, search, captions, SRT/TXT, project format 3 (adds fields only) + property tests | Done |
| C4 | Callout panel and its hooks into the Inspector, Swipe review, bins, timeline search, export and settings | Done |
| C5 | Byte-identical exports, Callout UI + perf tests, real-app Callout smoke, helpers end with the app, Windows build fix, docs | Done. CI green on Windows (tests, installer, portable; Callout truth on Windows) and Linux (full suite incl. real-app smoke). SER8 checks below |
| T1 | Every audio track (add-on part 1 of 2): every OBS track on the timeline and in Premiere, any number; track table, Tracks dialog (Include, target track, names, saved layouts), track headers, old-project banner, own tracks for music/SFX with sync lock, Premiere XML with one track per timeline track | Done in code and tests; the Premiere import of 4+ tracks is a Hayden check. "Make it yours" (§4 customisation) is done in 2.2 (entry 41) |
| K1–K5 | "Make it yours" (tracks add-on §4): Settings search + 16 sections with Reset per section, workspaces (Alt+1…9), accent + contrast warning, label names/colours, 18 quick tags, detection presets (per OBS layout), Clean up presets + filler words, Swipe options, track templates + role colours + default sync lock, export presets (Ctrl+Shift+E), keymap search/import/export, defaults, Backup & move; 2.2.0 | Done in code and tests (unit, Rust, e2e). How it feels on the SER8 is a Hayden check |
| 2.3 | Any tag can have any quick key (picking a taken key swaps the two; Swipe review's 1–8 follow it), New project from template (start screen + File menu), an 8-track Tracks dialog test and a settings-survive-restart test; 2.3.0 | Done in code and tests (unit, e2e). Remapping every swipe direction and managing OBS layouts in Settings are not done (lower priority, Hayden to decide) |
| U1 | Self-updating: signed updates from the public installers repo, update card with What's new, Settings → Updates, 1.1.<build> versions, release job | Done in code and tests (real updater refuses tampered, wrongly signed, unversioned and relabelled builds). Publishing waits on Hayden's three one-time steps (Blockers) |

## Decisions and deviations from the master prompt

Each entry gives what changed and why.

1. **Motion is sampled on keyframes.** Motion and still-screen detection read the picture on keyframes (with OBS
   defaults, about every 2 s) rather than decoding every frame. A full decode of a 6-hour 1080p60 file on the
   SER8's CPU would take longer than the session itself. Still and menu screens last seconds, so keyframes catch
   them. Audio still decides fights and talk.

2. **The mic-bleed guard runs in TypeScript.** Game sound leaking into the mic is spotted in the classifier
   (`src/analysis/bleed.ts`), not in Rust. That way it re-runs instantly when Hayden reassigns track roles, and the
   audio isn't read again.

3. **Backups are throttled.** A project backup is written about once a minute while editing (and on every manual
   save), keeping the newest 20 per project. A backup on every keystroke would churn the disk for no benefit.
   Autosave to the project file itself still happens within about a second.

4. **Calibrate has a guard.** "Calibrate from this clip" refuses a clip that is too short or has no game track,
   rather than producing nonsense thresholds.

5. **Chips appear in a fixed order on clips:** label, AUTO, KEPT, LATER, then ★ at the right edge. A consistent order
   is quicker to scan than one that changes per clip.

6. **Fight padding stops at talk.** The 2.0 s lead-in and 2.5 s tail never extend into neighbouring talking, so a
   fight's padding can't swallow the start of a sentence that belongs to the TALK clip.

7. **The low-motion threshold (`LOW_MOTION_DIFF`) is 2** (mean frame difference, 0–255 scale), tuned on the
   fixtures. Low motion alone never makes DOWNTIME: the game track must also be near its quiet level.

8. **The Premiere XML checker has two relaxations.** It accepts sequences mixing source frame rates (Premiere
   conforms them), and it accepts MKV sources only after the MP4-copy offer has been shown and declined. MKV can
   import, just unreliably, so it is Hayden's call.

9. **HEVC waits for the proxy.** WebView2 can't decode HEVC without a paid Windows extension, so HEVC recordings
   become playable when their H.264 proxy is ready. H.264 MP4 plays from the original at once. MKV plays from an
   instant video-only remux in the cache.

10. **Clear in/out is `Ctrl+Shift+X`.** Premiere's `Ctrl+Shift+X` matches; a bare `X` is "mark clip", as in
    Premiere.

11. **Drag and drop inside the app is pointer-based.** Tauri's file drop (needed for dragging recordings in from
    Explorer) turns off HTML5 drag-and-drop in WebView2. Dragging clips between bins and the timeline is therefore
    done with pointer events (`src/ui/dnd.ts`), which also gives a nicer ghost and works identically in tests.

12. **Recordings with the same track layout change together.** The Tracks dialog applies a role change to every
    recording in it with the same layout (same track count and titles). Without this, two recordings from the same
    OBS profile could be given conflicting roles in one import, and the remembered layout would depend on which was
    edited last.

13. **Tracks dialog only for new layouts.** After the first time, a remembered layout is applied silently with a toast
    ("Used your saved track roles for …"). The dialog still opens from the recording's **Tracks** button in the bin.

14. **The timeline has level of detail.** Clips narrower than 8 px are drawn as plain colour bars. Measured: with
    all 1,200 clips of a long edit on screen, a draw went from 20 ms to 2 ms (see PERFORMANCE.md).

15. **Portable mode.** The portable zip contains a `portable` marker file. While it exists, the cache, backups and
    settings live in `Firefight data\` beside the exe. Without the marker, the same exe behaves like the installed
    app.

16. **"Shot-like sounds", never kills.** Evidence text always reads "≈ N shot-like sounds" plus loudness above the
    session's quiet level. There is no kill or elimination detection, because audio can't prove one.

17. **Picker stand-ins for the real-app smoke test.** WebDriver can't click through native Open/Save dialogs, so when
    `FIREFIGHT_TEST_PICK` / `FIREFIGHT_TEST_SAVE_DIR` are set the pickers return those instead
    (`scripts/gui-smoke.mjs`). Unset, nothing changes. They only redirect choices Hayden would otherwise make in a
    dialog; every write still goes through the same guards.

18. **Filmstrip sheets are decoded off the main thread** (`createImageBitmap`) before their first draw. Without
    this, a sheet scrolling into view could stall one frame for 12–30 ms.

19. **Line endings are pinned** (`.gitattributes`). The repository is LF, and Windows PowerShell scripts are CRLF.
    The golden export files are kept byte for byte, because the EDL is CRLF on purpose. The first Windows CI run
    failed because Git converted the golden XML and the safety audit's source reads to CRLF. The audit now also
    normalises line endings itself.

20. **CI frees runner disk space first.** Firefight's own guard pauses video jobs when the cache drive has under
    5 GB free. A stock GitHub runner is that full after the toolchains are installed, so on the first CI run the
    real-app smoke test sat at "waiting". The guard is right; the runner was simply full.

21. **Tiny clips are drawn in colour batches.** At full zoom-out most clips are under 8 px wide. Their bars, and the
    overview strip, are now gathered by colour and filled once per colour. This brought the CI runner's zoomed-out
    p95 from 8.9 ms (over the 8 ms limit) to about 4 ms.

22. **The timeline repaints only when what it draws changes.** It used to repaint on every store change, including
    messages closing and job progress. The timeline is now memoised and filters store changes. The perf test asserts
    **zero** repaints in 5 idle seconds, and idle busy time fell from 1.7 % to 0.27 %.

23. **A browser edition that works on Hayden's own recordings** (replaces a short-lived demo with sample clips).
    `npm run build:web` builds the same UI against `src/backend/browser.ts`, published at the old Highlight
    Director artifact link. Nothing is uploaded: files are read in place with `Blob.slice`.
    - **Reading files:** small MP4 (plain, fragmented, hybrid) and Matroska readers index every frame
      (`src/webmedia/`). Checked against FFprobe on every fixture: same positions, sizes, times and keyframes.
    - **Separate OBS tracks:** each track becomes its own audio-only MP4 made of a header plus slices of the
      original file (no copy). FFmpeg decodes each one to the same samples as the original track. A slice runs
      on across small gaps (up to 4 MB of the other tracks' data), so a track is a few large slices. One slice per
      frame froze the page for 36 s on a 6-minute file, because opening a Blob costs about 0.1 ms per part.
    - **Analysis:** the Rust analysis is ported to TypeScript (`src/analysis/measure.ts`). On FFmpeg's 8 kHz
      samples it matches the Rust lanes within 0.05 dB, with ≥ 99.5 % identical voice, hit and boom frames. In
      the browser, WebCodecs decodes the audio and a windowed-sinc resampler stands in for FFmpeg's; that path is
      tested too. Video keyframes (or 2 frames a second when keyframes are sparse, as on the desktop) give motion
      and the filmstrip. It all runs in a worker; background reading waits while a clip plays.
    - **Same keys as the desktop app:** the fingerprint (size + first/last MB + file time) is computed the same
      way, so a recording has the same key in both. Tested against the desktop CLI's import output.
    - **Persistence:** analysis, filmstrips and frame indexes go in IndexedDB. Projects and settings use
      localStorage, and Save downloads the `.firefight` file. Browsers drop file access on reload, so recordings
      come back offline, with their analysis. The relink dialog explains this, matches by content, and
      reconnects every other offline recording picked at the same time.
    - **Limits, stated in the app:** the video must be one the browser can play. When it can't (e.g. HEVC with
      no hardware support), the analysis still runs and a job message says why the picture won't play. Quick
      render and MP4 copies need the desktop app.
    - **Tests:** the browser suite (`tests/web/`) picks the fixtures through the real file chooser. It waits for
      READY, reads the lanes the page stored, and checks the ground truth plus ≥ 95 % label agreement with the
      desktop pipeline. It also covers the Game track's own audio file playing, Auto rough cut, the downloaded
      XML, and reload + relink without re-analysis.

24. **Callout's panel key is `Ctrl+T`.** `Ctrl+E` is already Export (and stays so). T for *transcript*; it was free in
    the default keymap and is rebindable like every other key. Clean up is `Ctrl+Shift+C`; putting words back is
    `Alt+R` (plain `R` is Swipe review).

25. **Two bundled models, chosen by measurement.** *Accurate* is whisper small.en (quantised, 190 MB) and *Fast* is
    base.en (148 MB). Larger models would not keep up on the SER8 while it also records and plays. Both are fetched
    at build time and refused unless their SHA-256 matches; the installed app checks they're present (not re-hashing
    340 MB at every start). Callout times Accurate on the PC once and moves new recordings to Fast below ×8.

26. **Only talk is sent to the model.** Firefight's voice lane already knows where talk is, so only those stretches
    (padded, merged, ≤ 30 s chunks) are transcribed. Silence and gunfire never reach the model, which is faster and
    removes the most common hallucinations (words invented over noise). Guards also drop words with no voice under
    them, repeated phrases and absurd durations, and count what they dropped.

27. **Word times come from DTW, checked against the audio.** whisper.cpp's token times drift by up to 2 s. The DTW
    alignment is snapped to the voice onset and the last loud 10 ms frame: mean error 12 ms at word starts and
    16 ms at ends on the test recording. Cuts are placed in the silence between words with a 40 ms margin.

28. **Callout's words are extra TALK evidence, never fight evidence.** After the classifier has made its segments,
    words split non-fight, non-talk stretches into TALK pieces. Fight segments are byte-identical with and without
    words (truth tests on three recordings).

29. **Projects: format 3 adds fields only.** Word fixes (`wordEdits`) and the cut reasons are new fields; nothing
    existing changes meaning. The first save of an older project writes a backup of the old file first. The words
    themselves live in the cache (`transcript.json.gz`), not the project, so projects stay small.

30. **Clean up finds pauses as the timeline plays them.** The first planner looked for silence inside one clip at
    a time. But the analysis already gives a long silence its own QUIET clip between two TALK clips, so on real
    recordings it found **0 pauses**. A pause is now the gap between two words on the timeline, cut as one item
    (one question in Review each) across every clip it crosses. A gap that runs through a fight is not a pause (the
    panel shows the fight there). Regression test included.

31. **Clean up is linear on long sessions.** On a 60,000-word timeline the first version took 8.8 s to plan and 24 s
    to apply. It now plans in 0.23 s and applies in 0.45 s: pauses jump to their clips by binary search, and applying
    is one pass that splits each clip exactly as the razor does. The four property tests (fights untouched, exact
    undo, text = timeline, no cut inside a word) pass at 800 random runs each.

32. **The browser edition shows Callout but can't transcribe.** The speech engine is a native program; running it in
    a page would mean a 150–190 MB download into the browser, which breaks "bundled, nothing downloaded later". The
    panel says plainly that it needs the desktop app, and the rest of the browser edition is unchanged.

33. **The Linux CI perf test warms up before measuring.** The 1,200-clip scrub was measured cold (first draws compile
    the drawing code and decode filmstrips) and sat at 8.1–8.6 ms against the 8 ms budget on shared runners, before
    Callout existed. One unmeasured pass now runs first. The budgets did not change.
    It still tripped once afterwards, on a visibly overloaded runner (plain scrubbing at a 50 ms median frame gap;
    the 1,200-clip draw p95 at exactly 8.0 ms, and the 60,000-word Callout play p95 at exactly 50 ms): same commit
    passed on a re-run and on the two runs before it. Recorded, not hidden; budgets unchanged.

34. **Helper processes end with the app, and the speech engine has its own memory budget.** A speech engine left
    over from a force-closed app kept transcribing (and holding 560 MB) after the app was gone. Every helper the app
    starts now ends with it: on Linux each child gets the kernel's parent-death signal; on Windows the app joins a job
    object that ends all its children when it closes, crashes or is ended in Task Manager. The real-app smoke now
    budgets the app at 1.5 GB (unchanged) and the speech engine separately at 800 MB (Accurate measures ~650 MB), and
    reports the total (1.66 GB). The Callout prompt sets no memory figure; the total is well inside 16 GB and is in
    PERFORMANCE.md.

35. **The browser edition takes an MKV's codec delay off its audio times.** The first Windows CI run to reach the
    tests made its fixtures with the pinned FFmpeg 9.1, which writes a Matroska CodecDelay (1,024 samples of AAC
    start-up) that 6.1 did not. The browser's MKV reader already skipped those samples when decoding but left every
    audio time 21 ms late; it now subtracts the delay, as FFmpeg and the MP4 reader's edit list do (unit test with
    9.1's exact value). The browser/desktop parity test now feeds the browser analysis the audio the desktop
    analysed (its own copy of each track): FFmpeg's copy of a 9.1 MKV track lands 16 samples (0.33 ms) off a direct
    decode, harmless in the app but enough to move a level at a gunshot's edge. Tolerances unchanged; verified with
    both FFmpeg 6.1 and 9.1 files. The Windows truth tests also now use the pinned FFmpeg rather than PATH.

36. **Firefight updates itself (the one network exception, approved by Hayden).** Hayden didn't want to download
    every new build by hand and chose self-updating over a Releases page. So, deliberately relaxing "zero network":
    - What goes online: one HTTPS request for `latest.json` from the public repo `lgh-firefight-releases` (signed
      installers only; the code stays private), a few seconds after start, only while Settings → Updates allows it
      (on by default; off means no request at all). The installer downloads only when he presses Update now.
    - Why a separate public repo: the app can't read the private repo without a token built into it, which would
      leak. A public repo of builds needs no secret in the app.
    - Safety: the updater runs in Rust only (`update.rs`); the page gets no updater permission, the CSP is unchanged
      and the address can't be changed from the page. Updates must be signed with Firefight's key (private half
      only in the CI secret) and bound to the version they claim (`requireSignedVersion`, CI signs with
      `--app-version`), so tampered files, other keys, downgrades and replayed old builds are refused. Tested with
      the real plugin against a local server (`tests/updater.rs`, mutation-checked), and `safety.rs` locks the
      config: one fixed endpoint, no `dangerous*` switches, no downgrades, no other network crates.
    - Never loses work: Update now saves the project first (or the recovery copy for a never-saved project) and
      waits if saving fails. Windows' installer runs in passive mode and reopens Firefight.
    - Versions: every CI build is 1.1.<build number>. When Linux and Windows both pass on main, the release job
      publishes the installer, its signature, the portable zip and `latest.json` (as a draft first, so the app
      never sees a half-uploaded release). "What's new" comes from `What's new:` lines in commit messages, in plain
      English; a build without any says "Small fixes and improvements."
    - The portable copy can't install updates (the installer would put a second copy in AppData); it shows the
      new version and where to get the zip. Debug and Linux builds never check.
    - Cost of the design: each update is the whole ~350 MB installer (held in memory while it's verified), because
      the speech models ship inside it.

37. **The idle performance check waits for the autosave.** It failed on and off (2.2 % busy against a 2 % budget,
    usually 0.25 %), locally and plausibly on CI. Proven by A/B runs: with the update check switched off it still
    failed sometimes; the real cause was the autosave its own key presses trigger, timed 1 s after the last edit,
    which is exactly when the idle window opened. The test now waits for the save first (8 runs, all 0.23–0.32 %).
    Budget unchanged. The separate CI trips on scrub draw p95 (8.0–8.3 ms against 8 ms) are not explained by this
    and are still open.

38. **Every audio track, not 3 (the "3 tracks in Premiere, not 4" bug).**
    - **Cause.** The Premiere exporter had a fixed list of three audio roles (Game, Mic, Party) and took only the
      first stream of each. A recording's OBS Track 1 (the Mix) was dropped whenever it also had a Game track, and so
      were second Game/Mic/Party tracks and tracks set to Ignore. Preview playback and the timeline drawing had the
      same fixed three lanes, and the analysis listened to the first Game track only.
    - **Fix.** Projects now carry a track table (project format 4, fields added only; the old file is backed up on
      first save). Every stream of every recording goes on a timeline track, in file order, unless Hayden switches it
      off in the Tracks dialog. Recordings from the same OBS setup share tracks. The XML has one `<track>` per
      timeline track, all linked to V1, plus an "Audio tracks" marker at 0 listing A1 = …, A2 = …
    - **Old projects** open exactly as before and export byte-identical XML until Hayden presses **Add** on the
      one-time banner ("This project has 1 audio track that wasn't on the timeline (Track 1 · Mix). Add it?").
    - **Ignore became Other + Include.** The role list is Game / Mic / Party / Mix / Music / Other; leaving a track
      out is the Include switch. Old "ignore" roles read as Other. The UI test that chose Ignore now chooses Other
      and switches the track off (same intent; it also checks the Mix is on the timeline).
    - **Analysis** follows the loudest Game track frame by frame when there are several (Callout already transcribed
      every Mic and Party track). A stream that can't be decoded is switched off with a message.
    - **Hayden's own tracks** (Music / SFX / Voiceover / Extra): add (+, right-click, Ctrl+Shift+T), rename (F2,
      double-click), colour, duplicate, delete (confirm + undo), move (drag with a glowing line), height S/M/L,
      collapse, mute/solo/lock/sync lock, volume. Audio files (WAV, MP3, M4A, AAC, FLAC, OGG; Ctrl+Alt+I or drop) are
      read in place and land at the playhead. Clips move, trim, razor, delete, with gain and fades. Sync lock is on
      by default and is proven by a property test (300 random runs of cuts, moves and trims: every bit of music stays
      on the same footage, no overlaps). Swipe, Auto rough cut and Callout ignore these tracks.
    - **Export dialog** lists every track going to Premiere with a per-export switch, "Skip empty tracks" (off),
      stereo vs two mono tracks, and an orange warning when a track is left out. The EDL keeps 2 audio channels and
      says to use the XML for all of them. Fades go to Premiere as clip markers (keyframed levels from XML aren't
      reliable); clip/track gain goes as Audio Levels.
    - **Quick render** now plays every switched-on, unmuted track's stream of the recordings (solo respected). Not
      yet in quick render: track volume and Hayden's own audio clips (they are in the XML and the preview).
    - **Track headers are wider** (150 px at 100 %) to fit the buttons; a UI test that computed clip positions from
      the old 104 px now reads the width from the canvas.
    - **Checks at this commit:** 150 code tests, type check and lint clean; Rust 57 tests pass; UI tests 37 of 37
      (the 60,000-word Callout playback timing failed twice at exactly its 50 ms limit while other jobs were running
      — the commit before this work measured 49.9 ms under the same load — and passed twice at 33 ms on a quiet
      machine; nothing was loosened).
    - **Not done in this part** (Hayden asked to stop after tracks + Premiere export): §4 "Make it yours"
      (workspaces, look, labels, unlimited tag keys, presets, export presets, settings file), track templates and
      "New project from template", the 2/4/6/8-track UI fixture recordings and their UI tests, the 2-hour
      8+4-track performance run, version 1.2.0. Proven here instead by unit and golden tests for 2/4/6/8 tracks.

39. **Eclipse Slash overhaul (branch `eclipse-slash`; progress in docs/ECLIPSE_SLASH_PROGRESS.md).** A reskin and
    rename, no feature changes. M1: every colour now lives in `src/theme/` — `tokens.css`/`tokens.ts` (the look:
    pure black panels, graphite timeline, Corona Gold as the one accent) and `palette.ts` (Hayden's tag, track and
    marker colours, values unchanged because they are saved in projects and reach Premiere). `scripts/check-tokens.mjs`
    (part of `npm run lint`) fails on a colour anywhere else in src/ code; tests, golden files and the brand SVG are
    not checked. `src/theme/tokens.test.ts` keeps the CSS and TS copies equal and checks every text/background pair
    for WCAG AA (labels and marks 3:1). The old stylesheets keep their variable names, mapped onto the tokens, so no
    selector changed. Timeline label hues kept, lightness raised to clear 3:1 on graphite (dead air #686A73,
    unsure #6F7074). Fonts: Chakra Petch (OFL) replaces Big Shoulders Display; the safety test's bundled-font list
    names it instead (a list update, not a weaker check). Film grain and surface gradients removed (flat look).
    Input borders use the spec's #2C2C2C hairline (1.5:1 on black), which is below 3:1: inputs are also marked by
    their label and gold focus ring; raise `--hairline-strong` if that ever needs to change.
    M2: timeline restyle only (alternating graphite rows, gold in/out wash, eclipse-ring playhead, gold razor
    slash with a short "shing" sound, both skipped when reduce motion is on) and Lucide icons (ISC, pinned 1.77.0)
    on the monitor transport; track volume sliders now show only on Large tracks so names stay readable.
    M3: visible name is Eclipse Slash (window title, intro, start, top bar, About, messages, README). New projects
    save as `.eclipse`; `.firefight` files still open and save in place (`project::is_project_file`, tested).
    Deliberate text changes, logged as required: the project-file error messages now say "Eclipse Slash", so
    `projectfile.test.ts` and three lines of `tests/e2e/update.spec.ts` (update card, install result, "never goes
    on the internet") match the new wording (same checks); the export default title for an unnamed project
    is "Eclipse Slash rough cut" and the Callout transcript note says "Eclipse Slash · Callout" (a named project's
    exports are byte-identical). Not renamed on purpose until M5: product name, exe and installer names, the
    `studio.lgh.firefight` identifier, updater endpoint and key, and the `LGH Firefight` data folder, so updates
    and saved settings behave exactly as before. App icons regenerated from the eclipse mark (small variant for
    16-48 px).
    M4: screen polish. One icon set (Lucide, `src/ui/Icon.tsx`) replaces the text symbols on the top bar,
    timeline tools, Callout header, bin view switch and Subclip; icons scale with Interface size. The eclipse ring
    with its orbiting bead replaces the two remaining spinners. Settings has a left nav with a gold active marker
    (falls back to top tabs under 900 px). Swipe card: hairline border in the label colour and one soft shadow
    instead of the glow; intensity drawn as five small bars (the ▮/▯ characters showed as boxes where the font
    lacks them). Wide dialogs 900 → 1080 px. Ruler labels no longer overlap at 150% interface size (label spacing
    now follows the label width; unchanged at 100%). Checked at 1366×768 and 1920×1080, 90% and 150%.
    M5: packaging. productName is now "Eclipse Slash" (Start menu, desktop shortcut, Apps list, installer) and the
    version 2.0.0 (CI builds 2.0.<run>). Kept on purpose: the `studio.lgh.firefight` identifier (WebView data and
    localStorage stay put), the updater address, key and releases repo, and the program file name
    `lgh-firefight.exe` (no `mainBinaryName`; gui-smoke, CI and the portable step use that path, and Windows never
    shows it). Install transition — path chosen: the NEW folder. Tauri keys the install folder and Apps entry on
    productName, so 2.0 installs to `%LOCALAPPDATA%\Eclipse Slash`; `src-tauri/windows/hooks.nsh`
    (NSIS_HOOK_POSTINSTALL) then reads Firefight's uninstall entry and runs its own uninstaller silently, in place,
    without /DELETEAPPDATA, which closes the old app, removes its files, shortcuts and Apps entry and keeps all data.
    The updater relaunches `$INSTDIR\lgh-firefight.exe`, i.e. the new folder. The fallback (keeping the old folder
    name) was not needed. Data: on first launch `migrate.rs` renames `%LOCALAPPDATA%\LGH Firefight` to
    `LGH Eclipse Slash` (portable: `Firefight data` to `Eclipse Slash data`); if the rename fails (a file in use) it
    copies everything except the cache and checks each file byte for byte, leaving the old folder as it was; it
    writes `migration.json` only after success, so it runs once and resumes after a crash. Paths saved by 1.x that
    point into the old folder are mapped on load (settings, job list). The portable copy is now `Eclipse Slash.exe`
    and the zip `Eclipse-Slash-<v>-portable-x64.zip`. The installer is published as `Eclipse-Slash_<v>_x64-setup.exe`
    (CI renames Tauri's "Eclipse Slash_…" because GitHub turns spaces into dots; signing happens after the rename).
    Test changes, as required: `paths.rs`'s portable test now expects the `Eclipse Slash data` folder (the spec's
    rename); `scripts/release-manifest.mjs` accepts `Eclipse-Slash_` as well as `Firefight_` (the old release test is
    unchanged and still passes). New: 8 migration tests, `src/packaging.test.ts` (4), one updater test (Firefight
    1.1.18 finds and verifies the renamed installer). No automated Windows install test is possible here: the
    5-minute manual check is docs/ECLIPSE_SLASH_UPDATE_CHECK.md.
    Fix after the first 2.0 build failed on GitHub (my local checks had skipped two parts of scripts/test-all.sh):
    the browser-edition test now expects a new project to download as `Untitled.eclipse` (the M3 rename; same check),
    the real-app smoke test accepts a saved `.eclipse` or `.firefight` file, and the token lint finds `src/` on
    Windows (it built the path from a URL, giving `D:\D:\…`). Full scripts/test-all.sh: 13 passed, 0 failed.

40. **SFX Board + Cinematic Open (branch `sfx-cinematic`; progress in docs/SFX_BOARD_PROGRESS.md and
    docs/CINEMATIC_OPEN_PROGRESS.md).** Where the brief's names differ from the code, the code wins:
    - Keys: Replace is Alt+E, not Alt+R (Alt+R is Callout's restore-words). G / Shift+G and Alt+O were free.
    - Library scan runs on its own low-priority thread, not the per-recording job queue (that queue is keyed by
      recording). It waits while a video plays. A 10-second polling watcher stands in for a file-watch crate
      (nothing new to vet; reads only names, sizes and dates). SHA-256 of the first 1 MB + size identifies a file
      (sha2 is already a dependency; no xxhash).
    - Sounds play from the existing local media server through a new read-only route, `/{token}/x/{id}`, which
      serves only files the library indexed. No new file-writing calls: the library and taste files go through
      `write_atomic` (the safety audit is unchanged and green).
    - Pending ideas are computed (deterministic), not stored; only Hayden's decisions go into the project. Cues are
      anchored to the recording's own frames, so trims, moves, splits and ripple deletes need no bookkeeping.
    - Transition sounds are never offered for a funny clip (they stay reachable through Replace).
    M1: sound library. Settings → SFX Board (folders, licence, subfolders, rescan, remove-from-list, the sound table
    with search, category filter, re-tag, tags, favourite, never suggest, preview, and the suggestion rules).
    `scripts/make-sfxboard-fixtures.mjs` makes 39 synthetic sounds plus a duplicate, a corrupt file, a text file and
    a hidden folder. Tests: Rust scan on real FFmpeg-made files (measuring, duplicates, unreadable, subfolders,
    hidden, moved file keeps id and tags, deleted file drops out, unplugged folder offline and back, sound folder
    byte-identical throughout), 37-name auto-tag table, Settings e2e. The mock backend has a 14-sound in-memory
    library of synthesised tones; the browser edition says SFX Board needs the desktop app.
    M2: suggestion engine (cue finder, scoring, guards, diversity, why-lines, auto gain, taste) and the decision
    commands (approve/reject/clean/undo, nudge, gain, per-clip override), each one undo step. 5,000 sounds: < 250 ms.
    M3: the SFX Board panel (third tab beside Inspector and Callout; G opens it, Shift+G walks to the next funny clip
    that needs a decision), preview in context, reject with a reason, Replace (Alt+E), Leave it clean, the protected-
    tag override, and "hear approved sounds" during playback. Project format 5: the migration only adds an Emotional
    tag (when the project has none) and, once Hayden decides something, `sfx`. Spec-driven test updates: a v1 file now
    gets 9 default tags (was 8) and a saved project is format 5 (was 4); a new test proves 4 → 5 changes nothing else.
    Fixed on the way: Settings opened on Analysis whatever page was asked for (Callout's settings button too).
    Found by the full suite: the tab's badge counted funny clips on every store update; now once per project version.
    Two timing-sensitive UI tests also fail now and then on the M2 commit (same machine, same load: Callout's excerpt
    test 1 in 24, the 60,000-word scroll test reading 50 ms against < 50 ms, one 16.7 ms frame over), so they are
    not caused by M3; the full UI step re-run passed 40/40. Left unchanged: never weakening a test.
    M4: exports. Premiere XML gets one `SFX: <name>` sequence marker per approved sound, from the sound's start (its
    hit lands on the cue: cues now store `leadMs`, older ones count it as 0) to its end; with "Also place the sounds
    on an SFX track" ticked, an "SFX Board" track after every other track holds the original files at their gain (a
    sound that would overlap the one before goes on "SFX Board 2", so none is cut short). Offline sounds stay markers
    only; orphans never go out. EDL: `* SFX:` comment lines under the clip they sit on. Markers CSV: SFX rows after
    the clip rows. New: Sound cue sheet (.csv + .md). With no approved sounds every export is byte-identical (the old
    golden files, checked again with rejected/clean cues and the track box ticked). New goldens: sfx-markers.xml,
    sfx-track.xml, sfx.edl, sfx-markers.csv, sound_cues.csv/.md. The Export dialog now follows the project (it read
    it once, so a choice saved in the project didn't show). PREMIERE_IMPORT_CHECK.md has a new step 7 for Hayden.
    M5: polish. Timeline diamonds on V1's top edge (approved = gold, pending = gold outline, left clean = grey dash;
    hover names the sound, a click selects the clip and opens SFX Board; a 160 ms gold ping on approve, off with
    Reduce motion). Right-click a clip: "Suggest sounds" and "Add sound here…" (the sound picker for that exact spot,
    on any clip). Bin: a "♪ Funny" tab (only when funny clips exist) listing each with its status. Swipe review: a gold
    ♪ N counter, an end-of-deck "N funny clips are waiting for sounds [Pick sounds now]", and with "right away" a
    3-card tray under the card (Tab in, Enter approves, Esc leaves them; one Backspace undoes it). Panel: the density
    line and "Hear while playing". Engine: the neighbour guard (no idea within 2 s of where a protected clip starts,
    and it follows clips when they move), "Too short for a sound cue" under 0.5 s (manual placement still works), and
    an offline-library message. Names: the prompt's `trigger.ts`/`guards.ts`/`DensityMeter.tsx` are `actions.ts`,
    `engine/ideas.ts` + `engine/suggest.ts` and the panel's `SfxStrip`; queue helpers are `queue.ts` (pure) and
    `jump.ts` (selecting/opening, kept apart so the queue tests need no app).
    M6 (Cinematic Open, shot finder): a new job kind `Shots` (Rust, `src-tauri/src/cinematic/`), last in priority and
    started only when no other job is waiting or running, so it never delays anything; it waits while video plays
    and checks between every 10 frames. It reads 2 frames a second at 320×180 from the original (read-only) and writes
    `shots.json` to the cache. HUD: a corner counts as HUD when its sharp edges stay still while the centre moves
    (per-pixel still-edge share, not a mean difference: moving margins around a HUD panel fooled the first version).
    Roles, scores and "why" lines are pure TypeScript (`src/cinematic/roles.ts`, weight table snapshot-tested). The bin
    shows a CINEMATIC badge on recordings ≥ 90% HUD-free; right-click corrects it (one undo step; stored as optional
    `project.cinematic.hud`). The project format stays 5: `cinematic` is an optional field that older builds keep
    untouched (projectfile.test.ts and tracks.test.ts assert format 5, and a bump would change no behaviour).
    M7 (music): `cine_music` analyses a song Hayden picks (read in place; the cache holds `music.json`), Settings →
    Music folder lists his folder with length, BPM and energy once a song has been used. Beat times are rounded to
    0.001 ms so the cached copy reads back identical (JSON parsing was 1 ULP off). The music panel: drag the downbeat,
    the drop and the intro window; Tap tempo (T), ½×, 2×, No drop, "drop at the Burst", ending cut/fade. Amber in the
    spec is shown with gold (the single accent). The preview plays the original song through the existing read-only
    `/s/{key}` route, so nothing is copied or converted.
    M8 (assembler): pure `src/cinematic/assemble.ts` + `styles.ts` (styles are TypeScript, not JSON files: typed and
    tested; Hayden's own styles live in settings and import/export as JSON via `styleIO.ts`). Alternatives and Swap
    added for the inspector.
    M9 (the tab): Edit | Cinematic Open in the top bar (Alt+O). The tab's own keys (B, Shift+B, S, L, Space) are
    scoped to it, so they never clash with the editor's L/S/Space; app-wide keys (undo, save, help…) work in both. The
    panels live in `src/ui/cinematic/` (the prompt's `src/cinematic/*.tsx`). Analysis is automatic in this app, so the
    empty state says recordings are still being looked at and offers Show jobs instead of "Analyse now". The preview
    is muted game audio + the song (the levels go to the export). Card text is a placeholder until §B6 (M11).
    M10 (export): Send to timeline (start or playhead, one undo, "Replace the intro I sent before"; slow-motion shots
    go in at normal speed because the main timeline has no speed change, and the toast says so). Export ▾: a separate
    Premiere XML with one "Cinematic Open – <version>" sequence (V1 shots with Time Remap for slow motion and
    cross-dissolves where both shots have the frames, every source audio track at the slot's levels, Cinematic Music,
    an empty Narration track, markers for acts/cards/drop/flash/push and optional bars), the edit list (.md + .csv)
    and a 1080p preview MP4 (the existing render job, extended with speed, grade, letterbox, vignette, black gaps,
    fade and the song; nothing changes for the quick render). The main export is a different file and keeps its bytes.
    Overlays (cards, captions, letterbox PNG, LUTs) come with M11's text and effects; until then they're markers.
    The Export dialog's Premiere XML gains a Cinematic Open section when an intro is built (☑ its own sequence,
    version picker, ☐ bar markers): it writes the intro as a second file next to the main XML, whose bytes are the
    same ticked or not (e2e). Known limit: the beat tracker can land an octave off (the mock 120 BPM song reads as
    60, the 90 as 180); the panel's ½×/2× fixes it and the fix is kept and marked as Hayden's. Fixes found on the way:
    the tab's short class names (`card`, `empty`) collided with app-wide styles and covered the page, so they're
    prefixed now; a slot looked up its act by position, which named the wrong act when an optional act was off
    (acts now carry their style index; property test added).
    M11 (story, sound, effects; §B5, B6, B7, B10). Story text (§B6): cards are drawn in code to PNG (same layout as
    the live preview) and go on their own Premiere tracks with alpha. Animated cards (time-card word reveal, slam,
    corona, glitch, ghost) are drawn frame by frame at 30 fps with the preview's timing (`cardAt`, tested), and the
    bundled ffmpeg makes a MOV with alpha (QuickTime Animation, written at the sequence's rate). The frames go only
    to the app cache and are deleted after the render. The browser edition keeps the final frame as a PNG plus a
    marker saying how it moves. Card fields stay empty until Hayden types; empty cards stay blank and become
    markers. The three `fs::copy` calls in export.rs now go through one guarded `copy_out`, so the safety audit
    still lists a single reviewed copy. Effects (§B7): push/drift/hold camera, a sketch moment and the comic-panel Burst
    with up to 3 typed stickers. They show live in the preview (CSS) and are rendered by the bundled ffmpeg into the
    project export folder. Rendered clip names carry a content hash, so an unchanged effect is reused, never
    rewritten. The browser edition can't render, so effects there are markers. The "text behind the subject" part
    of §B7 is M12 (below). Narration (§B5): a voiceover file Hayden picks is read in place and transcribed by
    the same local Callout engine (Rust `cine_voiceover`; CLI `voiceover` measured on the speech fixture's mic
    track: WER 2.9 %, starts within ±150 ms for 98.5 % of words, now part of `callout-truth`). Commentary lines come
    from his existing transcripts, ranked by a plain hook score (short, energetic, full sentence, gets a reaction).
    Captions are made from the words (max 4 words or 1.6 s); a fix replaces only that caption and is marked edited.
    They export as SRT + PNGs on a Captions track. The panel lives in `src/ui/cinematic/Narration.tsx` (the prompt's
    `src/cinematic/narration.tsx`). The preview plays the voiceover through the read-only `/s/` route; commentary
    lines play only from the ▶ in the list, not in the preview timeline (their audio is inside the recordings). Intro
    sound (§B10): SFX Board's engine runs with an `intro` context: whooshes on dissolves/flashes, a riser before the
    drop, impacts on location/title cards, an ambience bed under a calm opening, and comedy accents only in a comedy
    Burst (never on a Cinematic/Emotional clip; fast-check property). A riser that lands over a card with no shot is
    pinned to the next shot with a negative offset. Each sound may be used once per intro. Cues are pinned to a slot
    or card, so they move with it. If the slot is gone, the cue is left out of exports and listed, never moved.
    Approved sounds always export as markers; the SFX track and cue-sheet rows appear only when Hayden ticks or
    approves them. With no approved sound the XML is byte-identical (unit test). The safety test's list of reviewed
    local reads gained one entry: the mock edition's voiceover transcript (a bundled test file).
    M12 (text behind the subject, Experimental, off by default). A shot under a place or title card with text gets
    "Text behind the character" in the inspector's Feel section. On export, the bundled U²-Net-p model (4.6 MB,
    Apache-2.0 weights, SHA-256 checked at build time like the speech models) finds the character in each frame
    (320×320, 15 fps). ffmpeg then lays down shot → title → the character cut out by the matte. The result is a clip
    on the Effects track for the part of the shot the card covers; that card comes off the Cards track and a marker
    says so. Deviation: the spec names onnxruntime + DirectML. Its binaries come from hosts this build environment
    can't reach, and they'd add a DLL. The model instead runs with `tract` (pure Rust, MIT/Apache) on the processor.
    That is the spec's own fallback ("DirectML unavailable → CPU"). It needs no NVIDIA and no extra files, but it
    never uses the 780M. The preview shows the title on top (no live matte); the export does the real thing. Tests:
    the model returns a 320×320 matte that is brighter on a figure than on the background, and the effect renders
    the right length, size and rate with the recording untouched. A frame was checked by eye (the title passes
    behind the figure). Quality on real Fortnite footage is Hayden's check.
    Save my style (§B7) was only in the code until the final check found no button for it; it now sits under the style
    cards: Save my style… (keeps the extras that are on, lengths, transitions, grades, and the title/place looks as an
    optional `textPresets` field, so older .lghstyle files still read), Export… / Import… (.lghstyle; import reads the
    chosen file in the page, adds under a new id, never replaces) and Remove (asks first). Unit + e2e tests.
    M13 (final checks, 2.1.0). Version 2.1.0: the first release with SFX Board (2.0.22 was the last shipped; no 2.1.x
    exists), so 2.1.0, not 2.2.0. CI now stamps 2.1.<build number>; a new packaging test keeps CI's major.minor equal
    to package.json's, so a bump can't be missed again. Spec-mandated test change: the packaging test's expected
    version moved from 2.0.0 to 2.1.0 (and CI's 2.0.<n> to 2.1.<n>); nothing else in it changed. The real-app smoke
    gained phase 3 (SFX Board + Cinematic Open in the built app); for it the app reads one more test-only variable,
    FIREFIGHT_TEST_FOLDER, which stands in for the folder dialog like FIREFIGHT_TEST_PICK does for files, and the
    test file pick now gives songs only to the song/voiceover pickers. Unset in normal use. Flake seen once: the
    Rust job-queue test `analysis_waits_for_audio_and_priorities_hold` failed in the full run while the machine was
    loaded (it queues Analysis before Audio on purpose; a worker can start Analysis in the gap before Audio is
    queued). It passed 5/5 alone and in the full Rust re-run. The app itself always queues Audio first
    (`pipeline::enqueue`), so recordings are not affected. Left as is (not weakened); noted as a follow-up.
    Performance (§7), measured on this 4-core Linux build container, not the SER8 (no AMF here, so every encode is
    software x264): sound ideas for a clip with 5,000 sounds 109 ms (budget 150 ms); Build with 2,000 candidates
    43 ms (2 s); Shuffle 41 ms (1 s); music analysis 0.29 s (3 s); shot finder ×16.3 real time on the 720p60
    fixture, about 3.7 min per hour (budget 6 min/h of 1080p; the 60-minute 1080p fixture needs ~7 GB of disk this
    container did not have, so 1080p is a SER8 check); sketch moment 4 s at 1080p 15.1 s (20 s); comic burst 3 s
    3.6 s (20 s); text behind the character 4 s at 1080p 80.5 s, over its 60 s budget, so the matte now runs on up
    to 6 threads (half the cores, like Quiet mode): 42.9 s with frame-identical output (framemd5 equal). The intro
    preview MP4 (62 s) took 364 s with software x264 on 4 cores; on the SER8 it encodes with AMF, so its time is a
    Hayden check. Timings for the first three print as `[perf]` lines in the vitest output. New helper for these
    measurements: `firefight-cli render <params.json>` runs one export render (the same code the app calls) and
    prints where it wrote and how long it took.

41. **"Make it yours" (branch `make-it-yours`, version 2.2.0).** The customisation part of the tracks add-on (§4).
    Settings were split into searchable sections, each with Reset to default; the choices live in one `custom`
    block in settings.json, read field by field (`src/settings/migrate.ts`): anything missing or damaged falls back
    to its default, and nothing is removed from older settings files. Decisions and deviations, in plain English:
    - Label renames and colours are display-only. Premiere XML, EDL and CSV keep the standard names
      (`LABEL_DEFAULT`), so with nothing changed exports stay byte-identical (the golden-file tests still pass).
    - Detection presets apply per project, because analysis settings belong to a project. A preset tied to an OBS
      layout switches on when recordings with that layout are added, says so in a message, and Undo restores.
    - Track templates hold Hayden's own tracks (music, SFX, voiceover…). Recording tracks follow the saved OBS
      layouts and the role colours, which is how they were already set up.
    - "Auto-analyse on import" off is not offered: the analysis is what makes the clips and playback. Moving the
      cache folder is not offered either; Storage shows where it is. Film grain was removed by the Eclipse Slash
      redesign, so Look has no grain switch.
    - Workspaces store bin width, inspector width, timeline height and the right panel's tab. Panel sizes moved
      from Editor's local state to a small store (`src/ui/panels.ts`) so a workspace can set them; the saved sizes
      keep the same localStorage key.
    - The accent reaches the CSS through the existing --gold variables and the canvas through a live object
      (`LIVE` in `src/theme/accent.ts`), so the token lint still finds no colours outside src/theme/.
    - Tags: keys 1–9 and Shift+1–9 (18 quick tags; the 9th key is new). Workspaces Alt+1…9, Export with preset
      Ctrl+Shift+E. `comboOf` now reads Shift/Alt + digit by its key position, so Shift+1 works on any layout.
    - Backups kept per project is now a setting (3–100, default 20, as before); Rust clamps it.
    - Export presets never replace a file: a taken name gets " (2)", " (3)"…. The mock backend's `pathsExist` now
      also sees files the tests exported, so that rule is tested end to end.
    - Settings file: `.eclipse-settings` (kind `eclipse-slash-settings`); import shows the sections in the file and
      brings in only the ticked ones. Shortcuts export as `.eclipse-keys`, detection presets as `.eclipse-preset`.
    Spec-mandated test change: the packaging test's expected version moved from 2.1.0 to 2.2.0 (and CI's 2.1.<n> to
    2.2.<n>); nothing else in it changed. New tests: `src/settings/settings.test.ts` (schema, damaged input, round
    trip property, backup export/import with section choice and a tampered file, accent warnings, templates, export
    names, deck order, search, sync lock default), swipe ↑-with-a-tag, the new keys, a Rust test for the backup
    count limits, and `tests/e2e/customise.spec.ts` (search, accent + warning + reset, renamed labels with unchanged
    CSV, workspaces, export presets + Ctrl+Shift+E + no overwrite, keyboard search, a detection preset switching on
    for its OBS layout, Backup & move importing one section).
    CI fixes found by the 2.1 run on main (run 23 failed, so 2.1 was never published): (1) GitHub's Windows
    runners have no graphics chip, so Cinematic Open's renders, which ask FFmpeg to decode with D3D11VA, failed
    with "Device creation failed". Shot finder and analysis already retried on the processor; the renders didn't.
    Now `run_with_progress` retries any FFmpeg run once without `-hwaccel` when the error is about the hardware
    decoder, and the session decodes on the processor from then on (same output, slower). Unit-tested; the
    Windows CI run exercises it for real. This also protects Hayden if a graphics driver update breaks D3D11VA.
    (2) A test helper drew a 0-pixel-wide bar on the first frame (`w='t*600'`); Windows FFmpeg refuses that, Linux
    accepted it. A 4 px start (`4+t*600`) was not enough: run 24 (2.2) still failed with "Position, size or
    thickness out of range" (that build can't take a time-based drawbox width at all), so the bar is now a white
    strip slid in with `overlay=x='-296+t*600'`; same 15 transparent frames, assertions unchanged. (3) The Linux job's
    60-minute limit cut the full suite off in the real-app smoke; raised to 120 minutes like the Windows job.
    (4) The Cinematic Open UI test failed once locally: it took its "main edit never changes" snapshot as soon as
    the job list was empty, but labelling runs in a worker after the jobs end, so the last recording's clips were
    rebuilt after the snapshot. The test now waits until the edit holds still for 1.5 s; what it checks is
    unchanged. (5) The real-app smoke failed once locally with jobs "waiting": this container's disk was 99 % full,
    and the app holds jobs back when space is low (as designed). Old build output was cleared and it passed.
    (6) The narration UI test failed on Linux CI in runs 23 and 24 but passed here: the mock edition looked up the
    test voiceover under a key written into the code, and that key is a fingerprint that includes the file's
    modified time, so the freshly generated fixture on CI had a different key and no words loaded. The mock now
    reads the key from the fixture's own index (`callout-index.json`). Verified by renaming the key locally: the
    test still passes. `src/safety.test.ts`'s reviewed list of local fetches gained that one mock-only line.

42. **2.3 (branch `v2.3`, version 2.3.0).** Hayden approved the first three follow-ups from 2.2.
    - **Per-tag quick keys.** `TagDef` gained an optional `key` (1–18, 0 = none), so the project format only
      grows a field and old projects behave exactly as before (absent = the tag follows its place in the list).
      `src/edit/tagKeys.ts`: `tagForSlot`, `slotOf`, `setSlot`. A chosen key always beats a place; choosing a key
      another tag has gives that tag the chooser's old key, so nothing silently loses its key. Property test: never
      two tags on one key, and `tagForSlot`/`slotOf` always agree. The Tags editor has a key picker per tag (it shows
      the key actually bound in Keyboard); the Inspector, the clip menu and Swipe review's 1–8 use the same lookup.
      Settings' default tags keep their keys; a damaged key is dropped (the tag is kept).
    - **New project from template.** Start screen "New from template…" and File → "New project from template…" open
      a picker of saved track templates (the default one preselected, or "No template"). `freshProject` takes the
      choice; with none given it still uses the default template, so plain New project is unchanged. The same
      unsaved-work warning as New project applies (`startNew` in commands.ts).
    - **Tests.** `src/ui/dialogs/tracks8.test.tsx` renders the real Tracks dialog with an 8-track OBS recording:
      eight rows; role, name and switch changes land in the project; with nothing changed all eight streams get a
      timeline track. A switched-off track is left off the timeline, as designed (the first draft of the test
      expected 8 tracks with one off; the expectation was wrong, not the app). The restart test in
      `customise.spec.ts` changes the accent, a label name and the default tags, reloads the app and checks all
      three come back (the UI's load path; the desktop settings file itself is covered by the Rust tests and the
      real-app smoke).
    - **Spec-mandated test edits:** `packaging.test.ts` expects 2.3.0 / 2.3.<build>. Two e2e tests clicked the File
      menu's "New project" with `/New project/`, which now also matches the new menu entry; the pattern is now
      `/^New project(?! from)/` (same item, nothing checked less).
    - **Not done (Hayden can ask):** remapping every swipe direction; managing OBS layouts in Settings.

43. **2.4 (branch `v2.4`, not released).** Hayden's "Build 2.4 extras".
    - **Every swipe direction can be remapped** (Settings → Swipe): each of → ← ↑ ↓ can keep, cut, star, later or add
      a tag; Swipe review's keys, drag, stamps and totals follow (`DirMap` in `src/swipe/deck.ts`).
    - **OBS layouts managed in Settings → Tracks** (rename, delete, see which tracks each one sets).
    - **Auto-analyse switch** (Settings → Defaults, on by default): off means a new recording only gets its playable
      copy, audio and proxy; Analysis and Shots wait for "Analyse" (Bin, per recording or all). Rust test
      `auto_analyse.rs` proves the queue skips exactly those two jobs and that Analyse adds each once.
    - **Cache folder choice** (`paths::cache_dir_for`, `check_cache_folder`, `restart_app`; Settings → Storage →
      "Choose cache folder…"). Eclipse Slash makes its own "Eclipse Slash cache" folder inside the one Hayden picks and
      switches at the next start ("Restart now" saves first), so no job ever has files in two places; the old folder is
      left alone. A picked drive that's unplugged at start falls back to the default and Settings says so. e2e:
      customise.spec › "choose the cache folder" (finished in 2.6).
    - **2-hour 8+4-track run** (finished in 2.6, `src/export/tracksPerf.test.ts`): 8 source tracks + 4 sync-locked
      free tracks with 240 clips; ripple delete 4 ms, save/load 1 ms each, Premiere XML 30 ms (2.7 MB), EDL 2 ms.
      Numbers in PERFORMANCE.md.

44. **SFX Board · Swipe Picks (2.5, on top of 2.4; `docs/SFX_SWIPE_PICKS_PROGRESS.md`).** "Give me three options;
    if I don't like one, replace it with another one. If I don't like all three, let me re-roll. But the sound effect
    has to make sense for the clip."
    - **Starting state A** (SFX Board built): Swipe Picks reuses the library, cue finder, guards, taste, `SfxCue`,
      preview, Replace browser and every export. Real names: the prompt's `score/guards/why/gain` live in
      `suggest.ts`/`fit.ts`; `rejectedSoundIds` is `sfx.picks[clipId].rejected` (sound content hashes, which
      survive rescans); the SFX Board key is `G`, next clip `Shift+G`, re-roll `Shift+R` (plain `R` is Swipe review).
      A Hype / win category was added (additive; "airhorn", "victory", "fanfare"… auto-tag to it).
    - **M2 matcher** (`src/sfxboard/engine/{palette,context,fit,picks}.ts`): intent from tags, the cue type, words
      ±3 s and game audio → palette → hard filters (contradictions, comedy on protected clips and next to them, the
      SFX Board guards, rejected sounds and their family) → fit 0–100 → threshold (45). Why-lines are built only from
      the evidence strings the analysis produced. One addition to the prompt's contradiction list: no Stop/pause
      sounds on Hype / win (a record stop on a win is a joke at Hayden's expense, the same reason fails get none).
    - **M3 the hand** (`src/sfxboard/swipepicks/{deal,session,directions,commands,strip}.ts`,
      `src/ui/sfxboard/swipepicks/*`). Dealing walks the ranked pool: never a seen sound until all were seen (then
      "You've seen them all; showing the best again"), one card per family (kept cards count), two categories when
      the pool allows, never padded. Skip never empties a slot (with nothing else to deal, the card stays).
      **Where the hand lives:** in the project, `sfx.picks[clipId].hand`, so keep / replace / skip / re-roll /
      leave-clean are each exactly one step in the shared undo history (Ctrl+Z puts a replaced card back in its
      slot, or the hand before a re-roll). `serialise()` strips it (`strip.ts`), so the file holds only decisions;
      a project nobody swiped in saves byte-for-byte as before. Dealing a hand stores nothing.
      **Directions:** by default the 2.4 clip swipe map: keep → Keep, cut → Replace this one, star → Keep + ★
      favourite, later → Skip; a direction mapped to a tag in clip review skips (it has no sound meaning and must
      never approve). "Use my clip swipe directions" off uses the separate sound directions (settings in M4).
      **Approval:** only Keep calls `decide.approve` (new `cinematicOk` option: a cinematic sound may go on a
      protected clip without the comedy override; comedy still needs it). Density: a comedy keep inside the
      density window asks "Keep anyway?" on the card, like the List view's Approve.
      **Panel:** "SFX Board · Swipe Picks" with a Swipe / List toggle (saved); List is the 2.4 view, unchanged.
      Swipe also deals for protected clips (cinematic only) and, after `G`, for a selected clip that isn't tagged
      Funny. **Gesture:** `useCardSwipe` wraps `swipe/gestures.ts` (same 30 % threshold and tilt); touch and pen come
      in as pointer events. **Test edits (spec-mandated):** the four SFX Board panel e2e tests click "List" first
      (Swipe is the new default view); nothing they check changed.
      **Risk:** the hand rides along in undo snapshots (a few hundred bytes per clip); the mock library has only 4
      sounds that fit the e2e clip, so the e2e flow also exercises the "seen them all" path.
    - **M4 settings + polish.** Settings → SFX Board → Swipe Picks (`SwipePicksSettings.tsx`): use my clip swipe
      directions (or four selects), hear a card when I pick it, after keep stay / next clip, card size Inspector /
      Big cards, how strict Loose 35 / Normal 45 / Strict 60, words that mean… per moment, the moment → sound table
      (an emptied row is refused with a message), Reset to defaults, Reset learning (the shared SFX Board taste).
      **Moment chip:** a menu of the nine moments plus "Back to what was detected"; the choice is stored as
      `sfx.picks[clipId].intent` and the cards that aren't kept are re-dealt for it (`deal.redeal`; "seen" starts
      over because it's a different pool) — one undo step. **Cue switcher:** a select of the cue finder's other
      moments; same re-deal, one undo step. **Keys:** a third keymap scope, `swipepicks`, group "SFX Board · Swipe
      Picks" in Settings → Keyboard: the keys only match while the cards have focus, may reuse editor keys
      (1–3, arrows, Enter, P…) and clash only with each other or app-wide keys; they're left out of the command
      palette. Shift+, / Shift+. nudges are bound as `<` / `>` (what that key sends on a US/UK layout).
      **Big cards:** the same hand in a centred overlay (portal); the Inspector says where the cards are, with
      "Show big cards" / "Show them here instead". **Right-click:** "Pick sounds (swipe)" (List view keeps
      "Suggest sounds"); every way into a clip's sounds now deals cards for it even when it isn't tagged Funny.
      **Missing / unreadable sound files:** the preview player's `error` event marks the sound broken for the
      session; Swipe Picks drops it from the pool at once (the slot is re-dealt) and says why. One message for both
      cases: the browser's media error doesn't tell a missing file from a bad one without another request to the
      local server, and adding one isn't worth a new fetch path. **Signature details:** a soft "thwip" (Web Audio,
      no file) on every swipe and keep, through the app's UI-sound setting; a gold ring on the kept card (off with
      Reduce motion).
    - **M5 final verification, version 2.5.0.** Fixtures: SFX Board's generated library is reused, plus what Swipe
      Picks needed and it lacked: a Hype / win pair (`Hype/Airhorn Hype.wav`, `Hype/Victory Fanfare.wav`) and a
      numbered family (`Fails/Fail Trombone 01/02.wav`); still FFmpeg tones and noise only, nothing downloaded.
      **Privacy:** every Swipe Picks Playwright flow now fails if any request leaves the app's own origin (a
      file-wide before/after guard, plus the touch flow's own context); the real-app smoke checks every sound file's
      SHA-256 *and* modified time, the recording and the song before and after (unchanged). No AI, no network, $0.
      **Performance** (measured in this Linux test container, headless Chromium, mock backend; the SER8 numbers
      are part of Hayden's check): hand visible 45–69 ms after `G` (target ≤ 1 s); cached "sound alone" preview
      starts 22–33 ms after the key (≤ 150 ms); keep animation 60 fps (median frame 16.7 ms); one deal from a
      5,000-sound pool < 16 ms and ranking 5,000 sounds < 150 ms (vitest bounds). All five are asserted by tests,
      so a slow-down fails the suite. Version bumped once, 2.3.0 → 2.5.0 (2.4 was never released on its own, so
      2.5.0 carries the 2.4 extras too); CI names builds 2.5.<build number>.
      **Caught by the first M5 full run (3 of 13 red, fixed, not skipped):** (1) the CI release still stamped builds
      2.3.x; the packaging test that ties CI's major.minor to package.json failed as designed, and both CI lines
      now say 2.5. (2) Vite 8's preview "command lock" refused to start the browser-edition server (port 4174)
      while the UI-test server (4173) was still shutting down; the browser-edition config passes `--bypass-lock`
      (different port and folder, so nothing is shared). (3) The real-app smoke stopped at "PROXY · waiting"
      because this container had 2.5 GB free and the app correctly holds jobs under 5 GB free; leftover test
      folders were cleared and the step re-run, no code change.

45. **2.6 SFX Board · Drag Anywhere** (`docs/SFX_DRAG_ANYWHERE_PROGRESS.md`): kept sounds as blocks on an SFX lane,
    dragged in from the hand or the library, moved anywhere, picks for any spot.
    - **M0 recon.** Names mapped in the progress file. Decisions where the prompt and the code differ:
      (1) the in-app drag is the pointer-based `dnd.ts` (WebView2 has no HTML5 drag-and-drop under Tauri's file drop);
      (2) sequence markers in this app stay at their timeline frame through every edit, so a "free" sound pinned to
      timeline time does the same (that is what "like a sequence marker" means here); (3) the SFX lane only takes room
      when the project has a kept sound or a pin, so a project without kept sounds draws exactly the 2.5 timeline;
      (4) `Alt` on a press over an SFX block = duplicate (as the prompt says), and holding `Ctrl` while dragging turns
      snapping off for that drag (Alt is already taken on the timeline by the razor); (5) playback uses the existing
      `HTMLAudioElement` pool, not an AudioBufferSourceNode cache.
    - **M1 · SFX lane + anchoring.** Blocks under V1 from one shared mapping (`resolveCuePosition`), used by the lane,
      playback and every exporter. Old projects load with every sound anchored to its footage; nothing moves.
    - **M2 · Drag and move.** Grips on cards and library rows, ghost + drop line + snap, move/copy/trim/level/nudge,
      the one-line comedy-on-protected question, free sounds following ripple edits. Change from M0's note (4): it is
      **Shift** (not Ctrl) that turns snapping off while dragging, because Ctrl at the press of a head trim keeps the
      start in place. The hand counts kept sounds project-wide so a card moved elsewhere still reads "Kept".
    - **M3 · Picks for any spot + export.** Ctrl+G / right-click "Pick sounds for this spot" / the ♪ pin dragged from
      the panel: a gold pin and three cards for that moment (`spotMode.ts`). "Suggest for this spot" and "Swap
      sound…" on a block swap in place (same id, anchor, hit; gain kept if Hayden changed it). Library picks for a
      spot ask first for comedy on a protected clip, like a drop. Pins live in UI state only. Decisions: the
      "Suggest for this spot" offer after a drop/move is a toast button (4.5 s) instead of a chip on the block; a
      moved suggested sound reads "Dragged" in the cue sheet's "Placed by" column; the tail trim (`soundEndMs`) now
      exports (the clip's out point and length), which changes nothing when there is no tail trim. Playback starts
      each sound from the cue's lead (hit minus file start), so a head trim plays from the trimmed point.
    - **M4 · Polish and checks.** Settings → SFX Board → Drag Anywhere (lane, drag preview, snap to words / talking /
      game hits, "Moment here looks like…" note); the note itself (after a move onto a different kind of moment, in
      the toast next to "Suggest for this spot"); the spot cards take keyboard focus when they open (found by the
      new 1366×768 + Reduce motion test: Esc after Ctrl+G didn't clear the pin while focus stayed on the timeline).
      Timings on a 2-hour edit with 200 sounds in PERFORMANCE.md: drag draw p95 2–4 ms, drop → drawn median 34–43 ms
      (slowest single drop 74–93 ms, same as any edit on that project), spot cards 38–92 ms. The drop budget is
      checked on the median of 5 drops because single drops vary with unrelated panel redraws. The real-app smoke
      now drags the kept card onto the timeline, drops a pin, keeps a pick, nudges it and checks both sounds in the
      Premiere XML. Not done: "drag a block onto the panel to remove it" (Delete and right-click → Remove do it).
    - **Shipping fix (2.6, found by the Windows CI build):** on a PC whose graphics chip refuses to decode, the proxy
      job switches the whole session to the processor; a filmstrip/motion pass (or shot finder) failing on the graphics
      chip at that same moment re-read that switch, saw "hardware off" and skipped its own retry, so the recording had
      no filmstrip. The retry now depends only on the flags the pass started with (`ffmpeg::with_hw_fallback`).
      Tests: a unit test that switches hardware off mid-pass, and `tests/hw_fallback.rs`, which forces D3D11VA on Linux
      (it fails there the same way) and checks analysis, filmstrip, proxy and shots all finish.
      Version 2.6.0 (covers Drag Anywhere and Separate tracks).

46. **2.6 Premiere Separate Tracks** (`docs/PREMIERE_SEPARATE_TRACKS_PROGRESS.md`): every audio track, and the sound
    effects, on their own tracks in Premiere.
    - **M0 · Why Premiere showed everything in one.** Eclipse Slash gave Premiere one file (the recording) and asked
      it to pull each audio stream out by number. How Premiere splits a multi-track file is set by its own *Default
      Audio Tracks* preference and *Modify → Audio Channels*, not by the XML, so its split can win and leave one clip
      holding every channel (likely; not checked in Premiere). The XML made it worse: no `<layout>`/`<audiochannel>`
      (Apple's FCP7 reference: `layout` defaults to stereo, so a mono Mic read as "1 channel, stereo"), a fixed
      16-bit/48 kHz description, and in "two mono tracks" mode a `<sourcetrack><trackindex>` that counts channels while
      normal mode counts streams, with a file description of one mono stream per channel that matches no real file.
      Sound effects went as markers only unless the off-by-default SFX track box was ticked. Pre-1.2 projects still
      leave out Mix (kept on purpose for byte-identical old exports). Apple's reference does not say whether
      `trackindex` counts streams or channels, and does not document Premiere's `premiereTrackType`/`…ExplodedTrack…`
      attributes. Fix plan: one WAV per stream (M1–M2) so Premiere has nothing to interpret, plus a corrected link mode.
      Fixtures: `scripts/make-septracks-fixtures.mjs` (a tone per channel, sample-exact pulses, a 120 ms late stream,
      a 10-minute file). Measured: MKV needs `-copyts` or every WAV is 1,024 samples late.
    - **M1 · WAV extraction** (`src-tauri/src/septracks.rs`, job kind `wav`): one 24-bit WAV per stream at its own rate
      and channels, sample 0 = first video frame (`-copyts` + `aresample=first_pts`), all streams of a recording in one
      FFmpeg run, "only the parts I used" ranges, reuse record, own-files-only replace, disk check, all-or-nothing temp
      files. 8 real-FFmpeg tests: FFT separation (others < −60 dB), ±1-sample sync at start and end (late stream, MKV,
      10 min), ranges, reuse, cancel, foreign file, offline. 10 min × 4 streams in 7.5 s here. Found while testing: a
      hot AAC test tone decodes above full scale and clips in 24-bit; test tones now peak at −3 dBFS, decision recorded.
    - **M2 · XML**: WAV mode (each stream's clips read their own 24-bit WAV, linked to the picture; only-the-parts-used
      in/out mapping; one mono WAV per channel for stereo split), the link-mode fix (audio blocks declare layout,
      channels and real sample rate), and the checker's "no merged streams" rule. Golden changes, each explained:
      `tracks-2/4/6/8.xml` and `tracks-free.xml` gain `<layout>` + `<audiochannel>` in each `<audio>` block, nothing
      else; `tracks-wav-2/4/6/8.xml` are new; `rough-60.xml` (legacy) unchanged. Link mode with stereo split keeps its
      channel-per-track description, unchanged from before (not yet confirmed in Premiere); the new rule allows the L/R pair.
    - **M3 · SFX tracks, names, Export dialog** (Stop point A): kept sounds on SFX tracks by default with three layouts,
      Cinematic Open's "SFX · Intro", the Separate tracks section (WAV/link, track map, Mix hint, size/time, only used
      parts, SFX layout), remembered per project and in presets. Test changes, each from the spec, none weakened:
      `sfx-track.xml` and the SFX lane test now say "SFX 1"/"SFX 2" (were "SFX Board"); `tracks-*.xml` and
      `tracks-wav-*.xml` change only the 0:00 marker to "A1 Mix · A2 Mic · …"; `cinematic.test.ts` finds the intro
      track as "SFX · Intro"; the SFX Board e2e now checks the track is on by default and that switching it off leaves
      markers only (it used to check off-by-default, which the spec replaced). EDL, CSV and `rough-60.xml` unchanged.
      `cinematic.spec.ts` expects "SFX · Intro". Toasts now sit behind open dialogs (one covered Export in the real
      app); the GUI smoke now also checks the real WAV job (4 WAVs, no partial file, each in the XML).

## Blockers (only Hayden can clear these)

- **Cinematic Open checks on the SER8** (2.1): (1) the sketch moment and comic burst should each render in ≤ 20 s,
  text behind the character in ≤ 60 s, and Render preview MP4 should finish in about a minute with the AMF encoder;
  the Shot finder should take ≤ 6 minutes per hour of 1080p60; (2) "Text behind the character" (Experimental) should cut the character out cleanly on a clear silhouette shot
  (untick it if not); (3) in Premiere, the animated cards (MOV with alpha) and the SFX track import as expected
  (PREMIERE_IMPORT_CHECK.md).

- **Premiere check for every track** (PREMIERE_IMPORT_CHECK.md step 3): import an XML from a 4-track recording and
  confirm Premiere shows A1–A4 (Mix, Mic, Game, Party), each its own sound. Also try the "two mono tracks" option once.

- **Self-updating needs three one-time steps from Hayden** (README "Install" and the session report): make
  `lgh-firefight-releases` public, add the `TAURI_SIGNING_PRIVATE_KEY` secret (the updates signing key), and add a
  `RELEASES_TOKEN` secret that can publish to that repo. Until then CI still builds and tests everything; the
  release step says which one is missing. The 1.0.0 build he has can't update itself, so he installs one new build
  by hand, once.

- **Windows build on the target machine.** The installer and portable zip are built by GitHub Actions on Windows
  (`.github/workflows/ci.yml`). This development environment is Linux, so the Windows installer has not been
  launched on a real SER8 yet. Hayden: install it, add one real recording, and check that it plays and analyses.
- **AMD AMF speed.** Proxy encoding uses `h264_amf` when present. That can only be measured on the Radeon 780M.
  The Linux numbers in PERFORMANCE.md use x264 on the CPU and are slower than the SER8 will be.
- **Premiere import.** See PREMIERE_IMPORT_CHECK.md (6 steps, about 3 minutes; step 6 is Callout's SRT).
- **Real footage.** The labels are tested on synthetic sessions with known ground truth. Real Fortnite sessions may
  need the sensitivity presets nudged. Calibrate-from-clip exists for exactly that.
- **Callout on the 780M.** The Vulkan speech engine is built by CI but has never run on a Radeon. Hayden: let one
  real recording transcribe, then open Settings → Callout. It shows Accurate's measured speed; the Callout panel's
  header says whether it ran "on the graphics chip" or "on the processor". If it says processor, the fallback
  worked but Vulkan didn't: note the message in Jobs.
- **Callout on real voices.** Accuracy is measured on a synthetic voice with exact truth. Hayden's own Mic and Party
  tracks (accent, mic, game bleed) are the real test: skim one transcript and fix a few words by double-clicking.

## Polish M2 (text pass)
- Added `src/state/problem.ts`, `reportProblem`, and the "What went wrong" Details dialog.
- No selector changes were needed. `septracks.spec.ts` ("Cancelled. Nothing was exported") passes unchanged: plain messages we wrote are passed through as written.
- `sfxboard.spec.ts` "G opens ideas" failed once in a full run and passed on re-run (timing, untouched by this change).

## 2.7.33: track menu clicks did nothing
- **Cause:** the track menu and the "+ Add track" menu were drawn inside the track-header strip, which is click-through on purpose (`pointer-events: none` in `tracks.css`, so clicks reach the timeline). The menus inherited that, so every click on a menu item fell through to the timeline canvas underneath (Playwright: "timeline-canvas intercepts pointer events"). Both the click-through rule and the menu placement date from the original Tracks work (`1bee1a5`, `5adf09a`), so this was **not** caused by the 2.7 polish. It simply had no test that used a real click.
- **Fix:** both menus now render into `document.body` (`createPortal`), the same pattern as the SFX panel. Looks, position, clamping, animation, Escape and click-outside are unchanged. The other menus (clip, audio clip, Cinematic badge, Editor) are not inside any click-through parent, so they were left alone.
- **Tests:** new `tests/e2e/trackmenu.spec.ts` with real mouse clicks (add track; rename, colour, heights, collapse, switch off/on, duplicate, move up/down, add below, delete; delete with clips + Ctrl+Z; click-outside and Escape; Motion Full/Reduced/Off). On the old code 5 of 7 failed; on the new code all 7 pass.

## 2.8: Move the SFX lane anywhere
- **Cause (in plain words):** the SFX lane was pinned under the picture on screen, but the Premiere export always put the SFX track after every other track. The two orders could never match, and the lane could not be moved. Nothing tied them together.
- **What changed:** the lane is now one more slot among the audio tracks. The project remembers where (`sfxLaneAt`, how many tracks sit above it). Drag its grip, right-click it (Move up / down / to top / to bottom, Collapse, Hide), or press Alt+Up / Alt+Down. An ordinary track's Move up / down treats the lane as one slot. One shared function (`orderWithSfx`) decides the order for the timeline headers, the Premiere XML, the Separate tracks table and the 0:00 map marker, so what you see is what Premiere gets. The lane's header says "→ A2 in Premiere" and flashes gold when it moves; the Export dialog gets a "Premiere tracks:" line and a "Move the SFX lane" link.
- **Deliberate behaviour change:** the lane now starts directly under the picture (A1 in Premiere) instead of after the last track. A project with no kept sounds, or with the SFX track unticked, exports byte-for-byte as it did in 2.7.33. Settings → SFX Board has "Where the SFX lane starts in a new project" (Under the picture, or After my tracks) for the first kept sound. Two existing tests (`sfx.test.ts` "with the SFX track on…", `dragExport.test.ts` golden) were written for "SFX last"; they now set the lane to the end explicitly, so the golden files did not change and no assertion was weakened.
- **Unchanged on purpose:** the Cinematic Open intro export (`cinematicXml.ts`), EDL, CSV and WAV exports. Presets share the order because they call `toXmeml`.
- **Not done / notes:** the A-numbers on headers and in the caption follow the default export choices; a stereo split (two mono tracks) or a custom track off-list in the Export dialog can shift Premiere's numbers, and the Export dialog line is the source of truth. A hidden lane keeps its saved position and exports exactly as before.
- **Tests:** new unit tests for the slot operations over 0–8 tracks, `orderWithSfx`, `premiereNumbers`, the XML positions at every lane position, byte-identical cases, geometry at each position, and save/load; new `tests/e2e/sfxlane-move.spec.ts` with real mouse and keyboard input (grip drag, menu, Alt+Up/Down, step over the lane, drag in from the panel to a scrolled-out lane, move/trim/level at a middle position, Export dialog + XML, Motion Full/Reduced/Off).

## 2.9: Music Board
**Where the prompt's names live in this repo (M0):**

| Prompt | Here |
| --- | --- |
| Swipe Picks deck, directions, gestures, gamepad | `src/swipe/{deck,gestures,gamepad}.ts`, `src/sfxboard/swipepicks/*`, `src/ui/sfxboard/swipepicks/useCardSwipe.ts` |
| Cinematic music analysis | `src-tauri/src/cinematic/music.rs` (version 2: hits and a finer energy line added), TS mirror `src/cinematic/music.ts` |
| SFX library scan, index, auto-tag | pattern from `src-tauri/src/sfxboard/` and `src/sfxboard/library/`; Music Board's own: `src-tauri/src/musicboard/scan.rs`, `src/musicboard/library/` |
| Protected clips | `protectedTag` in `src/sfxboard/engine/board.ts` |
| Shot-like sounds, voice, bleed | `Safety` (`hitTimes`, `voice`, `gameBleed`) in `src/state/analysis.ts` |
| Source time to timeline | `layout`, `ms2f`, `f2ms` in `src/edit/model.ts`; `srcFrameAt` in `src/sfxboard/engine/board.ts` |
| Hayden's own tracks | `src/tracks/{ops,freeClips,trackTable}.ts` (`AudioClip`) |
| Undo | `edit(f, label)` in `src/state/store.ts` |
| Exports | `src/export/{xmeml,csv,edl}.ts`, `src/export/septracks/*`, `src-tauri/src/{export,septracks}.rs` |
| Job queue | `src-tauri/src/media/jobs.rs` (new kinds `music`, `elims`) |

Keys: `K` was Stop and `M` is marker, so Mark elim is `E` and Music Board is `Shift+B` (both free in the real map).
Design decisions are in `docs/MUSIC_BOARD_PROGRESS.md`.

**M1 Music library and hit map.** What: his folders scanned read-only, each song measured once (BPM, beats, hits, cut-outs, drop, energy), moods guessed from the name and the sound, his corrections kept by content hash. Why the timing changed: on songs with heavy bass the measured beat drifted up to 22 ms because bass masked the drum's attack, so attacks are now timed on a pre-emphasised signal (within 1 to 2 ms on the generated songs). Risk: tested on generated songs only; swing, live drumming and tempo changes are untested.

**M2 Elims.** What: his marks, a sound finder he teaches with one example, a guess from shot-like sounds, and a swipe strip to confirm or turn down. Detections are "possible elims" everywhere until he says yes (property-tested). Teaching refuses a spot with only gunfire (no clear tone). Fixed on the way: a finished music or elim job made the app re-label the clips and drop the selection. Risk: a real game track is busier than the generated one, so expect more misses and wrong matches than the test's 97 % and 0.

**M3 The hand.** What: three songs that fit the moment, already lined up, keep / replace / re-roll, preview with ducking, kept songs as ordinary clips on a Music track. Risk: the preview player is Music Board's own; other free tracks still don't play in the program monitor.

**M4 Tight.** What: bar-line splices, the "why it lines up" view, other starts with `[` and `]`, out of sync + Re-sync, and learning from his swipes. The property test found a last piece shorter than a beat and one splice over the limit; both fixed. Risk: a splice is always musically on the bar, but a song can still sound jumpy if its sections differ a lot.

**M5 Export.** What: song clips by default (his files, exact frames, a marker with how to duck), or the Music track rendered to one WAV (same mix as the preview, checked to the sample); CSV rows, EDL comments, cue sheet and credits; the quick render now has the kept songs in it. Decisions: elim rows are only in the CSV when a song is kept, because "nothing kept = every export byte-identical" comes first. The WAV starts at the first song, not at 0:00, so a late song doesn't cost a long silent file. It lives in the same `_audio` folder and record as Separate tracks, so it is reused when nothing changed and never replaces a file the app didn't make. Risk: Premiere itself wasn't available here; the step is in `PREMIERE_IMPORT_CHECK.md`.

**M6 Polish.** What: README, copy deck, Premiere step, performance numbers, 2.9.0. Found by driving the real app: the scan of a music folder he had just picked waited behind every other job (transcription, shot finding), and the panel said "No songs found" meanwhile. Now a scan he asked for takes the next free slot, only automatic re-checks wait, and the panel says it's still reading. A song that can't be played is now named instead of being swapped silently, and a rescan gives it another chance. `scripts/gui-smoke-music.mjs` drives the built app through folder → elims → cards → keep → all exports. Risk: a very large folder keeps one of the two job slots busy until it's measured (it still pauses while he plays video, and can be stopped in Settings). The timing tests now run by themselves at the end of `scripts/e2e-shards.sh`. The Callout scroll test is on its 50 ms limit in this container, on 2.8.0 as well (numbers in the progress file).

**2.9 Callout scrolling.** What: the first 2.9 release run stopped on the Callout scroll test (50 ms, limit under 50), as 2.8.0 did in the development container. Cause, older than Music Board: `findClip` copied the whole timeline for every lookup, and Callout looked up every visible paragraph on each scroll step because its click handlers were new each time. Now clips are looked up in an index per timeline (each hit is checked, a miss reads the timeline again) and only paragraphs coming into view are drawn. Slowest 5 % of scroll frames on a 60,000-word timeline: 50 ms before, 16.8 ms after; script time for the same scroll 3.7 s before, 0.56 s after. The test and its limit are unchanged. Risk: low; the index is checked against a plain search in `ops.test.ts`. Also: two steps of the Cinematic Open interface test waited 5 s for an export whose pretend renders take 4.7 s, so they failed on a busy machine; they now wait up to 60 s like the test after it, and check the same things.

**2.9 release run 36: an unexplained stall.** What: on GitHub, the real-app check added the sound folder in SFX Board and no sounds were listed within 60 s. Run 35 did it in 9 s, and it worked 19 of 19 times in the development container (13 to 24 s, on two loaded cores), so the cause is not known. No retry was added, because that would hide it. The check now prints what was on screen, the library file and the busiest programs, and CI keeps the failure screenshot. If it happens again, start there.
