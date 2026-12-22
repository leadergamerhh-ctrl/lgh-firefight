//! The media cache: one folder per recording under the app's cache dir, keyed by a fingerprint of the file.
//!
//! Key = SHA-256 of (size, modified time, SHA-256 of the first MB, SHA-256 of the last MB). Renaming or moving a
//! file keeps its key. The content id (same, without the modified time) is what Relink checks, so a copy of the
//! same recording on another drive is still recognised (its cache folder is then renamed to the new key).
//! The cache never stores anything in the footage folder and never deletes anything outside its own folder.
use crate::media::probe::ProbeInfo;
use crate::paths;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

const MB: u64 = 1024 * 1024;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Fingerprint {
    pub key: String,
    pub content_id: String,
    pub size: u64,
    pub mtime_ms: u64,
}

pub fn fingerprint(path: &Path) -> std::io::Result<Fingerprint> {
    let meta = std::fs::metadata(path)?;
    let size = meta.len();
    let mtime_ms = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
    let mut f = std::fs::File::open(path)?;
    let mut head = vec![0u8; size.min(MB) as usize];
    f.read_exact(&mut head)?;
    let tail_len = size.min(MB);
    f.seek(SeekFrom::Start(size - tail_len))?;
    let mut tail = vec![0u8; tail_len as usize];
    f.read_exact(&mut tail)?;
    let h = |b: &[u8]| Sha256::digest(b);
    let mut c = Sha256::new();
    c.update(size.to_le_bytes());
    c.update(h(&head));
    c.update(h(&tail));
    let content = c.finalize();
    let mut k = Sha256::new();
    k.update(content);
    k.update(mtime_ms.to_le_bytes());
    Ok(Fingerprint { key: hex::encode(&k.finalize()[..10]), content_id: hex::encode(&content[..16]), size, mtime_ms })
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Done {
    /// The file the viewer plays before the proxy: "source" (play the original) or a cache file name.
    pub playable: Option<String>,
    pub audio: Vec<String>,
    pub analysis: bool,
    pub filmstrip: bool,
    pub proxy: bool,
    /// Proxy chunks finished so far (resume after a restart).
    pub proxy_chunks: Vec<u32>,
    pub proxy_encoder: Option<String>,
    /// Callout: which speech model transcribed this recording ("accurate" / "fast").
    #[serde(default)]
    pub transcript: Option<String>,
    /// Cinematic Open: the shot finder wrote `shots.json` (absent in caches made before 2.1).
    #[serde(default)]
    pub shots: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub fp: Fingerprint,
    pub path: PathBuf,
    pub probe: ProbeInfo,
    pub done: Done,
    pub last_used_ms: u64,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn dir_for(key: &str) -> PathBuf {
    paths::cache_dir().join(key)
}

pub fn load(key: &str) -> Option<Entry> {
    let s = std::fs::read_to_string(dir_for(key).join("meta.json")).ok()?;
    serde_json::from_str(&s).ok()
}

pub fn save(e: &Entry) -> std::io::Result<()> {
    let d = dir_for(&e.fp.key);
    std::fs::create_dir_all(&d)?;
    paths::write_atomic(&d.join("meta.json"), serde_json::to_string_pretty(e).unwrap().as_bytes())
}

/// Updates an entry on disk under a short-lived lock (jobs for the same recording update different fields).
pub fn update(key: &str, f: impl FnOnce(&mut Entry)) -> Option<Entry> {
    static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
    let _g = LOCK.lock();
    let mut e = load(key)?;
    f(&mut e);
    save(&e).ok()?;
    Some(e)
}

fn dir_size(p: &Path) -> u64 {
    let mut n = 0;
    if let Ok(rd) = std::fs::read_dir(p) {
        for e in rd.flatten() {
            let Ok(m) = e.metadata() else { continue };
            n += if m.is_dir() { dir_size(&e.path()) } else { m.len() };
        }
    }
    n
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub dir: PathBuf,
    pub bytes: u64,
    pub recordings: usize,
    pub free_bytes: u64,
}

pub fn free_space(p: &Path) -> u64 {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let p = p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    disks.list().iter().filter(|d| p.starts_with(d.mount_point())).max_by_key(|d| d.mount_point().as_os_str().len()).map(|d| d.available_space()).unwrap_or(u64::MAX)
}

/// A song (or another sound file) and nothing of a recording: not counted as a recording.
fn only_a_song(d: &Path) -> bool {
    !d.join("lanes.bin").is_file() && d.file_name().and_then(|k| load(&k.to_string_lossy())).is_some_and(|m| m.probe.video.is_none())
}

pub fn stats() -> Stats {
    let dir = paths::cache_dir();
    let _ = std::fs::create_dir_all(&dir);
    let recordings = std::fs::read_dir(&dir).map(|r| r.flatten().filter(|e| e.path().is_dir() && !only_a_song(&e.path())).count()).unwrap_or(0);
    Stats { bytes: dir_size(&dir), recordings, free_bytes: free_space(&dir), dir }
}

/// Removes least-recently-used recordings until the cache is under `cap_bytes`. Never removes `keep` keys.
pub fn evict(cap_bytes: u64, keep: &[String]) -> Vec<String> {
    let dir = paths::cache_dir();
    let mut entries: Vec<(String, u64, u64)> = std::fs::read_dir(&dir)
        .map(|r| {
            r.flatten()
                .filter(|e| e.path().is_dir())
                .map(|e| {
                    let key = e.file_name().to_string_lossy().to_string();
                    let used = load(&key).map(|m| m.last_used_ms).unwrap_or(0);
                    (key, dir_size(&e.path()), used)
                })
                .collect()
        })
        .unwrap_or_default();
    let mut total: u64 = entries.iter().map(|e| e.1).sum();
    entries.sort_by_key(|e| e.2);
    let mut removed = Vec::new();
    for (key, size, _) in entries {
        if total <= cap_bytes {
            break;
        }
        if keep.contains(&key) {
            continue;
        }
        if paths::remove_own_dir(&dir_for(&key)).is_ok() {
            total = total.saturating_sub(size);
            removed.push(key);
        }
    }
    removed
}

/// Clear cache: removes every recording's cache folder except those in `keep` (the open project's).
pub fn clear(keep: &[String]) -> u64 {
    let before = stats().bytes;
    let dir = paths::cache_dir();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten() {
            let key = e.file_name().to_string_lossy().to_string();
            if e.path().is_dir() && !keep.contains(&key) {
                let _ = paths::remove_own_dir(&e.path());
            }
        }
    }
    before.saturating_sub(stats().bytes)
}

/// Relink: the file at `new_path` is checked against the old fingerprint. Same content (even with a new modified
/// time) keeps the cache (renamed to the new key). Returns the new fingerprint and whether the content matched.
pub fn relink(old: &Fingerprint, new_path: &Path) -> std::io::Result<(Fingerprint, bool)> {
    let fp = fingerprint(new_path)?;
    let same = fp.content_id == old.content_id;
    if same && fp.key != old.key {
        let from = dir_for(&old.key);
        let to = dir_for(&fp.key);
        if from.exists() && !to.exists() {
            std::fs::rename(&from, &to)?;
            update(&fp.key, |e| {
                e.fp = fp.clone();
                e.path = new_path.to_path_buf();
            });
        }
    } else if same {
        update(&fp.key, |e| e.path = new_path.to_path_buf());
    }
    Ok((fp, same))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rename_keeps_key_and_copy_keeps_content_id() {
        let d = tempfile::tempdir().unwrap();
        let a = d.path().join("a.mkv");
        let data: Vec<u8> = (0..3 * MB as usize).map(|i| (i * 7 % 251) as u8).collect();
        std::fs::write(&a, &data).unwrap();
        let fa = fingerprint(&a).unwrap();
        let b = d.path().join("renamed.mkv");
        std::fs::rename(&a, &b).unwrap();
        assert_eq!(fingerprint(&b).unwrap(), fa, "rename keeps the key");
        let c = d.path().join("copy.mkv");
        std::fs::copy(&b, &c).unwrap();
        let t = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        std::fs::File::options().write(true).open(&c).unwrap().set_modified(t).unwrap();
        let fc = fingerprint(&c).unwrap();
        assert_eq!(fc.content_id, fa.content_id);
        assert_ne!(fc.key, fa.key);
        let mut other = data.clone();
        other[data.len() - 5] ^= 1;
        std::fs::write(&c, &other).unwrap();
        assert_ne!(fingerprint(&c).unwrap().content_id, fa.content_id);
    }
    #[test]
    fn small_files_fingerprint() {
        let d = tempfile::tempdir().unwrap();
        let a = d.path().join("tiny.mp4");
        std::fs::write(&a, b"abc").unwrap();
        assert_eq!(fingerprint(&a).unwrap().size, 3);
    }
}
