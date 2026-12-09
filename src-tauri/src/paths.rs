//! Where Firefight keeps its own files. Nothing here ever points into a footage folder.
//!
//! Windows: %LOCALAPPDATA%\LGH Firefight\{cache,backups,recovery,settings.json}. Elsewhere the platform's local data
//! dir. `FIREFIGHT_HOME` overrides the root (tests and the CLI use a temporary folder).
//!
//! Portable copy: when a file named `portable` sits next to Firefight.exe, everything lives in a `Firefight data`
//! folder beside the exe instead (so the whole app can run from a USB stick or another drive).
use std::path::{Path, PathBuf};

pub fn root() -> PathBuf {
    if let Ok(p) = std::env::var("FIREFIGHT_HOME") {
        return PathBuf::from(p);
    }
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
        if let Some(r) = portable_root(&dir) {
            return r;
        }
    }
    dirs::data_local_dir().unwrap_or_else(std::env::temp_dir).join("LGH Firefight")
}

/// The data folder for a portable copy whose exe is in `exe_dir`, if it has the `portable` marker file.
pub fn portable_root(exe_dir: &Path) -> Option<PathBuf> {
    exe_dir.join("portable").is_file().then(|| exe_dir.join("Firefight data"))
}

pub fn cache_dir() -> PathBuf {
    root().join("cache")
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

/// True when `p` is inside one of Firefight's own folders (the only places it may delete files).
pub fn is_own(p: &std::path::Path) -> bool {
    let r = root();
    let (Ok(p), Ok(r)) = (dunce(p), dunce(&r)) else { return false };
    p.starts_with(&r) && p != r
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

/// Removes a half-written export temp file that Firefight itself just created (name ends in `.firefight-part.mp4`).
/// Anything else is refused, so this can never remove a recording.
pub fn discard_partial(p: &std::path::Path) {
    let ok = p.file_name().and_then(|n| n.to_str()).map(|n| n.ends_with(&format!(".{PARTIAL_EXT}"))).unwrap_or(false);
    if ok {
        let _ = std::fs::remove_file(p);
    }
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
        assert_eq!(portable_root(d.path()), Some(d.path().join("Firefight data")));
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
    }
}
