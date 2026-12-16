//! Project files (*.firefight, JSON written atomically), rolling backups, crash recovery and app settings.
//! The JSON itself (versions, migrations) is owned by the frontend; this side only stores bytes safely.
use crate::paths;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

pub const KEEP_BACKUPS: usize = 20;
/// Backups kept per project: Settings → Defaults (3–100); 20 until Hayden changes it.
static KEEP: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(KEEP_BACKUPS);

/// The backup count Hayden can choose, kept within 3–100.
pub fn clamp_keep(n: usize) -> usize {
    n.clamp(3, 100)
}

pub fn set_keep_backups(n: usize) {
    KEEP.store(clamp_keep(n), std::sync::atomic::Ordering::Relaxed);
}

pub fn keep_backups() -> usize {
    KEEP.load(std::sync::atomic::Ordering::Relaxed)
}
pub const BACKUP_EVERY_MS: u64 = 60_000;

fn now_ms() -> u64 {
    crate::media::cache::now_ms()
}

/// A short id for a project path, so each project's backups are grouped.
pub fn project_id(path: Option<&Path>) -> String {
    match path {
        None => "untitled".into(),
        Some(p) => hex::encode(&Sha256::digest(p.to_string_lossy().as_bytes())[..6]),
    }
}

fn stem(path: Option<&Path>) -> String {
    path.and_then(|p| p.file_stem()).map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "Untitled".into()).chars().filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_')).take(48).collect()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub path: PathBuf,
    pub name: String,
    pub project: String,
    pub saved_ms: u64,
    pub size: u64,
}

pub fn list_backups(project: Option<&str>) -> Vec<Backup> {
    let mut v = Vec::new();
    if let Ok(rd) = std::fs::read_dir(paths::backups_dir()) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            // <stem>__<projectid>__<ms>.firefight
            let Some(base) = name.strip_suffix(".firefight") else { continue };
            let parts: Vec<&str> = base.rsplitn(3, "__").collect();
            if parts.len() != 3 {
                continue;
            }
            let (ms, pid, st) = (parts[0], parts[1], parts[2]);
            if project.is_some_and(|p| p != pid) {
                continue;
            }
            v.push(Backup { path: e.path(), name: st.to_string(), project: pid.to_string(), saved_ms: ms.parse().unwrap_or(0), size: e.metadata().map(|m| m.len()).unwrap_or(0) });
        }
    }
    v.sort_by(|a, b| b.saved_ms.cmp(&a.saved_ms));
    v
}

/// Writes a backup if the last one for this project is older than a minute (or `force`), keeping the newest 20.
pub fn backup(path: Option<&Path>, json: &str, force: bool) -> std::io::Result<Option<PathBuf>> {
    let pid = project_id(path);
    let existing = list_backups(Some(&pid));
    if !force && existing.first().is_some_and(|b| now_ms().saturating_sub(b.saved_ms) < BACKUP_EVERY_MS) {
        return Ok(None);
    }
    let out = paths::backups_dir().join(format!("{}__{}__{}.firefight", stem(path), pid, now_ms()));
    paths::write_atomic(&out, json.as_bytes())?;
    for old in list_backups(Some(&pid)).into_iter().skip(keep_backups()) {
        paths::remove_own_file(&old.path)?;
    }
    Ok(Some(out))
}

/// A project file: `.eclipse` (Eclipse Slash 2.x) or `.firefight` (Firefight 1.x, opened and saved in place).
pub fn is_project_file(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("eclipse") || e.eq_ignore_ascii_case("firefight"))
}

/// Saves a project file atomically (and a throttled backup). Refuses anything that isn't a project file (.eclipse,
/// or a Firefight 1.x .firefight saved in place), so a save can never land on a recording.
pub fn save(path: &Path, json: &str) -> Result<(), String> {
    if !is_project_file(path) {
        return Err("Projects are saved as .eclipse files.".into());
    }
    // First save in a newer project format (e.g. Callout's format 3): keep the old file as a backup first.
    if let Ok(old) = std::fs::read_to_string(path) {
        let ver = |s: &str| serde_json::from_str::<serde_json::Value>(s).ok().and_then(|v| v.get("version").and_then(|x| x.as_u64()));
        if let (Some(a), Some(b)) = (ver(&old), ver(json)) {
            if a < b {
                backup(Some(path), &old, true).map_err(|e| format!("Couldn't back up the old project before upgrading it: {e}"))?;
            }
        }
    }
    paths::write_atomic(path, json.as_bytes()).map_err(|e| format!("Couldn't save {}: {e}", path.display()))?;
    let _ = backup(Some(path), json, false);
    Ok(())
}

pub fn open(path: &Path) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|e| format!("Couldn't open {}: {e}", path.display()))
}

/// Autosave target while the project has no file yet.
pub fn recovery_file() -> PathBuf {
    paths::recovery_dir().join("untitled.firefight")
}

pub fn save_recovery(json: &str) -> Result<(), String> {
    paths::write_atomic(&recovery_file(), json.as_bytes()).map_err(|e| e.to_string())?;
    let _ = backup(None, json, false);
    Ok(())
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub project: Option<PathBuf>,
    pub started_ms: u64,
}

/// Called at start-up: returns the previous session if the app didn't close cleanly, then marks this one as open.
pub fn begin_session() -> Option<Session> {
    let lock = paths::session_lock();
    let prev = std::fs::read_to_string(&lock).ok().and_then(|s| serde_json::from_str::<Session>(&s).ok());
    let _ = paths::write_atomic(&lock, serde_json::to_string(&Session { project: None, started_ms: now_ms() }).unwrap().as_bytes());
    prev
}

pub fn note_session_project(p: Option<&Path>) {
    let s = Session { project: p.map(|p| p.to_path_buf()), started_ms: now_ms() };
    let _ = paths::write_atomic(&paths::session_lock(), serde_json::to_string(&s).unwrap().as_bytes());
}

pub fn end_session() {
    let _ = paths::remove_own_file(&paths::session_lock());
}

pub fn read_settings() -> serde_json::Value {
    std::fs::read_to_string(paths::settings_file()).ok().and_then(|s| serde_json::from_str(&paths::map_moved_paths(&s)).ok()).unwrap_or(serde_json::json!({}))
}

pub fn write_settings(v: &serde_json::Value) -> Result<(), String> {
    paths::write_atomic(&paths::settings_file(), serde_json::to_string_pretty(v).unwrap().as_bytes()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn eclipse_and_firefight_files_are_projects_nothing_else_is() {
        assert!(is_project_file(Path::new("E:/Projects/Squads.eclipse")));
        assert!(is_project_file(Path::new("E:/Projects/Old session.FIREFIGHT")));
        for p in ["E:/Rec/session.mp4", "E:/Rec/session.mkv", "E:/Projects/x.eclipse.mp4", "E:/Projects/eclipse", "E:/Projects/x.json"] {
            assert!(!is_project_file(Path::new(p)), "{p}");
        }
    }
    #[test]
    fn first_save_in_a_newer_format_backs_up_the_old_file() {
        let _g = crate::paths::test_home();
        let dir = tempfile::tempdir().unwrap();
        let proj = dir.path().join("upgrade.firefight");
        std::fs::write(&proj, r#"{"format":"lgh-firefight-project","version":2,"name":"old"}"#).unwrap();
        save(&proj, r#"{"format":"lgh-firefight-project","version":3,"name":"old"}"#).unwrap();
        let b = list_backups(Some(&project_id(Some(&proj))));
        assert!(b.iter().any(|b| std::fs::read_to_string(&b.path).unwrap().contains("\"version\":2")), "{b:?}");
    }

    #[test]
    fn backup_count_stays_within_limits() {
        assert_eq!(clamp_keep(0), 3);
        assert_eq!(clamp_keep(50), 50);
        assert_eq!(clamp_keep(5000), 100);
        assert_eq!(keep_backups(), KEEP_BACKUPS, "nothing changes it until Hayden does");
    }

    #[test]
    fn backups_roll_and_saves_refuse_non_projects() {
        let home = tempfile::tempdir().unwrap();
        crate::paths::test_home();
        let proj = home.path().join("Session one.firefight");
        for i in 0..25 {
            backup(Some(&proj), &format!("{{\"v\":{i}}}"), true).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        let b = list_backups(Some(&project_id(Some(&proj))));
        assert_eq!(b.len(), KEEP_BACKUPS);
        assert_eq!(std::fs::read_to_string(&b[0].path).unwrap(), "{\"v\":24}");
        // Throttled: a non-forced backup right after is skipped.
        assert!(backup(Some(&proj), "{}", false).unwrap().is_none());
        let rec = home.path().join("game.mkv");
        std::fs::write(&rec, b"recording").unwrap();
        assert!(save(&rec, "{}").is_err());
        assert_eq!(std::fs::read(&rec).unwrap(), b"recording");
        save(&proj, "{\"a\":1}").unwrap();
        assert_eq!(open(&proj).unwrap(), "{\"a\":1}");
    }
}
