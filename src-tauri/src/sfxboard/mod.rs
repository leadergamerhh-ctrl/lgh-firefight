//! SFX Board's sound library (§A1): the folders Hayden points it at, and what is in them. The index lives in the
//! app's own data folder (`sound-library.json`), never in a sound folder or a project. Sound files are only read:
//! nothing here creates, changes, renames, moves or deletes anything in a sound folder.
//!
//! A sound's id is the first 16 characters of its content hash, so a file that is moved or renamed inside a
//! library folder keeps its id (and Hayden's tags, which are stored by hash). The same file found twice is listed
//! once, with the other places in `also`.
pub mod cmd;
pub mod scan;

use crate::ffmpeg::Tools;
use crate::paths;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub path: String,
    pub recursive: bool,
    pub licence: String,
    pub scanned_at: Option<u64>,
    pub count: usize,
    pub offline: bool,
    pub unreadable: Vec<Unreadable>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Unreadable {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Sound {
    pub id: String,
    pub hash: String,
    pub path: String,
    pub folder_id: String,
    pub name: String,
    pub subdirs: Vec<String>,
    pub dur_ms: f64,
    pub lufs: f64,
    pub true_peak_db: f64,
    pub attack_ms: f64,
    pub head_ms: f64,
    pub peaks: Vec<f32>,
    pub offline: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub also: Vec<String>,
    /// What the file looked like when measured (size, modified ms): unchanged files are never measured again.
    pub size: u64,
    pub mtime: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub version: u32,
    pub folders: Vec<Folder>,
    pub sounds: Vec<Sound>,
    /// Hayden's edits by content hash (category, tags, favourite, never suggest, licence). Opaque here.
    pub edits: serde_json::Map<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScanStatus {
    pub done: usize,
    pub total: usize,
    pub eta_s: Option<f64>,
    pub folder: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub folders: Vec<Folder>,
    pub sounds: Vec<Sound>,
    pub edits: serde_json::Map<String, serde_json::Value>,
    pub scan: Option<ScanStatus>,
}

struct St {
    lib: Library,
    scan: Option<ScanStatus>,
    queue: Vec<String>,
    running: bool,
}

static ST: OnceLock<Mutex<St>> = OnceLock::new();
static CANCEL: AtomicBool = AtomicBool::new(false);
static NOTIFY: OnceLock<Box<dyn Fn(View) + Send + Sync>> = OnceLock::new();
static TOOLS: OnceLock<Arc<Tools>> = OnceLock::new();
static PLAYING: OnceLock<Arc<dyn Fn() -> bool + Send + Sync>> = OnceLock::new();

fn file() -> PathBuf {
    paths::root().join("sound-library.json")
}

fn st() -> &'static Mutex<St> {
    ST.get_or_init(|| {
        let lib = std::fs::read_to_string(file()).ok().and_then(|s| serde_json::from_str::<Library>(&s).ok()).unwrap_or(Library { version: 1, ..Default::default() });
        Mutex::new(St { lib, scan: None, queue: vec![], running: false })
    })
}

fn view_of(s: &St) -> View {
    View { folders: s.lib.folders.clone(), sounds: s.lib.sounds.clone(), edits: s.lib.edits.clone(), scan: s.scan.clone() }
}

pub fn view() -> View {
    view_of(&st().lock())
}

fn save(lib: &Library) {
    if let Ok(b) = serde_json::to_vec(lib) {
        let _ = paths::write_atomic(&file(), &b);
    }
}

fn changed() {
    let v = view();
    if let Some(n) = NOTIFY.get() {
        n(v);
    }
}

/// Called once at startup: how to tell the page about changes, FFmpeg, and whether a video is playing (the scan
/// waits while it is, so playback never stutters). Starts the folder watcher.
pub fn init(tools: Arc<Tools>, playing: Arc<dyn Fn() -> bool + Send + Sync>, notify: Box<dyn Fn(View) + Send + Sync>) {
    let _ = TOOLS.set(tools);
    let _ = PLAYING.set(playing);
    let _ = NOTIFY.set(notify);
    std::thread::Builder::new().name("sfx-watch".into()).spawn(watch_loop).ok();
}

fn new_id() -> String {
    format!("f{}", &uuid::Uuid::new_v4().simple().to_string()[..10])
}

pub fn add_folder(path: String, recursive: bool, licence: String) -> Result<View, String> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err("That folder doesn't exist (or the drive isn't plugged in).".into());
    }
    let id = {
        let mut s = st().lock();
        if let Some(f) = s.lib.folders.iter().find(|f| same_path(&f.path, &path)) {
            return Err(format!("{} is already in your sound library.", f.path));
        }
        let id = new_id();
        s.lib.folders.push(Folder { id: id.clone(), path, recursive, licence, ..Default::default() });
        save(&s.lib);
        id
    };
    rescan(Some(id));
    Ok(view())
}

fn same_path(a: &str, b: &str) -> bool {
    let n = |s: &str| s.replace('\\', "/").trim_end_matches('/').to_lowercase();
    n(a) == n(b)
}

pub fn update_folder(id: &str, recursive: Option<bool>, licence: Option<String>) -> View {
    let rescan_it = {
        let mut s = st().lock();
        let mut again = false;
        if let Some(f) = s.lib.folders.iter_mut().find(|f| f.id == id) {
            if let Some(r) = recursive {
                again = f.recursive != r;
                f.recursive = r;
            }
            if let Some(l) = licence {
                f.licence = l;
            }
        }
        save(&s.lib);
        again
    };
    if rescan_it {
        rescan(Some(id.to_string()));
    }
    changed();
    view()
}

/// Takes a folder out of the library list. Its files are not touched.
pub fn remove_folder(id: &str) -> View {
    {
        let mut s = st().lock();
        s.lib.folders.retain(|f| f.id != id);
        s.lib.sounds.retain(|x| x.folder_id != id);
        s.queue.retain(|q| q != id);
        save(&s.lib);
    }
    changed();
    view()
}

/// Merges Hayden's edits (by content hash). A null value removes that field.
pub fn edit(hashes: &[String], patch: &serde_json::Map<String, serde_json::Value>) -> View {
    {
        let mut s = st().lock();
        for h in hashes {
            let e = s.lib.edits.entry(h.clone()).or_insert_with(|| serde_json::Value::Object(Default::default()));
            if let Some(o) = e.as_object_mut() {
                for (k, v) in patch {
                    if v.is_null() {
                        o.remove(k);
                    } else {
                        o.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        s.lib.edits.retain(|_, v| v.as_object().is_some_and(|o| !o.is_empty()));
        save(&s.lib);
    }
    changed();
    view()
}

/// Rescans one folder (or all of them). Only new or changed files are measured.
pub fn rescan(id: Option<String>) {
    let start = {
        let mut s = st().lock();
        let ids: Vec<String> = match id {
            Some(i) => vec![i],
            None => s.lib.folders.iter().map(|f| f.id.clone()).collect(),
        };
        for i in ids {
            if !s.queue.contains(&i) {
                s.queue.push(i);
            }
        }
        let go = !s.running && !s.queue.is_empty();
        if go {
            s.running = true;
        }
        go
    };
    if start {
        CANCEL.store(false, Ordering::Relaxed);
        std::thread::Builder::new().name("sfx-scan".into()).spawn(scan_loop).ok();
    }
}

/// A scan is queued or running.
pub fn scanning() -> bool {
    st().lock().running
}

pub fn cancel() {
    CANCEL.store(true, Ordering::Relaxed);
}

/// Where a sound is on disk, by id (the media server serves only these).
pub fn path_of(id: &str) -> Option<PathBuf> {
    let s = st().lock();
    s.lib.sounds.iter().find(|x| x.id == id && !x.offline).map(|x| PathBuf::from(&x.path))
}

fn mtime_ms(m: &std::fs::Metadata) -> u64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Every sound file under a folder: (path, size, modified ms). Dot-folders and links are skipped.
pub fn walk(root: &Path, recursive: bool) -> Vec<(PathBuf, u64, u64)> {
    let mut out = vec![];
    let mut stack = vec![root.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() || e.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            if ft.is_dir() {
                if recursive {
                    stack.push(p);
                }
            } else if ft.is_file() && scan::is_sound(&p) {
                if let Ok(m) = e.metadata() {
                    out.push((p, m.len(), mtime_ms(&m)));
                }
            }
        }
    }
    out.sort();
    out
}

fn subdirs(root: &Path, p: &Path) -> Vec<String> {
    p.parent().and_then(|d| d.strip_prefix(root).ok()).map(|r| r.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect()).unwrap_or_default()
}

fn scan_loop() {
    loop {
        let next = {
            let mut s = st().lock();
            if s.queue.is_empty() {
                s.running = false;
                s.scan = None;
                None
            } else {
                Some(s.queue.remove(0))
            }
        };
        let Some(id) = next else { break };
        scan_folder(&id);
    }
    changed();
}

/// Scans one folder: measures new and changed files, relinks moved ones by hash, drops deleted ones.
pub fn scan_folder(id: &str) {
    let Some(folder) = st().lock().lib.folders.iter().find(|f| f.id == id).cloned() else { return };
    let root = PathBuf::from(&folder.path);
    if !root.is_dir() {
        let mut s = st().lock();
        if let Some(f) = s.lib.folders.iter_mut().find(|f| f.id == id) {
            f.offline = true;
        }
        for x in s.lib.sounds.iter_mut().filter(|x| x.folder_id == id) {
            x.offline = true;
        }
        save(&s.lib);
        drop(s);
        changed();
        return;
    }
    let files = walk(&root, folder.recursive);
    let known: HashMap<String, Sound> = st().lock().lib.sounds.iter().filter(|x| x.folder_id == id).map(|x| (x.path.clone(), x.clone())).collect();
    let by_hash_elsewhere: HashMap<String, Sound> = st().lock().lib.sounds.iter().map(|x| (x.hash.clone(), x.clone())).collect();
    let todo: Vec<&(PathBuf, u64, u64)> = files.iter().filter(|(p, size, mt)| known.get(&p.to_string_lossy().to_string()).is_none_or(|k| k.size != *size || k.mtime != *mt)).collect();
    let started = Instant::now();
    let total = todo.len();
    let mut fresh: Vec<Sound> = vec![];
    let mut unreadable: Vec<Unreadable> = vec![];
    let tools = TOOLS.get().cloned();
    for (n, (p, size, mt)) in todo.iter().enumerate() {
        if CANCEL.load(Ordering::Relaxed) {
            break;
        }
        // Wait while a video plays in the app (bounded, so a long playback can't stall the scan forever).
        let mut waited = 0;
        while PLAYING.get().is_some_and(|f| f()) && waited < 600 {
            std::thread::sleep(Duration::from_millis(100));
            waited += 1;
        }
        {
            let mut s = st().lock();
            let done = n;
            let eta = if done > 2 { Some(started.elapsed().as_secs_f64() / done as f64 * (total - done) as f64) } else { None };
            s.scan = Some(ScanStatus { done, total, eta_s: eta.map(|e| e.round()), folder: folder.path.clone() });
        }
        if n % 10 == 0 {
            changed();
        }
        let ps = p.to_string_lossy().to_string();
        let hash = match scan::content_hash(p) {
            Ok(h) => h,
            Err(e) => {
                unreadable.push(Unreadable { path: ps, reason: format!("couldn't read it ({e})") });
                continue;
            }
        };
        // Same content seen before (moved, renamed, or measured in another folder): reuse the measurement.
        if let Some(prev) = by_hash_elsewhere.get(&hash) {
            fresh.push(Sound { path: ps.clone(), folder_id: id.to_string(), name: stem(p), subdirs: subdirs(&root, p), size: *size, mtime: *mt, offline: false, also: vec![], ..prev.clone() });
            continue;
        }
        let Some(t) = &tools else { break };
        match scan::measure(t, p) {
            Ok(m) => fresh.push(Sound {
                id: hash[..16].to_string(),
                hash,
                path: ps,
                folder_id: id.to_string(),
                name: stem(p),
                subdirs: subdirs(&root, p),
                dur_ms: m.dur_ms.round(),
                lufs: m.lufs,
                true_peak_db: m.true_peak_db,
                attack_ms: m.attack_ms,
                head_ms: m.head_ms,
                peaks: m.peaks,
                offline: false,
                also: vec![],
                size: *size,
                mtime: *mt,
            }),
            Err(reason) => unreadable.push(Unreadable { path: ps, reason }),
        }
    }
    let cancelled = CANCEL.load(Ordering::Relaxed);
    let present: HashSet<String> = files.iter().map(|(p, _, _)| p.to_string_lossy().to_string()).collect();
    let mut s = st().lock();
    let mut sounds: Vec<Sound> = s.lib.sounds.iter().filter(|x| x.folder_id != id || (present.contains(&x.path) && !fresh.iter().any(|f| f.path == x.path))).cloned().collect();
    for x in sounds.iter_mut().filter(|x| x.folder_id == id) {
        x.offline = false;
        x.also.clear();
    }
    sounds.extend(fresh);
    s.lib.sounds = merge_duplicates(sounds);
    let count = s.lib.sounds.iter().filter(|x| x.folder_id == id).count();
    if let Some(f) = s.lib.folders.iter_mut().find(|f| f.id == id) {
        f.offline = false;
        f.count = count;
        if !cancelled {
            f.scanned_at = Some(crate::media::cache::now_ms());
            f.unreadable = unreadable;
        }
    }
    s.lib.sounds.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.path.cmp(&b.path)));
    save(&s.lib);
    if cancelled {
        s.queue.clear();
    }
}

fn stem(p: &Path) -> String {
    p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
}

/// One entry per content hash; the other places go into `also`.
fn merge_duplicates(sounds: Vec<Sound>) -> Vec<Sound> {
    let mut out: Vec<Sound> = vec![];
    let mut at: HashMap<String, usize> = HashMap::new();
    for x in sounds {
        if let Some(&i) = at.get(&x.hash) {
            if !out[i].also.contains(&x.path) && out[i].path != x.path {
                out[i].also.push(x.path);
            }
        } else {
            at.insert(x.hash.clone(), out.len());
            out.push(x);
        }
    }
    out
}

/// The folder watcher: every 10 s, compares each folder's file list (name, size, modified time) with the index and
/// rescans a folder that changed, went offline, or came back. Cheap: no file is opened.
fn watch_loop() {
    let mut last: HashMap<String, u64> = HashMap::new();
    loop {
        std::thread::sleep(Duration::from_secs(10));
        let folders = st().lock().lib.folders.clone();
        for f in folders {
            let root = PathBuf::from(&f.path);
            let sig = if root.is_dir() {
                let files = walk(&root, f.recursive);
                let mut h: u64 = files.len() as u64;
                for (p, size, mt) in &files {
                    h = h.wrapping_mul(1_000_003).wrapping_add(p.to_string_lossy().len() as u64 ^ size ^ mt);
                }
                h
            } else {
                u64::MAX
            };
            let prev = last.insert(f.id.clone(), sig);
            let went_offline = sig == u64::MAX && !f.offline;
            let came_back = sig != u64::MAX && f.offline;
            let differs = prev.is_some_and(|p| p != sig);
            if went_offline || came_back || differs {
                rescan(Some(f.id.clone()));
            }
        }
    }
}

#[cfg(test)]
pub fn reset_for_tests() {
    let mut s = st().lock();
    s.lib = Library { version: 1, ..Default::default() };
    s.queue.clear();
    s.scan = None;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn duplicates_are_listed_once_with_their_other_places() {
        let mk = |path: &str, hash: &str| Sound { id: hash[..2].into(), hash: hash.into(), path: path.into(), folder_id: "f".into(), name: "x".into(), subdirs: vec![], dur_ms: 1.0, lufs: -20.0, true_peak_db: -1.0, attack_ms: 0.0, head_ms: 0.0, peaks: vec![], offline: false, also: vec![], size: 1, mtime: 1 };
        let out = merge_duplicates(vec![mk("a.wav", "aaaa"), mk("b.wav", "bbbb"), mk("c.wav", "aaaa")]);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].also, vec!["c.wav".to_string()]);
    }
    #[test]
    fn walk_finds_sounds_and_respects_subfolders() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("sub")).unwrap();
        for f in ["a.wav", "b.MP3", "notes.txt", "sub/c.ogg", ".hidden.wav"] {
            std::fs::write(d.path().join(f), b"x").unwrap();
        }
        let names = |v: Vec<(PathBuf, u64, u64)>| v.iter().map(|(p, _, _)| p.file_name().unwrap().to_string_lossy().to_string()).collect::<Vec<_>>();
        assert_eq!(names(walk(d.path(), true)), vec!["a.wav", "b.MP3", "c.ogg"]);
        assert_eq!(names(walk(d.path(), false)), vec!["a.wav", "b.MP3"]);
    }
}
