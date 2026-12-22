//! Music Board's song library: the music folders Hayden points it at, and what is in them. The index lives in the
//! app's own data folder (`music-library.json`), never in a music folder or a project. Songs are only read: nothing
//! here creates, changes, renames, moves or deletes anything in a music folder.
//!
//! A song's `hash` is the media cache's content id (Hayden's edits are kept by it, so they survive a move or a
//! rename); its `key` is the cache fingerprint, so a song measured by Cinematic Open is never measured twice, and
//! the other way round (`cinematic::music`, `music.json` in the cache).
//!
//! The scan is one job in the app's job queue (`Kind::Music`), last in line (next in line when Hayden asked for it): it lists the folders first (so songs
//! appear quickly), then measures the ones not measured yet, saving as it goes. Stopping it keeps what's done.
pub mod cmd;
pub mod elims;
pub mod render;
pub mod scan;

use crate::cinematic::music;
use crate::ffmpeg::Tools;
use crate::media::jobs::{Kind, Queue};
use crate::paths;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// The scan's key in the job queue.
pub const JOB_KEY: &str = "music-library";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub path: String,
    pub recursive: bool,
    /// "safe", "credit" or "" (unknown).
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
    /// What the file looked like then: it's tried again only once it changes.
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub mtime: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Song {
    pub id: String,
    /// Content id: Hayden's edits are kept by it.
    pub hash: String,
    /// Media cache key (the analysis is kept there; the project's audio file uses the same key).
    pub key: String,
    pub path: String,
    pub folder_id: String,
    /// File name without its extension.
    pub name: String,
    pub file: String,
    pub subdirs: Vec<String>,
    pub dur_ms: f64,
    pub channels: u32,
    pub codec: String,
    /// `music::VERSION` it was measured with (0: not yet).
    pub measured: u32,
    pub bpm: f64,
    pub confidence: f64,
    pub drop_ms: Option<f64>,
    pub energy: f32,
    pub energy_range: f32,
    pub brightness: f32,
    pub hits: usize,
    pub stops: usize,
    /// Loudness over the song, 24 points 0–1 (the energy line).
    pub line: Vec<f32>,
    pub offline: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub also: Vec<String>,
    pub size: u64,
    pub mtime: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub version: u32,
    pub folders: Vec<Folder>,
    pub songs: Vec<Song>,
    /// Hayden's edits by content hash (moods, tempo fix, vocals, licence, credit, favourite, never). Opaque here.
    pub edits: serde_json::Map<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScanStatus {
    pub done: usize,
    pub total: usize,
    pub folder: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub folders: Vec<Folder>,
    pub songs: Vec<Song>,
    pub edits: serde_json::Map<String, serde_json::Value>,
    pub scan: Option<ScanStatus>,
}

struct St {
    lib: Library,
    scan: Option<ScanStatus>,
    /// Folders to look through again.
    dirty: HashSet<String>,
}

static ST: OnceLock<Mutex<St>> = OnceLock::new();
type Notify = Box<dyn Fn(View) + Send + Sync>;
static NOTIFY: OnceLock<Notify> = OnceLock::new();
static QUEUE: OnceLock<Arc<Queue>> = OnceLock::new();

fn file() -> PathBuf {
    paths::root().join("music-library.json")
}

fn st() -> &'static Mutex<St> {
    ST.get_or_init(|| {
        let lib = std::fs::read_to_string(file()).ok().and_then(|s| serde_json::from_str::<Library>(&s).ok()).unwrap_or(Library { version: 1, ..Default::default() });
        Mutex::new(St { lib, scan: None, dirty: HashSet::new() })
    })
}

pub fn view() -> View {
    let s = st().lock();
    View { folders: s.lib.folders.clone(), songs: s.lib.songs.clone(), edits: s.lib.edits.clone(), scan: s.scan.clone() }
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

/// Called once at startup: the job queue, and how to tell the page about changes. Starts the folder watcher and
/// finishes a library whose songs were measured by an older version.
pub fn init(queue: Arc<Queue>, notify: Notify) {
    let _ = QUEUE.set(queue);
    let _ = NOTIFY.set(notify);
    if needs_measuring() {
        push_scan(false);
    }
    std::thread::Builder::new().name("music-watch".into()).spawn(watch_loop).ok();
}

fn needs_measuring() -> bool {
    st().lock().lib.songs.iter().any(|s| !s.offline && s.measured != music::VERSION)
}

/// `asked`: Hayden is waiting for it (a folder he just picked, Rescan), so it doesn't wait for the other jobs.
fn push_scan(asked: bool) {
    if let Some(q) = QUEUE.get() {
        q.push(Kind::Music, JOB_KEY, "Music library", 0.0, if asked { crate::media::jobs::asked() } else { serde_json::Value::Null });
    }
}

pub fn add_folder(path: String, recursive: bool, licence: String) -> Result<View, String> {
    if !PathBuf::from(&path).is_dir() {
        return Err("That folder doesn't exist (or the drive isn't plugged in).".into());
    }
    let id = {
        let mut s = st().lock();
        if let Some(f) = s.lib.folders.iter().find(|f| same_path(&f.path, &path)) {
            return Err(format!("{} is already in your music library.", f.path));
        }
        let id = format!("m{}", &uuid::Uuid::new_v4().simple().to_string()[..10]);
        s.lib.folders.push(Folder { id: id.clone(), path, recursive, licence, ..Default::default() });
        save(&s.lib);
        id
    };
    rescan(Some(id));
    changed();
    Ok(view())
}

fn same_path(a: &str, b: &str) -> bool {
    let n = |s: &str| s.replace('\\', "/").trim_end_matches('/').to_lowercase();
    n(a) == n(b)
}

pub fn update_folder(id: &str, recursive: Option<bool>, licence: Option<String>) -> View {
    let again = {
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
    if again {
        rescan(Some(id.to_string()));
    }
    changed();
    view()
}

/// Takes a folder out of the library list. Its files are not touched, and Hayden's edits are kept.
pub fn remove_folder(id: &str) -> View {
    {
        let mut s = st().lock();
        s.lib.folders.retain(|f| f.id != id);
        s.lib.songs.retain(|x| x.folder_id != id);
        s.dirty.remove(id);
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

/// Looks through one folder again (or all of them). Only new or changed songs are measured.
pub fn rescan(id: Option<String>) {
    look_again(id, true);
}

fn look_again(id: Option<String>, asked: bool) {
    {
        let mut s = st().lock();
        let ids: Vec<String> = match id {
            Some(i) => vec![i],
            None => s.lib.folders.iter().map(|f| f.id.clone()).collect(),
        };
        s.dirty.extend(ids);
    }
    push_scan(asked);
}

/// Stops the scan. What was measured so far is kept; Rescan (or the next start) carries on from there.
pub fn cancel() {
    if let Some(q) = QUEUE.get() {
        q.cancel_key(JOB_KEY);
    }
}

pub fn song(hash: &str) -> Option<Song> {
    st().lock().lib.songs.iter().find(|x| x.hash == hash).cloned()
}

/// The analyses of these songs, for the matcher (without the big waveform). A song whose cached analysis is gone
/// (the cache was cleared) is left out and queued to be measured again.
pub fn grids(hashes: &[String]) -> HashMap<String, music::MusicAnalysis> {
    let mut out = HashMap::new();
    let mut lost = vec![];
    for h in hashes {
        let Some(s) = song(h) else { continue };
        match music::cached(&s.key) {
            Some(m) => {
                let mut m = m.for_board();
                m.peaks = vec![];
                out.insert(h.clone(), m);
            }
            None if !s.offline => lost.push(h.clone()),
            None => {}
        }
    }
    if !lost.is_empty() {
        {
            let mut s = st().lock();
            for x in s.lib.songs.iter_mut().filter(|x| lost.contains(&x.hash)) {
                x.measured = 0;
            }
        }
        push_scan(true);
    }
    out
}

/// The folder watcher: every 15 s, compares each folder's file list (name, size, modified time) with last time and
/// scans a folder that changed, went offline or came back. No file is opened.
fn watch_loop() {
    let mut last: HashMap<String, u64> = HashMap::new();
    loop {
        std::thread::sleep(Duration::from_secs(15));
        let folders = st().lock().lib.folders.clone();
        for f in folders {
            let root = PathBuf::from(&f.path);
            let sig = if root.is_dir() { scan::signature(&root, f.recursive) } else { u64::MAX };
            let prev = last.insert(f.id.clone(), sig);
            let went_offline = sig == u64::MAX && !f.offline;
            let came_back = sig != u64::MAX && f.offline;
            if went_offline || came_back || prev.is_some_and(|p| p != sig) {
                look_again(Some(f.id.clone()), false);
            }
        }
        // A folder asked for just as the last scan was finishing.
        if !st().lock().dirty.is_empty() {
            push_scan(false);
        }
    }
}

/// Decodes part of a song to 48 kHz stereo 16-bit samples for the preview (read-only; nothing is written). Sample 0
/// of the whole song is where the analysis starts counting too, so what's previewed is what was measured.
pub fn section(tools: &Tools, path: &std::path::Path, from: u64, to: u64) -> Result<Vec<u8>, String> {
    if to <= from || to - from > 60 * 48_000 {
        return Err("bad section".into());
    }
    if !path.exists() {
        return Err(format!("The music file is offline: {}", path.display()));
    }
    let out = crate::ffmpeg::command(&tools.ffmpeg)
        .args(["-hide_banner", "-nostats", "-loglevel", "error", "-i"])
        .arg(path)
        .args(["-vn", "-map", "0:a:0", "-af", &format!("aresample=48000,atrim=start_sample={from}:end_sample={to}"), "-ac", "2", "-f", "s16le", "pipe:1"])
        .output()
        .map_err(|e| format!("FFmpeg could not start: {e}"))?;
    if !out.status.success() {
        return Err("Can't play this file.".into());
    }
    Ok(out.stdout)
}
