# Eclipse Slash — overhaul progress

Resume here: paste the Eclipse Slash master prompt again; it continues from the first unticked line below.
Work happens on the branch **`eclipse-slash`** (pushing it builds and publishes nothing). Merging it into `main`
is what ships it: every push to `main` runs CI and, with the signing secret set, publishes the update.

## Milestones
- [x] M0 · Recon + baseline
- [x] M1 · Tokens + shared components
- [x] M2 · Timeline + monitor (the monitor CSS in editor.css landed in the M3 commit, same file as the intro)
- [x] M3 · Logo, icons, intro, visible rename  ← STOP POINT A (stopped here; Hayden's usage was high)
- [x] M4 · Screen polish pass
- [x] M5 · Packaging rename + install transition + data migration (version 2.0.0)
- [x] M6 · Final verification

## §5.1 facts (recorded in M0, from the code at commit 78c3e98)
- `tauri.conf.json`: productName `Firefight`, no `mainBinaryName` (exe = Cargo package name `lgh-firefight.exe`),
  identifier `studio.lgh.firefight`, version `1.1.0` in the file (CI overrides with `1.1.<run number>`), bundle
  target `nsis` only, NSIS `installMode: currentUser`, no installer hooks yet. Window title `Firefight · LGH Studios`.
- Tauri: `tauri = "2"` crate, `@tauri-apps/cli 2.13.0`.
- Updater: endpoint `https://github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/latest/download/latest.json`,
  `requireSignedVersion: true`, Windows `installMode: passive`, pubkey `dW50cnVzdGVk…SzE4Cg==` (minisign key id
  1CDA7694240 32E47). Keep all of it.
- Release workflow: `.github/workflows/ci.yml` — `release` job runs on push to `main` after Linux + Windows pass.
  Installer asset `Firefight_<v>_x64-setup.exe` + `.sig`, portable `Firefight-<v>-portable-x64.zip`, `latest.json`
  built by `scripts/release-manifest.mjs` (it checks the installer name with a `Firefight_` regex — must change in M5).
- App data: `%LOCALAPPDATA%\LGH Firefight\{cache,backups,recovery,settings.json,jobs.json,session.lock}`
  (`src-tauri/src/paths.rs`; `FIREFIGHT_HOME` overrides; portable copy uses `Firefight data\` beside the exe when a
  `portable` file is there). WebView2 data + localStorage live under the identifier (unchanged by the rename).
- No custom cache location setting exists (Settings only shows `cacheDir`), so nothing to keep pointing at.
- Project files: `.firefight` (JSON). Backups `<stem>__<id>__<ms>.firefight` in `backups\`; recovery
  `recovery\untitled.firefight`. Rust `project.rs` refuses to save anything not ending `.firefight` (M3 must allow
  `.eclipse`). No settings export/import file exists (no `.firefight-settings`), so nothing to rename there.
- Projects store recording paths (Hayden's footage) and cache *keys*, not absolute paths into the data folder.
- Visible "Firefight" strings: 33 files in `src/` (Settings 11, Dialogs 7, mock 7, update 6, store 6, web 6, …).

## Baseline (before any Eclipse change, commit 78c3e98)
- vitest 150/150 · typecheck + lint clean · Rust 57/57 · UI tests 37/37 (the 60,000-word Callout playback timing
  sits at its 50 ms limit when the machine is busy; 33 ms when quiet).
- Hard-coded colours by file: editor.css 82, app.css 58, timeline/draw.ts 42, callout.css 31, tracks.css 13,
  logo.svg 10, Logo.tsx 8, edit/model.ts 8 (default tag colours: project data), trackTable.ts 6, core/types.ts 6
  (label colours), Bin.tsx 3, Settings/Inspector/ops 1 each. Fonts: Big Shoulders Display (display), Inter, JetBrains Mono
  via @fontsource (bundled, no CDN).

## Notes per milestone
- **M1** done: tokens + palette in `src/theme/`, components.css restyles buttons/inputs/tabs/panels/menus/dialogs/
  toasts/chips/scrollbars/focus, new logo mark (`src/ui/Logo.tsx`, `src/assets/logo/eclipse-mark.svg`), token lint,
  contrast test. vitest 217/217, lint + types clean. Screens: `npx playwright test -c playwright.shots.config.ts`
  (after `npm run build:mock`) → build-cache/shots. Resume here: M5 (packaging rename, install transition, data migration).

## Results at Stop Point A (after M3)

- vitest 217/217 · typecheck clean · lint + token check clean · cargo test all pass (incl. new `.eclipse` file test)
- e2e 37/37 (three update-card checks now expect the name Eclipse Slash; logged in DEVLOG 39)
- Screenshots of intro, start, editor, export, settings, swipe in build-cache/shots (`npx playwright test -c playwright.shots.config.ts`)
- Still Firefight on purpose until M5: product name, exe/installer names, identifier, updater endpoint and key, data folder.

## Results after M5

- Name on Windows: Eclipse Slash (installer, Start menu, desktop, Apps list), version 2.0.0; CI builds 2.0.<run>.
  Kept: identifier, updater address + key + releases repo, program file `lgh-firefight.exe`.
- Install transition: new folder `%LOCALAPPDATA%\Eclipse Slash`; `src-tauri/windows/hooks.nsh` silently uninstalls
  the old Firefight (no /DELETEAPPDATA) after installing. Compiles with makensis 3.09 -WX. Fallback not needed.
- Data: `migrate.rs` (rename, else copy + verify, `migration.json`, old paths mapped). Checked with the real release
  binary on Linux: an `LGH Firefight` folder was renamed to `LGH Eclipse Slash` on first launch, backups intact.
- vitest 221/221 · typecheck + lint clean · cargo 67/67 (8 new migration tests, 1 new updater test) · e2e 37/37 ·
  `npx tauri build --no-bundle` OK. Windows install check (manual, 5 min): docs/ECLIPSE_SLASH_UPDATE_CHECK.md.

## Final verification (M6)

- Full suite on the final commit: vitest 221/221 · typecheck + lint + token check clean · cargo 67/67 (safety audit
  included) · e2e 37/37 · screenshot run 4/4 (build-cache/shots) · `npx tauri build --no-bundle` OK.
- Golden export files (`src/export/golden/`) unchanged since the baseline; their byte-for-byte tests pass. The only
  export text that changed is the default title of an *unnamed* project (M3, logged in DEVLOG 39).
- Built release binary launched (Linux, virtual screen): first launch moved an `LGH Firefight` folder to
  `LGH Eclipse Slash` with `migration.json`, backups intact.
- Not possible here: building the Windows NSIS installer and the portable zip (they need Windows; CI builds both on
  every push to `main`) and the Windows install check (docs/ECLIPSE_SLASH_UPDATE_CHECK.md, 5 minutes on Hayden's PC).
- To ship 2.0: merge `eclipse-slash` into `main` (that triggers the release build). Publishing needs the
  RELEASES_TOKEN secret (see README → Updates).
