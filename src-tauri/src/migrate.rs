//! First launch of Eclipse Slash 2.0 after Firefight 1.x: move the app's own data folder to its new name.
//!
//! `%LOCALAPPDATA%\LGH Firefight` → `%LOCALAPPDATA%\LGH Eclipse Slash` (and, for a portable copy,
//! `Firefight data` → `Eclipse Slash data` next to the exe). Settings, backups, recovery copies, the job list and the
//! cache all live in that one folder; projects and recordings are elsewhere and are never touched.
//!
//! 1. Already migrated (`migration.json` in the new folder) or nothing to move: do nothing. Safe to run every launch.
//! 2. New folder absent: rename the old one (atomic on the same drive). Done.
//! 3. Rename impossible (a file is locked, or a half-finished earlier copy left the new folder behind): copy
//!    settings, the job list, backups and recovery copies, file by file (each written atomically, so a crash never
//!    leaves a half file), and check every copy byte for byte. The cache is skipped: it rebuilds itself on demand.
//!    The old folder is left exactly as it was.
//! 4. Only a finished, verified move writes `migration.json` (date, from, to, method, result). A crash halfway
//!    simply runs the copy again next launch; files already copied and identical are kept.
//!
//! Nothing here deletes anything. All writes go through `paths::write_atomic` and `paths::rename_no_clobber`.
use std::path::{Path, PathBuf};

pub const OLD_DIR: &str = "LGH Firefight";
pub const NEW_DIR: &str = "LGH Eclipse Slash";
pub const OLD_PORTABLE_DIR: &str = "Firefight data";
pub const NEW_PORTABLE_DIR: &str = "Eclipse Slash data";
pub const MARKER: &str = "migration.json";

/// What the first launch did with the old data folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// No Firefight data to move (a fresh install).
    Fresh,
    /// Moved on an earlier launch.
    AlreadyDone,
    /// The old folder was renamed to the new name.
    Renamed,
    /// Settings, backups and recovery copies were copied and verified (`files` of them); the cache will rebuild.
    Copied { files: usize },
    /// Couldn't move it this time; the app keeps using the old folder and tries again next launch.
    Failed(String),
}

/// Top-level entries that matter. `cache` is skipped on the copy path (it rebuilds), `session.lock` is per-run.
const SKIP_ON_COPY: &[&str] = &["cache", "session.lock"];

pub fn migrate(old: &Path, new: &Path) -> Outcome {
    migrate_with(old, new, &|a, b| crate::paths::rename_no_clobber(a, b))
}

/// `rename` is injectable so tests can make it fail the way a locked file does on Windows.
pub fn migrate_with(old: &Path, new: &Path, rename: &dyn Fn(&Path, &Path) -> std::io::Result<()>) -> Outcome {
    if new.join(MARKER).is_file() {
        return Outcome::AlreadyDone;
    }
    if !old.is_dir() {
        return Outcome::Fresh;
    }
    if !new.exists() && rename(old, new).is_ok() {
        write_marker(new, old, "rename", "ok");
        return Outcome::Renamed;
    }
    match copy_verified(old, new) {
        Ok(files) => {
            write_marker(new, old, "copy", &format!("ok: {files} files copied and verified; the cache will rebuild; the old folder was left in place"));
            Outcome::Copied { files }
        }
        Err(e) => Outcome::Failed(e.to_string()),
    }
}

fn copy_verified(old: &Path, new: &Path) -> std::io::Result<usize> {
    std::fs::create_dir_all(new)?;
    let mut files = Vec::new();
    for e in std::fs::read_dir(old)?.flatten() {
        let name = e.file_name();
        if SKIP_ON_COPY.iter().any(|s| name == *s) {
            continue;
        }
        collect(&e.path(), &mut files)?;
    }
    let mut n = 0;
    for src in &files {
        let rel = src.strip_prefix(old).map_err(std::io::Error::other)?;
        let dst = new.join(rel);
        let bytes = std::fs::read(src)?;
        let same = std::fs::read(&dst).map(|d| d == bytes).unwrap_or(false);
        if !same {
            if dst.exists() {
                // Written by Eclipse Slash itself after an earlier, unfinished move: newer than the old copy, keep it.
                continue;
            }
            crate::paths::write_atomic(&dst, &bytes)?;
        }
        // Verify: read the copy back and compare byte for byte.
        if std::fs::read(&dst)? != bytes {
            return Err(std::io::Error::other(format!("copy of {} didn't match", rel.display())));
        }
        n += 1;
    }
    Ok(n)
}

fn collect(p: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
    if p.is_dir() {
        for e in std::fs::read_dir(p)?.flatten() {
            collect(&e.path(), out)?;
        }
    } else if p.is_file() {
        out.push(p.to_path_buf());
    }
    Ok(())
}

fn write_marker(new: &Path, old: &Path, method: &str, result: &str) {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let v = serde_json::json!({
        "date": secs,
        "from": old.to_string_lossy(),
        "to": new.to_string_lossy(),
        "method": method,
        "result": result,
    });
    let _ = crate::paths::write_atomic(&new.join(MARKER), serde_json::to_string_pretty(&v).unwrap_or_default().as_bytes());
}

/// Settings written by Firefight may hold paths inside the old folder (a recovered project in Recent, for example).
/// They are mapped to the new folder when read; the file itself changes only on the next normal save.
pub fn map_old_paths(text: &str, old: &Path, new: &Path) -> String {
    let esc = |p: &Path| {
        let s = serde_json::to_string(&p.to_string_lossy()).unwrap_or_default();
        s[1..s.len().saturating_sub(1)].to_string()
    };
    let (o, n) = (esc(old), esc(new));
    if o.is_empty() || o == n {
        return text.to_string();
    }
    text.replace(&o, &n)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(old: &Path) {
        std::fs::create_dir_all(old.join("backups")).unwrap();
        std::fs::create_dir_all(old.join("recovery")).unwrap();
        std::fs::create_dir_all(old.join("cache").join("abc")).unwrap();
        std::fs::write(old.join("settings.json"), br#"{"uiScale":1.2,"recent":["C:\\Videos\\Duo.firefight"]}"#).unwrap();
        std::fs::write(old.join("jobs.json"), b"[]").unwrap();
        std::fs::write(old.join("backups").join("Duo__1__2.firefight"), b"{\"backup\":1}").unwrap();
        std::fs::write(old.join("recovery").join("untitled.firefight"), b"{\"recovery\":1}").unwrap();
        std::fs::write(old.join("cache").join("abc").join("proxy.mp4"), vec![7u8; 4096]).unwrap();
    }
    fn marker(new: &Path) -> serde_json::Value {
        serde_json::from_str(&std::fs::read_to_string(new.join(MARKER)).unwrap()).unwrap()
    }

    #[test]
    fn fresh_install_has_nothing_to_move() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = (d.path().join(OLD_DIR), d.path().join(NEW_DIR));
        assert_eq!(migrate(&old, &new), Outcome::Fresh);
        assert!(!new.join(MARKER).exists(), "no marker: nothing was migrated");
    }

    #[test]
    fn rename_path_moves_everything_and_records_it() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = (d.path().join(OLD_DIR), d.path().join(NEW_DIR));
        seed(&old);
        assert_eq!(migrate(&old, &new), Outcome::Renamed);
        assert!(!old.exists(), "renamed, not copied");
        assert!(new.join("settings.json").is_file() && new.join("backups/Duo__1__2.firefight").is_file());
        assert!(new.join("cache/abc/proxy.mp4").is_file(), "the cache comes along with a rename");
        let m = marker(&new);
        assert_eq!(m["method"], "rename");
        assert_eq!(m["result"], "ok");
        assert_eq!(migrate(&old, &new), Outcome::AlreadyDone, "runs once");
    }

    #[test]
    fn locked_file_falls_back_to_a_verified_copy_and_leaves_the_old_folder() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = (d.path().join(OLD_DIR), d.path().join(NEW_DIR));
        seed(&old);
        let locked = |_: &Path, _: &Path| Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "file in use"));
        assert_eq!(migrate_with(&old, &new, &locked), Outcome::Copied { files: 4 });
        assert_eq!(std::fs::read(new.join("settings.json")).unwrap(), std::fs::read(old.join("settings.json")).unwrap());
        assert_eq!(std::fs::read(new.join("recovery/untitled.firefight")).unwrap(), b"{\"recovery\":1}");
        assert!(!new.join("cache/abc/proxy.mp4").exists(), "the cache is skipped: it rebuilds");
        assert!(old.join("settings.json").is_file() && old.join("cache/abc/proxy.mp4").is_file(), "old folder untouched");
        assert_eq!(marker(&new)["method"], "copy");
        assert_eq!(migrate_with(&old, &new, &locked), Outcome::AlreadyDone);
    }

    #[test]
    fn already_migrated_does_nothing_even_if_the_old_folder_is_back() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = (d.path().join(OLD_DIR), d.path().join(NEW_DIR));
        seed(&old);
        assert_eq!(migrate(&old, &new), Outcome::Renamed);
        std::fs::write(new.join("settings.json"), b"{\"uiScale\":1.5}").unwrap();
        seed(&old); // Firefight 1.x run again by hand afterwards
        assert_eq!(migrate(&old, &new), Outcome::AlreadyDone);
        assert_eq!(std::fs::read(new.join("settings.json")).unwrap(), b"{\"uiScale\":1.5}", "newer settings never overwritten");
    }

    #[test]
    fn crash_halfway_through_a_copy_finishes_on_the_next_launch() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = (d.path().join(OLD_DIR), d.path().join(NEW_DIR));
        seed(&old);
        // The first launch copied settings.json, then the PC lost power: no marker yet.
        std::fs::create_dir_all(&new).unwrap();
        std::fs::copy(old.join("settings.json"), new.join("settings.json")).unwrap();
        let ok = |a: &Path, b: &Path| crate::paths::rename_no_clobber(a, b);
        assert_eq!(migrate_with(&old, &new, &ok), Outcome::Copied { files: 4 }, "rename refused (new folder exists), copy finishes");
        assert!(new.join("backups/Duo__1__2.firefight").is_file() && new.join("jobs.json").is_file());
        assert_eq!(marker(&new)["method"], "copy");
        assert_eq!(migrate_with(&old, &new, &ok), Outcome::AlreadyDone);
    }

    #[test]
    fn a_copy_that_cannot_be_written_fails_without_a_marker_so_it_retries() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = (d.path().join(OLD_DIR), d.path().join(NEW_DIR));
        seed(&old);
        // A file (not a folder) sits where the new folder should be: nothing can be created inside it.
        std::fs::write(&new, b"in the way").unwrap();
        let locked = |_: &Path, _: &Path| Err(std::io::Error::other("locked"));
        assert!(matches!(migrate_with(&old, &new, &locked), Outcome::Failed(_)));
        assert!(old.join("settings.json").is_file(), "old data untouched");
    }

    #[test]
    fn portable_copies_move_their_data_folder_the_same_way() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = (d.path().join(OLD_PORTABLE_DIR), d.path().join(NEW_PORTABLE_DIR));
        seed(&old);
        assert_eq!(migrate(&old, &new), Outcome::Renamed);
        assert!(new.join("settings.json").is_file());
    }

    #[test]
    fn settings_paths_into_the_old_folder_are_mapped_on_read() {
        let old = Path::new(r"C:\Users\H\AppData\Local\LGH Firefight");
        let new = Path::new(r"C:\Users\H\AppData\Local\LGH Eclipse Slash");
        let text = serde_json::json!({ "recent": [old.join("recovery").join("untitled.firefight").to_string_lossy(), r"D:\Edits\Duo.firefight"] }).to_string();
        let mapped: serde_json::Value = serde_json::from_str(&map_old_paths(&text, old, new)).unwrap();
        assert_eq!(mapped["recent"][0], new.join("recovery").join("untitled.firefight").to_string_lossy().as_ref());
        assert_eq!(mapped["recent"][1], r"D:\Edits\Duo.firefight", "Hayden's own files are never remapped");
    }
}
