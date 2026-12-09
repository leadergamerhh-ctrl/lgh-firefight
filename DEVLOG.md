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

## Blockers (only Hayden can clear these)

- **Windows build on the target machine.** The installer and portable zip are built by GitHub Actions on Windows
  (`.github/workflows/ci.yml`). This development environment is Linux, so the Windows installer has not been
  launched on a real SER8 yet. Hayden: install it, add one real recording, and check that it plays and analyses.
- **AMD AMF speed.** Proxy encoding uses `h264_amf` when present. That can only be measured on the Radeon 780M.
  The Linux numbers in PERFORMANCE.md use x264 on the CPU and are slower than the SER8 will be.
- **Premiere import.** See PREMIERE_IMPORT_CHECK.md (5 steps, about 2 minutes).
- **Real footage.** The labels are tested on synthetic sessions with known ground truth. Real Fortnite sessions may
  need the sensitivity presets nudged. Calibrate-from-clip exists for exactly that.
