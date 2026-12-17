//! Where Eclipse Slash keeps its own files. Nothing here ever points into a footage folder.
//!
//! Windows: %LOCALAPPDATA%\LGH Eclipse Slash\{cache,backups,recovery,settings.json}. Elsewhere the platform's local
//! data dir. `FIREFIGHT_HOME` overrides the root (tests and the CLI use a temporary folder; the variable keeps its
//! old name because it is internal).
//!
//! Portable copy: when a file named `portable` sits next to the exe, everything lives in an `Eclipse Slash data`
//! folder beside the exe instead (so the whole app can run from a USB stick or another drive).
//!
//! The first launch after Firefight 1.x moves `LGH Firefight` (or `Firefight data`) to the new name: see migrate.rs.
use crate::migrate::{self, Outcome};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// The data folder, decided once per run (after the one-time move from Firefight's folder).
pub fn root() -> PathBuf {
    if let Ok(p) = std::env::var("FIREFIGHT_HOME") {
        return PathBuf::from(p);
    }
    ROOT.get_or_init(|| {
        let (old, new) = data_dirs();
        let outcome = migrate::migrate(&old, &new);
        let use_old = matches!(outcome, Outcome::Failed(_)) && old.is_dir();
        let _ = MOVED.set((old.clone(), new.clone(), outcome));
        if use_old {
            old
        } else {
            new
        }
    })
    .clone()
}
static ROOT: OnceLock<PathBuf> = OnceLock::new();
static MOVED: OnceLock<(PathBuf, PathBuf, Outcome)> = OnceLock::new();

/// (Firefight's old folder, the new folder) for this install or portable copy.
fn data_dirs() -> (PathBuf, PathBuf) {
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
        if let Some(r) = portable_root(&dir) {
            return (dir.join(migrate::OLD_PORTABLE_DIR), r);
        }
    }
    let base = dirs::data_local_dir().unwrap_or_else(std::env::temp_dir);
    (base.join(migrate::OLD_DIR), base.join(migrate::NEW_DIR))
}

/// What the first launch did with Firefight's data folder (for the log and Settings → Storage).
pub fn migration() -> Option<&'static (PathBuf, PathBuf, Outcome)> {
    MOVED.get()
}

/// Maps paths inside Firefight's old data folder (stored in settings by 1.x) to the folder in use now.
pub fn map_moved_paths(text: &str) -> String {
    match MOVED.get() {
        Some((old, new, Outcome::Renamed | Outcome::Copied { .. } | Outcome::AlreadyDone)) => migrate::map_old_paths(text, old, new),
        _ => text.to_string(),
    }
}

/// The data folder for a portable copy whose exe is in `exe_dir`, if it has the `portable` marker file.
pub fn portable_root(exe_dir: &Path) -> Option<PathBuf> {
    exe_dir.join("portable").is_file().then(|| exe_dir.join(migrate::NEW_PORTABLE_DIR))
}

/// The folder Eclipse Slash makes inside a cache folder Hayden picks (Settings → Storage), so nothing else in the
/// folder he picked is ever written to or cleared.
pub const CACHE_SUBDIR: &str = "Eclipse Slash cache";

/// Where the cache goes for these settings: `cacheFolder` (an absolute folder Hayden picked) + `CACHE_SUBDIR`, or the
/// data folder's own `cache`.
pub fn cache_dir_for(settings: &serde_json::Value, root: &Path) -> PathBuf {
    match settings.get("cacheFolder").and_then(|v| v.as_str()).map(str::trim) {
        Some(f) if !f.is_empty() && Path::new(f).is_absolute() => PathBuf::from(f).join(CACHE_SUBDIR),
        _ => root.join("cache"),
    }
}

/// The cache folder in use. Decided once per run: a new choice takes effect after a restart, so no job ever has its
/// files split between two folders. (Tests and the CLI, with `FIREFIGHT_HOME`, read it fresh each time.)
pub fn cache_dir() -> PathBuf {
    if std::env::var("FIREFIGHT_HOME").is_ok() {
        return usable_cache_dir().0;
    }
    CACHE
        .get_or_init(|| {
            let (dir, missing) = usable_cache_dir();
            if let Some(m) = missing {
                let _ = CACHE_MISSING.set(m);
            }
            dir
        })
        .clone()
}
static CACHE: OnceLock<PathBuf> = OnceLock::new();
static CACHE_MISSING: OnceLock<PathBuf> = OnceLock::new();

/// The picked folder if it's there; when it isn't (a drive that's unplugged) the default, plus the missing folder.
fn usable_cache_dir() -> (PathBuf, Option<PathBuf>) {
    let root = root();
    let want = cache_dir_for(&crate::project::read_settings(), &root);
    let default = root.join("cache");
    if want != default && !want.parent().map(Path::is_dir).unwrap_or(false) {
        return (default, Some(want));
    }
    (want, None)
}

/// A picked cache folder that wasn't there when this run started (the default cache is used meanwhile).
pub fn cache_dir_missing() -> Option<PathBuf> {
    CACHE_MISSING.get().cloned()
}

/// The cache folder the saved settings ask for (differs from `cache_dir()` until the restart).
pub fn cache_dir_next() -> PathBuf {
    cache_dir_for(&crate::project::read_settings(), &root())
}
pub fn backups_dir() -> PathBuf {
    root().join("backups")
}
pub fn recovery_dir() -> PathBuf {
    root().join("recovery")
}
pub fn settings_file() -> PathBuf {
    root().join("settings.json")
}
pub fn jobs_file() -> PathBuf {
    root().join("jobs.json")
}
pub fn session_lock() -> PathBuf {
    root().join("session.lock")
}

/// True when `p` is inside one of Firefight's own folders (the only places it may delete files): the data folder, or
/// the `Eclipse Slash cache` folder it made inside a cache folder Hayden picked. Never the folders themselves.
pub fn is_own(p: &std::path::Path) -> bool {
    let Ok(p) = dunce(p) else { return false };
    [root(), cache_dir()].iter().any(|base| dunce(base).map(|b| p.starts_with(&b) && p != b).unwrap_or(false))
}

fn dunce(p: &std::path::Path) -> std::io::Result<PathBuf> {
    // Canonicalise the deepest existing ancestor, then re-append the rest (the target may not exist yet).
    let mut cur = p.to_path_buf();
    let mut tail = Vec::new();
    loop {
        if let Ok(c) = cur.canonicalize() {
            let mut c = c;
            for t in tail.iter().rev() {
                c.push(t);
            }
            return Ok(c);
        }
        match (cur.parent(), cur.file_name()) {
            (Some(parent), Some(name)) => {
                tail.push(name.to_os_string());
                cur = parent.to_path_buf();
            }
            _ => return Err(std::io::Error::other("no existing ancestor")),
        }
    }
}

/// Tests share one Firefight home (set once), so parallel tests never race on the environment variable.
#[cfg(test)]
pub fn test_home() -> PathBuf {
    static H: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    H.get_or_init(|| {
        let d = std::env::temp_dir().join(format!("firefight-test-{}", std::process::id()));
        std::env::set_var("FIREFIGHT_HOME", &d);
        std::fs::create_dir_all(d.join("cache")).unwrap();
        d
    })
    .clone()
}

/// Deletes a file, but only inside Firefight's own folders. Every delete in the app goes through here.
pub fn remove_own_file(p: &std::path::Path) -> std::io::Result<()> {
    if !is_own(p) {
        return Err(std::io::Error::other(format!("refusing to delete outside Firefight's folders: {}", p.display())));
    }
    match std::fs::remove_file(p) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        r => r,
    }
}

/// Deletes a folder tree, but only inside Firefight's own folders.
pub fn remove_own_dir(p: &std::path::Path) -> std::io::Result<()> {
    if !is_own(p) {
        return Err(std::io::Error::other(format!("refusing to delete outside Firefight's folders: {}", p.display())));
    }
    match std::fs::remove_dir_all(p) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        r => r,
    }
}

/// Extension of the temporary file an export remux writes next to the original before renaming it.
pub const PARTIAL_EXT: &str = "firefight-part.mp4";

/// Extension of a half-written WAV from Separate tracks (in the export folder, renamed into place when all are done).
pub const PARTIAL_WAV_EXT: &str = "firefight-part.wav";

/// True for the name of a temp file an export writes (`.firefight-part.mp4` or `.firefight-part.wav`).
pub fn is_partial_name(p: &std::path::Path) -> bool {
    p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with(&format!(".{PARTIAL_EXT}")) || n.ends_with(&format!(".{PARTIAL_WAV_EXT}")))
}

/// Removes a half-written export temp file that Firefight itself just created (name ends in `.firefight-part.mp4`
/// or `.firefight-part.wav`). Anything else is refused, so this can never remove a recording.
pub fn discard_partial(p: &std::path::Path) {
    if is_partial_name(p) {
        let _ = std::fs::remove_file(p);
    }
}

/// Moves a finished export temp file over an older file that Eclipse Slash made itself (the caller has checked its
/// own record of that file: same size and modified time). Only a `.firefight-part.wav` can be moved, only onto a
/// `.wav` in the same folder.
pub fn replace_own_export(part: &std::path::Path, dest: &std::path::Path) -> std::io::Result<()> {
    let ok = part.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with(&format!(".{PARTIAL_WAV_EXT}")))
        && dest.extension().is_some_and(|e| e.eq_ignore_ascii_case("wav"))
        && part.parent() == dest.parent();
    if !ok {
        return Err(std::io::Error::other(format!("refusing to replace {}", dest.display())));
    }
    std::fs::rename(part, dest)
}

/// Renames without ever replacing an existing file (fails instead).
pub fn rename_no_clobber(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    if to.exists() {
        return Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, format!("{} already exists", to.display())));
    }
    std::fs::rename(from, to)
}

/// Writes a file atomically (temporary file next to it, then rename over the old one).
pub fn write_atomic(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = path.with_extension(format!("{}.tmp-{}", path.extension().and_then(|e| e.to_str()).unwrap_or(""), std::process::id()));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn portable_copy_keeps_data_beside_the_exe_only_with_the_marker() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(portable_root(d.path()), None);
        std::fs::write(d.path().join("portable"), "").unwrap();
        assert_eq!(portable_root(d.path()), Some(d.path().join("Eclipse Slash data")));
    }
    #[test]
    fn a_picked_cache_folder_gets_its_own_subfolder() {
        let root = Path::new("/data/es");
        assert_eq!(cache_dir_for(&serde_json::json!({}), root), root.join("cache"));
        assert_eq!(cache_dir_for(&serde_json::json!({ "cacheFolder": null }), root), root.join("cache"));
        assert_eq!(cache_dir_for(&serde_json::json!({ "cacheFolder": "  " }), root), root.join("cache"));
        assert_eq!(cache_dir_for(&serde_json::json!({ "cacheFolder": "relative/dir" }), root), root.join("cache"), "only an absolute folder");
        let picked = if cfg!(windows) { "E:\\Cache" } else { "/mnt/e/Cache" };
        assert_eq!(cache_dir_for(&serde_json::json!({ "cacheFolder": picked }), root), Path::new(picked).join(CACHE_SUBDIR));
    }
    #[test]
    fn refuses_to_delete_outside_own_folders() {
        let home = tempfile::tempdir().unwrap();
        crate::paths::test_home();
        std::fs::create_dir_all(cache_dir()).unwrap();
        let outside = tempfile::NamedTempFile::new().unwrap();
        assert!(remove_own_file(outside.path()).is_err());
        assert!(outside.path().exists());
        let inside = cache_dir().join("x.bin");
        std::fs::write(&inside, b"1").unwrap();
        remove_own_file(&inside).unwrap();
        assert!(!inside.exists());
        assert!(remove_own_dir(&root()).is_err(), "the root itself is never deleted");
        assert!(!is_own(&cache_dir().join("..").join("..").join("elsewhere")));
        let rec = tempfile::NamedTempFile::with_suffix(".mkv").unwrap();
        discard_partial(rec.path());
        assert!(rec.path().exists(), "discard_partial never removes a recording");
        let wav = tempfile::NamedTempFile::with_suffix(".wav").unwrap();
        discard_partial(wav.path());
        assert!(wav.path().exists(), "nor a WAV that isn't a temp file");
        let d = tempfile::tempdir().unwrap();
        let (part, mine, rec2) = (d.path().join("a.firefight-part.wav"), d.path().join("a.wav"), d.path().join("a.mkv"));
        std::fs::write(&part, b"new").unwrap();
        std::fs::write(&mine, b"old").unwrap();
        std::fs::write(&rec2, b"rec").unwrap();
        assert!(replace_own_export(&part, &rec2).is_err(), "never onto anything but a WAV");
        assert!(replace_own_export(&mine, &mine).is_err(), "only a temp file is moved");
        let other = tempfile::tempdir().unwrap();
        assert!(replace_own_export(&part, &other.path().join("a.wav")).is_err(), "only within its folder");
        replace_own_export(&part, &mine).unwrap();
        assert_eq!(std::fs::read(&mine).unwrap(), b"new");
        assert_eq!(std::fs::read(&rec2).unwrap(), b"rec");
    }
}
