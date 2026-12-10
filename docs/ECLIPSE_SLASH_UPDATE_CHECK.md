# Eclipse Slash 2.0 — the 5-minute update check (Windows)

Firefight 1.x → Eclipse Slash 2.0 is the one update that changes the app's name, its folder and its Start-menu
entry. The parts that can be tested on Linux are tested automatically (see "What is already tested" below). These
steps check the parts only a real Windows PC can: the installer, the shortcuts and the Apps list. Do them once, on
the first 2.0 build, before relying on it.

## Before you start

- Firefight 1.1.x is installed the normal way (from `Firefight_<version>_x64-setup.exe`) and has been opened at
  least once, so `%LOCALAPPDATA%\LGH Firefight` exists with your settings and backups.
- Note one thing to look for afterwards: a recent project in the start screen, or a setting you changed
  (Settings → App → Interface size, for example).

## Path 1 — the normal way: the in-app update (about 2 minutes)

1. Open Firefight. Within a few seconds the update card shows **Eclipse Slash 2.0.x**. Press **Update now**.
2. The installer runs by itself (a small progress window, no questions) and Eclipse Slash opens.
3. Check:
   - [ ] The window and top bar say **Eclipse Slash**, and Settings → About shows version 2.0.x.
   - [ ] Your recent projects and changed setting are still there.
   - [ ] Start menu: **Eclipse Slash** is there; **Firefight** is gone. Desktop: the same if you had a shortcut.
   - [ ] Windows Settings → Apps → Installed apps: **Eclipse Slash** is listed; **Firefight** is not.
   - [ ] `%LOCALAPPDATA%\LGH Eclipse Slash` exists and has `settings.json`, `backups`, `cache` and `migration.json`.
     `%LOCALAPPDATA%\LGH Firefight` is gone (it was renamed, not deleted).
   - [ ] `%LOCALAPPDATA%\Firefight` (the old program folder) is gone; `%LOCALAPPDATA%\Eclipse Slash` has
     `lgh-firefight.exe` (the program file kept its old name on purpose, see DEVLOG 39 M5).
4. Open a `.firefight` project. It opens and saves as before.

## Path 2 — the 2.0 installer run by hand (about 2 minutes)

Do this on a PC (or a second Windows user) that still has Firefight 1.1.x, or reinstall 1.1.18 first.

1. Run `Eclipse-Slash_2.0.x_x64-setup.exe` and click through it.
2. Same checks as Path 1, step 3.

## If something is wrong

- If **both** apps are listed: the old one could not be removed (for example it was open and would not close).
  Uninstall **Firefight** from Apps normally and leave "Delete the application data" **unticked**. Your data is
  already in the new folder.
- If `%LOCALAPPDATA%\LGH Firefight` is **still there** next to `LGH Eclipse Slash`: a file was open during the
  move, so Eclipse Slash copied everything instead and checked every file byte for byte. Your data is in the new
  folder; the old folder is a spare copy and can be deleted once you've looked.
- If settings are missing: close Eclipse Slash and send the contents of `migration.json`.

## What is already tested (no Windows needed)

- `src-tauri/src/migrate.rs` — 8 tests: fresh install, rename, a locked file (copy + verify, old folder untouched),
  already moved (runs once only), a crash halfway (resumes, no duplicates, no loss), a failure (nothing marked done,
  old folder kept), portable copy, and settings paths mapped from the old folder to the new one.
- `src-tauri/tests/updater.rs` — the real updater code, as installed in Firefight 1.1.18, finds the renamed
  `Eclipse-Slash_2.0.0_x64-setup.exe` at the unchanged address and verifies its signature with the unchanged key.
- `src/packaging.test.ts` — name, version, identifier, update address and key; the installer hook removes the old
  install silently and never passes the "delete app data" switch; CI publishes the installer under the new name.
- The installer hook compiles with NSIS 3.09 (warnings as errors).
